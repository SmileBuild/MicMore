#include "shortcut-engine.h"
// UI Automation needs COM declarations first when WIN32_LEAN_AND_MEAN is set.
// clang-format off
#include <windows.h>
#include <objbase.h>
#include <oleauto.h>
#include <UIAutomation.h>
#include <dwmapi.h>
// clang-format on
#include <algorithm>
#include <atomic>
#include <cstdio>
#include <deque>
#include <iostream>
#include <mutex>
#include <sstream>
#include <stdexcept>
#include <thread>

constexpr ULONG_PTR OWN_INPUT = 0x4d434d52;
constexpr UINT CONFIG = WM_APP + 1, CAPTURE = WM_APP + 2;
std::atomic<ULONGLONG> lastPing{0};
std::atomic<bool> running{true}, outputFault{false};
DWORD hookThread = 0;
HHOOK hook = nullptr;
std::mutex outputMutex;
std::deque<std::string> output;
// Single producer (hook/message thread), single consumer (stdout thread).
// Hook delivery must never contend with UI Automation responses or stdout.
std::array<std::string, 512> hookOutput;
std::atomic<size_t> hookWrite{0}, hookRead{0};
micmore::Engine engine;
bool capturing = false;
ULONGLONG captureUntil = 0;
HWND gestureWindow = nullptr;
DWORD gesturePid = 0;
std::array<bool, 256> swallowed{};
KBDLLHOOKSTRUCT pendingCtrl{};
bool ctrlPending = false, altGrCtrl = false;
ULONGLONG ctrlDeadline = 0;
std::string quote(const std::string &value) {
  std::string out = "\"";
  for (unsigned char c : value) {
    if (c == '"' || c == '\\') {
      out += '\\';
      out += c;
    } else if (c == '\n')
      out += "\\n";
    else if (c == '\r')
      out += "\\r";
    else if (c == '\t')
      out += "\\t";
    else if (c < 32) {
      char buf[7];
      snprintf(buf, sizeof(buf), "\\u%04x", c);
      out += buf;
    } else
      out += c;
  }
  return out + '"';
}
std::string utf8(const std::wstring &value) {
  int n = WideCharToMultiByte(CP_UTF8, 0, value.data(), int(value.size()),
                              nullptr, 0, nullptr, nullptr);
  std::string out(n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, value.data(), int(value.size()), out.data(),
                      n, nullptr, nullptr);
  return out;
}
void send(std::string value) {
  if (GetCurrentThreadId() == hookThread) {
    size_t write = hookWrite.load(std::memory_order_relaxed),
           next = (write + 1) % hookOutput.size();
    if (next == hookRead.load(std::memory_order_acquire)) {
      outputFault = true;
      return;
    }
    hookOutput[write] = std::move(value);
    hookWrite.store(next, std::memory_order_release);
    return;
  }
  std::lock_guard lock(outputMutex);
  if (output.size() >= 512) {
    outputFault = true;
    return;
  }
  output.push_back(std::move(value));
}
std::string targetJson(HWND hwnd, DWORD pid) {
  return "{\"platform\":\"win32\",\"hwnd\":" +
         quote(std::to_string(reinterpret_cast<uintptr_t>(hwnd))) +
         ",\"pid\":" + quote(std::to_string(pid)) + "}";
}
bool validTarget(HWND hwnd, DWORD pid) {
  DWORD current = 0;
  return hwnd && IsWindow(hwnd) && GetWindowThreadProcessId(hwnd, &current) &&
         current == pid;
}
void snapshot() {
  gestureWindow = GetForegroundWindow();
  GetWindowThreadProcessId(gestureWindow, &gesturePid);
}
void flushCtrl() {
  if (!ctrlPending)
    return;
  ctrlPending = false;
  INPUT input{};
  input.type = INPUT_KEYBOARD;
  input.ki.wVk = VK_LCONTROL;
  input.ki.dwExtraInfo = OWN_INPUT;
  SendInput(1, &input, sizeof(INPUT));
  engine.pressed[VK_LCONTROL] = true;
}
LRESULT CALLBACK keyboard(int code, WPARAM message, LPARAM data) {
  if (code < 0 || !running)
    return CallNextHookEx(hook, code, message, data);
  auto event = *reinterpret_cast<KBDLLHOOKSTRUCT *>(data);
  if (event.dwExtraInfo == OWN_INPUT || (event.flags & LLKHF_INJECTED))
    return CallNextHookEx(hook, code, message, data);
  int key = int(event.vkCode);
  bool down = message == WM_KEYDOWN || message == WM_SYSKEYDOWN;
  if (key < 1 || key > 255)
    return CallNextHookEx(hook, code, message, data);
  // AltGr can synthesize a left Ctrl directly before right Alt with the same
  // timestamp.
  if (ctrlPending) {
    if (key == VK_RMENU && down && event.time == pendingCtrl.time) {
      ctrlPending = false;
      altGrCtrl = true;
      engine.pressed[VK_LCONTROL] = false;
    } else
      flushCtrl();
  }
  if (engine.owns(VK_RMENU) && key == VK_LCONTROL) {
    if (!down && altGrCtrl) {
      altGrCtrl = false;
      return 1;
    }
    if (down && !engine.pressed[VK_LCONTROL]) {
      pendingCtrl = event;
      ctrlPending = true;
      ctrlDeadline = GetTickCount64() + 5;
      return 1;
    }
  }
  if (down && !engine.pressed[key] && (engine.owns(key) || capturing) &&
      engine.pending < 0)
    snapshot();
  bool consume = false;
  if (capturing) {
    engine.pressed[key] = down;
    int mods = engine.modifiers(key);
    bool modifier = key >= VK_LSHIFT && key <= VK_RMENU;
    if ((down && (!modifier || mods != 0)) || (!down && modifier && mods == 0))
      send("{\"event\":\"capture\",\"vk\":" + std::to_string(key) +
           ",\"modifiers\":" + std::to_string(mods) + "}");
    consume = true;
  } else
    consume = engine.key({key, down, GetTickCount64()});
  if (down && consume)
    swallowed[key] = true;
  if (!down && swallowed[key]) {
    consume = true;
    swallowed[key] = false;
  }
  return consume ? 1 : CallNextHookEx(hook, code, message, data);
}
std::vector<std::string> split(const std::string &line, char delimiter) {
  std::stringstream stream(line);
  std::string part;
  std::vector<std::string> parts;
  while (std::getline(stream, part, delimiter))
    parts.push_back(part);
  return parts;
}
struct Configuration {
  std::string id;
  std::vector<micmore::Binding> bindings;
};
struct CaptureCommand {
  std::string id;
  bool enabled;
};

// UI Automation lives on the command worker, never on the low-level hook
// thread.
struct Selection {
  IUIAutomationElement *element = nullptr;
  IUIAutomationTextRange *range = nullptr;
  std::wstring text;
  HWND hwnd = nullptr;
  DWORD pid = 0;
  uint64_t token = 0;
  void clear() {
    if (element)
      element->Release();
    if (range)
      range->Release();
    element = nullptr;
    range = nullptr;
    text.clear();
  }
  ~Selection() { clear(); }
} selection;
IUIAutomation *automation = nullptr;
std::wstring rangeText(IUIAutomationTextRange *range) {
  BSTR value = nullptr;
  std::wstring text;
  if (SUCCEEDED(range->GetText(20001, &value)) && value) {
    text.assign(value, SysStringLen(value));
    SysFreeString(value);
  }
  return text;
}
IUIAutomationTextRange *selectedRange(IUIAutomationElement *element) {
  IUIAutomationTextPattern *pattern = nullptr;
  IUIAutomationTextRangeArray *ranges = nullptr;
  IUIAutomationTextRange *range = nullptr;
  if (SUCCEEDED(element->GetCurrentPatternAs(UIA_TextPatternId,
                                             IID_PPV_ARGS(&pattern)))) {
    if (SUCCEEDED(pattern->GetSelection(&ranges)) && ranges) {
      int count = 0;
      ranges->get_Length(&count);
      if (count == 1)
        ranges->GetElement(0, &range);
      ranges->Release();
    }
    pattern->Release();
  }
  return range;
}
bool captureSelection(HWND hwnd, DWORD pid) {
  selection.clear();
  if (!automation || !validTarget(hwnd, pid) || GetForegroundWindow() != hwnd)
    return false;
  IUIAutomationElement *element = nullptr;
  if (FAILED(automation->GetFocusedElement(&element)) || !element)
    return false;
  BOOL password = FALSE;
  int actualPid = 0;
  element->get_CurrentProcessId(&actualPid);
  if (FAILED(element->get_CurrentIsPassword(&password)) || password ||
      DWORD(actualPid) != pid) {
    element->Release();
    return false;
  }
  auto range = selectedRange(element);
  if (!range) {
    element->Release();
    return false;
  }
  VARIANT readOnly;
  VariantInit(&readOnly);
  bool writable = SUCCEEDED(range->GetAttributeValue(UIA_IsReadOnlyAttributeId,
                                                     &readOnly)) &&
                  readOnly.vt == VT_BOOL && readOnly.boolVal == VARIANT_FALSE;
  VariantClear(&readOnly);
  auto text = rangeText(range);
  if (!writable || text.empty() || text.size() > 20000) {
    range->Release();
    element->Release();
    return false;
  }
  selection.element = element;
  selection.range = range;
  selection.text = text;
  selection.hwnd = hwnd;
  selection.pid = pid;
  ++selection.token;
  return true;
}
// Reads the focused element's single selection for "ask" context. It may be
// read-only (web page text, chat bubbles). It stores nothing and issues no
// token, so text read here can never reach the token-verified replace path.
bool readSelection(HWND hwnd, DWORD pid, std::wstring &text, bool &readOnly) {
  if (!automation || !validTarget(hwnd, pid) || GetForegroundWindow() != hwnd)
    return false;
  IUIAutomationElement *element = nullptr;
  if (FAILED(automation->GetFocusedElement(&element)) || !element)
    return false;
  BOOL password = FALSE;
  int actualPid = 0;
  element->get_CurrentProcessId(&actualPid);
  bool found = false;
  if (SUCCEEDED(element->get_CurrentIsPassword(&password)) && !password &&
      DWORD(actualPid) == pid) {
    if (auto range = selectedRange(element)) {
      VARIANT value;
      VariantInit(&value);
      readOnly = !(SUCCEEDED(range->GetAttributeValue(
                       UIA_IsReadOnlyAttributeId, &value)) &&
                   value.vt == VT_BOOL && value.boolVal == VARIANT_FALSE);
      VariantClear(&value);
      text = rangeText(range);
      range->Release();
      found = !text.empty() && text.size() <= 20000;
    }
  }
  element->Release();
  return found;
}
// Visible frame bounds in physical pixels, used to crop a display capture when
// the window itself cannot be captured.
bool windowRect(HWND hwnd, DWORD pid, RECT &rect) {
  if (!validTarget(hwnd, pid) || IsIconic(hwnd))
    return false;
  if (FAILED(DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &rect,
                                   sizeof(rect))) &&
      !GetWindowRect(hwnd, &rect))
    return false;
  return rect.right > rect.left && rect.bottom > rect.top;
}
bool activate(HWND hwnd, DWORD pid) {
  return validTarget(hwnd, pid) &&
         (GetForegroundWindow() == hwnd || SetForegroundWindow(hwnd)) &&
         GetForegroundWindow() == hwnd;
}
bool verifySelection(uint64_t token) {
  if (!selection.element || token != selection.token ||
      !validTarget(selection.hwnd, selection.pid))
    return false;
  if (!activate(selection.hwnd, selection.pid))
    return false;
  IUIAutomationElement *focused = nullptr;
  BOOL same = FALSE;
  if (FAILED(automation->GetFocusedElement(&focused)) || !focused)
    return false;
  automation->CompareElements(focused, selection.element, &same);
  focused->Release();
  if (!same)
    return false;
  auto range = selectedRange(selection.element);
  if (!range)
    return false;
  int start = 1, end = 1;
  bool ok = SUCCEEDED(range->CompareEndpoints(
                TextPatternRangeEndpoint_Start, selection.range,
                TextPatternRangeEndpoint_Start, &start)) &&
            SUCCEEDED(range->CompareEndpoints(
                TextPatternRangeEndpoint_End, selection.range,
                TextPatternRangeEndpoint_End, &end)) &&
            start == 0 && end == 0 && rangeText(range) == selection.text;
  range->Release();
  return ok;
}
bool inject(HWND hwnd, DWORD pid, WORD key, uint64_t token) {
  if (!activate(hwnd, pid))
    return false;
  if (token && (!verifySelection(token) || selection.hwnd != hwnd ||
                selection.pid != pid))
    return false;
  for (int n = 0; n < 75; ++n) {
    bool held = false;
    for (int vk : {VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN})
      if (GetAsyncKeyState(vk) & 0x8000)
        held = true;
    if (!held)
      break;
    if (n == 74)
      return false;
    Sleep(10);
  }
  if (!validTarget(hwnd, pid) || GetForegroundWindow() != hwnd)
    return false;
  if (token && !verifySelection(token))
    return false;
  INPUT inputs[4]{};
  for (auto &input : inputs) {
    input.type = INPUT_KEYBOARD;
    input.ki.dwExtraInfo = OWN_INPUT;
  }
  inputs[0].ki.wVk = VK_CONTROL;
  inputs[1].ki.wVk = key;
  inputs[2].ki.wVk = key;
  inputs[2].ki.dwFlags = KEYEVENTF_KEYUP;
  inputs[3].ki.wVk = VK_CONTROL;
  inputs[3].ki.dwFlags = KEYEVENTF_KEYUP;
  bool ok = SendInput(4, inputs, sizeof(INPUT)) == 4;
  if (token)
    selection.clear();
  return ok;
}
void commands() {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  CoCreateInstance(__uuidof(CUIAutomation), nullptr, CLSCTX_INPROC_SERVER,
                   IID_PPV_ARGS(&automation));
  std::string line;
  while (running && std::getline(std::cin, line)) {
    if (line.size() > 8192)
      break;
    auto args = split(line, '\t');
    if (args.size() < 2)
      break;
    auto id = args[0], cmd = args[1];
    std::string result = "null";
    bool ok = true;
    try {
      if (cmd == "ping") {
        lastPing = GetTickCount64();
        continue;
      }
      if (cmd == "stop")
        break;
      if (cmd == "configure") {
        auto cfg = new Configuration{id, {}};
        if (args.size() > 2)
          for (auto part : split(args[2], ',')) {
            auto b = split(part, ':');
            if (b.size() != 4)
              throw std::runtime_error("binding");
            int vk = std::stoi(b[1]), mods = std::stoi(b[2]);
            if (vk < 1 || vk > 255 || mods < 0 || mods > 63)
              throw std::runtime_error("key");
            cfg->bindings.push_back({b[0], vk, mods, b[3] == "1"});
          }
        if (cfg->bindings.size() > 12) {
          delete cfg;
          throw std::runtime_error("count");
        }
        if (!PostThreadMessage(hookThread, CONFIG, 0,
                               reinterpret_cast<LPARAM>(cfg)))
          delete cfg;
        continue;
      }
      if (cmd == "capture") {
        auto capture =
            new CaptureCommand{id, args.size() > 2 && args[2] == "1"};
        if (!PostThreadMessage(hookThread, CAPTURE, 0,
                               reinterpret_cast<LPARAM>(capture)))
          delete capture;
        continue;
      }
      if (cmd == "target") {
        HWND hwnd = GetForegroundWindow();
        DWORD pid = 0;
        GetWindowThreadProcessId(hwnd, &pid);
        result = targetJson(hwnd, pid);
      } else if (cmd == "selection-clear") {
        if (args.size() > 2 && std::stoull(args[2]) == selection.token)
          selection.clear();
      } else if (cmd == "selection" || cmd == "selection-read" ||
                 cmd == "window-rect" || cmd == "paste" || cmd == "undo") {
        if (args.size() < 4)
          throw std::runtime_error("target");
        HWND hwnd = reinterpret_cast<HWND>(std::stoull(args[2]));
        DWORD pid = DWORD(std::stoul(args[3]));
        if (cmd == "selection-read") {
          std::wstring text;
          bool readOnly = true;
          ok = readSelection(hwnd, pid, text, readOnly);
          if (ok)
            result = "{\"text\":" + quote(utf8(text)) + ",\"readOnly\":" +
                     (readOnly ? "true" : "false") + "}";
        } else if (cmd == "window-rect") {
          RECT rect{};
          ok = windowRect(hwnd, pid, rect);
          if (ok)
            result = "{\"x\":" + std::to_string(rect.left) +
                     ",\"y\":" + std::to_string(rect.top) +
                     ",\"width\":" + std::to_string(rect.right - rect.left) +
                     ",\"height\":" + std::to_string(rect.bottom - rect.top) +
                     "}";
        } else if (cmd == "selection") {
          ok = captureSelection(hwnd, pid);
          if (ok)
            result = "{\"token\":" + quote(std::to_string(selection.token)) +
                     ",\"text\":" + quote(utf8(selection.text)) + "}";
        } else
          ok = inject(hwnd, pid, cmd == "undo" ? 'Z' : 'V',
                      args.size() > 4 ? std::stoull(args[4]) : 0);
      } else if (cmd == "process-name") {
        if (args.size() < 3)
          throw std::runtime_error("pid");
        HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE,
                                     DWORD(std::stoul(args[2])));
        if (process) {
          wchar_t buffer[32768];
          DWORD length = 32768;
          if (QueryFullProcessImageNameW(process, 0, buffer, &length)) {
            std::wstring name(buffer, length);
            auto pos = name.find_last_of(L"\\/");
            result = quote(
                utf8(name.substr(pos == std::wstring::npos ? 0 : pos + 1)));
          }
          CloseHandle(process);
        }
      } else
        throw std::runtime_error("command");
    } catch (...) {
      ok = false;
    }
    send("{\"id\":" + quote(id) + ",\"ok\":" + (ok ? "true" : "false") +
         ",\"result\":" + result + "}");
  }
  running = false;
  PostThreadMessage(hookThread, WM_QUIT, 0, 0);
}
int main() {
  hookThread = GetCurrentThreadId();
  MSG message;
  PeekMessage(&message, nullptr, 0, 0, PM_NOREMOVE);
  engine.emit = [](const auto &action, const auto &phase) {
    send("{\"event\":\"action\",\"action\":" + quote(action) +
         ",\"phase\":" + quote(phase) +
         ",\"target\":" + targetJson(gestureWindow, gesturePid) + "}");
  };
  hook =
      SetWindowsHookExW(WH_KEYBOARD_LL, keyboard, GetModuleHandle(nullptr), 0);
  if (!hook)
    return 2;
  lastPing = GetTickCount64();
  SetTimer(nullptr, 1, 5, nullptr);
  std::thread([] {
    while (running) {
      std::deque<std::string> batch;
      size_t read = hookRead.load(std::memory_order_relaxed);
      while (read != hookWrite.load(std::memory_order_acquire)) {
        batch.push_back(std::move(hookOutput[read]));
        read = (read + 1) % hookOutput.size();
        hookRead.store(read, std::memory_order_release);
      }
      {
        std::lock_guard lock(outputMutex);
        while (!output.empty()) {
          batch.push_back(std::move(output.front()));
          output.pop_front();
        }
      }
      for (const auto &line : batch)
        std::cout << line << '\n';
      if (!batch.empty())
        std::cout.flush();
      Sleep(2);
    }
  }).detach();
  std::thread(commands).detach();
  // Version 2: up to 12 bindings, selection-read and window-rect commands.
  send("{\"event\":\"ready\",\"version\":2}");
  while (running && GetMessage(&message, nullptr, 0, 0) > 0) {
    if (message.message == CONFIG) {
      auto cfg = reinterpret_cast<Configuration *>(message.lParam);
      flushCtrl();
      engine.reset();
      engine.bindings = std::move(cfg->bindings);
      send("{\"id\":" + quote(cfg->id) + ",\"ok\":true}");
      delete cfg;
    } else if (message.message == CAPTURE) {
      auto cmd = reinterpret_cast<CaptureCommand *>(message.lParam);
      capturing = cmd->enabled;
      captureUntil = GetTickCount64() + 30000;
      engine.reset();
      send("{\"id\":" + quote(cmd->id) + ",\"ok\":true}");
      delete cmd;
    } else if (message.message == WM_TIMER) {
      auto now = GetTickCount64();
      if (ctrlPending && now >= ctrlDeadline)
        flushCtrl();
      if (outputFault || now - lastPing > 5000)
        break;
      if (capturing && now > captureUntil) {
        capturing = false;
        engine.reset();
        send("{\"event\":\"capture-ended\"}");
      }
      if (!capturing)
        engine.tick(now);
    }
  }
  flushCtrl();
  UnhookWindowsHookEx(hook);
  running = false;
  // A stuck UI Automation provider must not keep the hook process alive.
  ExitProcess(0);
}

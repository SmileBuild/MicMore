#pragma once
#include <array>
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

namespace micmore {
struct Binding {
  std::string action;
  int key = 0;
  int modifiers = 0;
  bool hold = false;
};
struct Key {
  int code;
  bool down;
  uint64_t at;
};
struct Engine {
  std::vector<Binding> bindings;
  std::array<bool, 256> pressed{};
  int pending = -1, holding = -1;
  uint64_t pendingAt = 0;
  bool claimed = false;
  std::function<void(const std::string &, const std::string &)> emit;
  int modifiers(int except = 0) const {
    auto down = [&](int vk) { return vk != except && pressed[vk]; };
    return ((down(0xa2) || down(0xa3)) ? 1 : 0) |
           ((down(0xa4) || down(0xa5)) ? 2 : 0) |
           ((down(0xa0) || down(0xa1)) ? 4 : 0) |
           ((down(0x5b) || down(0x5c)) ? 8 : 0) | (down(0xa5) ? 16 : 0) |
           (down(0xa1) ? 32 : 0);
  }
  bool matches(const Binding &b) const {
    int actual = modifiers(b.key);
    if (b.modifiers & 16)
      actual &= ~2;
    else
      actual &= ~16;
    if (b.modifiers & 32)
      actual &= ~4;
    else
      actual &= ~32;
    return actual == b.modifiers;
  }
  void reset() {
    pressed.fill(false);
    pending = -1;
    holding = -1;
    claimed = false;
  }
  bool owns(int key) const {
    for (const auto &b : bindings)
      if (b.key == key || (key == 0xa5 && (b.modifiers & 16)))
        return true;
    return false;
  }
  void tick(uint64_t now) {
    if (pending >= 0 && bindings[pending].hold && now - pendingAt >= 100 &&
        !claimed) {
      holding = pending;
      pending = -1;
      claimed = true;
      emit(bindings[holding].action, "start");
    }
  }
  bool key(Key e) {
    if (e.code < 1 || e.code > 255)
      return false;
    bool repeat = e.down && pressed[e.code];
    pressed[e.code] = e.down;
    // An owned primary's keyup must also be swallowed, even after modifiers
    // release.
    bool consume = owns(e.code) && e.code == 0xa5;
    for (const auto &b : bindings)
      if (b.key == e.code && matches(b))
        consume = true;
    if (repeat)
      return consume;
    if (!e.down) {
      if (holding >= 0 && bindings[holding].key == e.code) {
        emit(bindings[holding].action, "stop");
        holding = -1;
        consume = true;
      }
      if (pending >= 0 && bindings[pending].key == e.code) {
        if (!claimed) {
          const auto b = bindings[pending];
          if (b.hold) {
            emit(b.action, "start");
            emit(b.action, "stop");
          } else
            emit(b.action, "toggle");
        }
        pending = -1;
        consume = true;
      }
      if (e.code == 0xa5)
        claimed = false;
      return consume;
    }
    if (holding >= 0)
      return consume;
    // Nonmatching extra keys invalidate a pending standalone modifier gesture.
    for (size_t i = 0; i < bindings.size(); ++i) {
      const auto &b = bindings[i];
      if (b.key != e.code || !matches(b))
        continue;
      if (b.key == 0xa5 && b.modifiers == 0) {
        pending = int(i);
        pendingAt = e.at;
        claimed = false;
      } else {
        claimed = true;
        pending = -1;
        if (b.hold) {
          holding = int(i);
          emit(b.action, "start");
        } else
          emit(b.action, "toggle");
      }
      return true;
    }
    if (pending >= 0 && e.code != bindings[pending].key) {
      pending = -1;
      claimed = true;
    }
    return consume;
  }
};
} // namespace micmore

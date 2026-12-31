#include "shortcut-engine.h"
#undef NDEBUG
#include <cassert>
#include <iostream>
#include <utility>
int main() {
  micmore::Engine e;
  std::vector<std::string> events;
  e.bindings = {{"dictate", 0xa5, 0, false},
                {"translate", 0xa1, 16, false},
                {"edit", 0x20, 16, false}};
  e.emit = [&](auto a, auto phase) { events.push_back(a + ":" + phase); };
  assert(e.key({0xa5, true, 0}));
  assert(events.empty());
  assert(e.key({0xa5, false, 10}));
  assert(events.back() == "dictate:toggle");
  events.clear();
  e.key({0xa5, true, 20});
  e.key({0x20, true, 30});
  e.key({0x20, false, 40});
  e.key({0xa5, false, 50});
  assert(events.size() == 1 && events[0] == "edit:toggle");
  events.clear();
  e.reset();
  e.bindings[0].hold = true;
  e.key({0xa5, true, 100});
  e.tick(199);
  assert(events.empty());
  e.tick(200);
  e.key({0xa5, true, 201});
  e.key({0xa5, false, 220});
  assert(events.size() == 2 && events[0] == "dictate:start" &&
         events[1] == "dictate:stop");
  events.clear();
  e.reset();
  e.key({0xa4, true, 0});
  e.key({0xa4, false, 10});
  assert(events.empty());
  // Ordinary space and left Alt must keep working when only right Alt chords
  // own space.
  assert(!e.key({0x20, true, 0}));
  assert(!e.key({0x20, false, 1}));
  e.bindings[0].hold = false;
  events.clear();
  e.reset();
  e.key({0xa5, true, 0});
  e.key({0xa1, true, 5});
  e.key({0xa5, false, 10});
  e.key({0xa1, false, 20});
  assert(events.size() == 1 && events[0] == "translate:toggle");
  // Unrelated combinations cancel a pending standalone modifier.
  events.clear();
  e.reset();
  e.key({0xa5, true, 0});
  e.key({'A', true, 5});
  e.key({'A', false, 6});
  e.key({0xa5, false, 10});
  assert(events.empty());
  // Reset on resume/capture must never replay an old gesture.
  events.clear();
  e.key({0xa5, true, 0});
  e.reset();
  e.key({0xa5, false, 5});
  assert(events.empty());
  e.bindings = {{"dictate", 0x20, 7, true}};
  e.reset();
  events.clear();
  e.key({0xa3, true, 0});
  e.key({0xa4, true, 1});
  e.key({0xa1, true, 2});
  e.key({0x20, true, 3});
  e.key({0xa3, false, 4});
  e.key({0x20, false, 5});
  assert(events.size() == 2 && events[1] == "dictate:stop");
  // Six bindings sharing right Alt: each chord resolves to its own action and
  // the standalone key still toggles dictation.
  e.bindings = {{"dictate", 0xa5, 0, false},     {"translate", 0xa1, 16, false},
                {"edit", 0x20, 16, false},       {"ask", 0xa3, 16, false},
                {"look", 'W', 16, false},        {"look-region", 'R', 16, false}};
  for (auto [key, expected] :
       {std::pair{0xa3, "ask:toggle"}, std::pair{int('W'), "look:toggle"},
        std::pair{int('R'), "look-region:toggle"}}) {
    e.reset();
    events.clear();
    e.key({0xa5, true, 0});
    e.key({key, true, 5});
    e.key({key, false, 10});
    e.key({0xa5, false, 20});
    assert(events.size() == 1 && events[0] == expected);
  }
  e.reset();
  events.clear();
  e.key({0xa5, true, 0});
  e.key({0xa5, false, 10});
  assert(events.size() == 1 && events[0] == "dictate:toggle");
  // W and R stay ordinary keys without right Alt.
  assert(!e.key({'W', true, 30}));
  assert(!e.key({'W', false, 31}));
  // 1.1.2 defaults sit next to right Alt: / . , L M. They fire only as right
  // Alt chords and stay ordinary keys otherwise.
  e.bindings = {{"dictate", 0xa5, 0, false}, {"ask", 0xbf, 16, false},
                {"look", 0xbe, 16, false},   {"look-region", 0xbc, 16, false},
                {"speak", 'L', 16, false},   {"memo", 'M', 16, false}};
  for (auto [key, expected] :
       {std::pair{0xbf, "ask:toggle"}, std::pair{0xbe, "look:toggle"},
        std::pair{0xbc, "look-region:toggle"}, std::pair{int('L'), "speak:toggle"},
        std::pair{int('M'), "memo:toggle"}}) {
    e.reset();
    events.clear();
    e.key({0xa5, true, 0});
    e.key({key, true, 5});
    e.key({key, false, 10});
    e.key({0xa5, false, 20});
    assert(events.size() == 1 && events[0] == expected);
    e.reset();
    assert(!e.key({key, true, 30}));
    assert(!e.key({key, false, 31}));
  }
  std::cout << "shortcut engine passed\n";
}

// The 2 GB block both sides of a binding see as one ArrayBuffer, and a bump-ish
// allocator over it. Shared by every native JS engine's bind.hpp.
#pragma once
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <iterator>
#include <map>
#include <unordered_map>
#ifdef _WIN32
// WIN32_LEAN_AND_MEAN is defined for the whole target in cpp/desktop's
// CMakeLists.txt, not here, so it isn't defined twice differently.
#include <windows.h>
#else
#include <sys/mman.h>
#endif
namespace shared {
// Pages are only given real memory once they are written to.
// quickjs-ng rejects any ArrayBuffer over INT32_MAX (2^31 - 1) bytes, so a
// flat 2 GiB arena is one byte too big for it to ever wrap as HEAPU8; staying
// a page under that ceiling leaves it room without giving anything back.
constexpr size_t capacity = (size_t(2) << 30) - 65536;
inline char *memory() {
  static char *const at = [] {
#ifdef _WIN32
    void *p = VirtualAlloc(nullptr, capacity, MEM_RESERVE | MEM_COMMIT,
                           PAGE_READWRITE);
    return static_cast<char *>(p);
#else
    void *p = mmap(nullptr, capacity, PROT_READ | PROT_WRITE,
                   MAP_PRIVATE | MAP_ANON, -1, 0);
    return p == MAP_FAILED ? nullptr : static_cast<char *>(p);
#endif
  }();
  return at;
}
// Unused stretches by offset, and the size of each one in use. Offset zero is
// never given out, as it stands for a null pointer.
inline std::map<unsigned, unsigned> spare{{16, unsigned(capacity - 16)}};
inline std::unordered_map<unsigned, unsigned> held;
inline unsigned allocate(double wanted) {
  if (!(wanted >= 0 && wanted < capacity - 16))
    return 0;
  const unsigned size = (std::max(1u, unsigned(wanted)) + 15) & ~15u;
  for (auto it = spare.begin(); it != spare.end(); ++it) {
    const auto [at, room] = *it;
    if (room < size)
      continue;
    spare.erase(it);
    if (room > size)
      spare[at + size] = room - size;
    held[at] = size;
    return at;
  }
  return 0;
}
inline void release(unsigned at) {
  const auto it = held.find(at);
  if (it == held.end())
    return;
  auto next = spare.emplace(at, it->second).first;
  held.erase(it);
  if (const auto after = std::next(next);
      after != spare.end() && next->first + next->second == after->first) {
    next->second += after->second;
    spare.erase(after);
  }
  if (next == spare.begin())
    return;
  const auto before = std::prev(next);
  if (before->first + before->second == next->first) {
    before->second += next->second;
    spare.erase(next);
  }
}
} // namespace shared

// Read-only buffers addressed by index in material graphs. Slots 0..66 of
// the WebGPU group are reserved for uniform blocks and texture/sampler pairs.
// Metal uses buffer indices 0..17 for draw state, geometry and instances.
#pragma once
#include <array>
#include <string>
#include <string_view>
#include <vector>

namespace DrawStorage {
constexpr unsigned count = 8, first = 80, metal = 18;
using Inputs = std::array<unsigned, count>;
struct Slot { unsigned index, stages; };

inline std::vector<Slot> find(std::string_view vs, std::string_view fs) {
  std::vector<Slot> slots;
  const auto has = [](std::string_view text) {
    return text.find("readonly buffer CPP3Storage") != text.npos;
  };
  if (!has(vs) && !has(fs)) return slots;
  for (unsigned slot = 0; slot < count; ++slot) {
    const auto name = "readonly buffer CPP3Storage" + std::to_string(slot) + " ";
    const unsigned stages = (vs.find(name) != vs.npos ? 1u : 0u) |
                            (fs.find(name) != fs.npos ? 2u : 0u);
    if (stages) slots.push_back({slot, stages});
  }
  return slots;
}
} // namespace DrawStorage

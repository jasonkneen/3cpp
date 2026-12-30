#pragma once
#include "abi.hpp"
#include <cstring>

namespace cpp3 {
// No bit fields: the layout is part of the JS/C++ ABI. Integer blend factors
// and equations are compact indices, independent of native API enum values.
struct Raster {
  unsigned blend, stencil, masks, reference;
  float units, slope, constant[4];
  bool operator==(const Raster &other) const {
    return !std::memcmp(this, &other, sizeof(*this));
  }
  unsigned compare() const { return stencil & 7; }
  unsigned fail() const { return (stencil >> 3) & 7; }
  unsigned depthFail() const { return (stencil >> 6) & 7; }
  unsigned pass() const { return (stencil >> 9) & 7; }
  unsigned readMask() const { return masks & 255; }
  unsigned writeMask() const { return (masks >> 8) & 255; }
  unsigned slopeBits() const {
    unsigned out;
    std::memcpy(&out, &slope, sizeof(out));
    return out;
  }
};
static_assert(sizeof(Raster) == 10 * 4);

struct BlendSettings {
  unsigned word;
  BlendSettings(const Raster &raster, unsigned flags)
      : word(flags & Additive ? 0x1414u : raster.blend) {}
  unsigned src() const { return word & 15; }
  unsigned dst() const { return (word >> 4) & 15; }
  unsigned srcAlpha() const { return (word >> 8) & 15; }
  unsigned dstAlpha() const { return (word >> 12) & 15; }
  unsigned rgbOp() const { return (word >> 16) & 7; }
  unsigned alphaOp() const { return (word >> 19) & 7; }
  bool usesConstant() const {
    return src() >= 11 || dst() >= 11 || srcAlpha() >= 11 || dstAlpha() >= 11;
  }
  bool alphaConstant() const { return src() >= 13 || dst() >= 13; }
};
} // namespace cpp3

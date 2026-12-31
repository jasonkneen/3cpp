#pragma once
#include "abi.hpp"
#include <cstring>

namespace cpp3 {
// No bit fields: the layout is part of the JS/C++ ABI. Integer blend factors
// and equations are compact indices, independent of native API enum values.
struct Raster {
  unsigned blend, stencil, masks, reference;
  float units, slope, constant[4];
  // The high byte of blend gives the length of the active prefix. Ordinary
  // draws do not have to initialize, compare, or key unused attachment slots.
  unsigned outputs[8];
  unsigned count() const { return blend >> 24; }
  bool operator==(const Raster &other) const {
    return !std::memcmp(this, &other, (10 + count()) * sizeof(unsigned));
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
static_assert(sizeof(Raster) == 18 * 4);

struct BlendSettings {
  unsigned word;
  bool enabled;
  BlendSettings(const Raster &raster, unsigned flags, unsigned i = 0)
      : word(i < raster.count() ? raster.outputs[i] :
             flags & Additive ? 0x1414u : raster.blend),
        enabled(i < raster.count() ? (word & (1u << 22)) != 0 :
                (flags & (Additive | Transparent)) != 0) {}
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
  // GPUs have one constant color per draw, including when only an auxiliary
  // output consumes it. WebGPU uses a replicated alpha for ConstantAlpha.
  static BlendSettings constant(const Raster &raster, unsigned flags) {
    BlendSettings b(raster,flags);
    for (unsigned i=1; i<raster.count() && !b.usesConstant(); ++i)
      b=BlendSettings(raster,flags,i);
    return b;
  }
};
} // namespace cpp3

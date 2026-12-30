#pragma once
#include <cstdint>
namespace cpp3 {
// Column-major matrices and 16-byte slots, shared by GLSL std140 and MSL.
struct Vertex {
  float xyz[3], normal[3], rgb[3], uv[2];
};
struct alignas(16) Draw {
  float projection[16], modelView[16], normalMatrix[16];
  float color[4], emission[4], ambient[4], sun[4], direction[4], fog[4],
      options[4], coating[4], modelMatrix[16], extra[32], lights[128];
};
static_assert(sizeof(Draw) == 256 * sizeof(float));
static_assert(sizeof(Vertex) == 11 * sizeof(float));
enum State : unsigned {
  Transparent = 1,
  NoDepth = 2,
  NoWrite = 4,
  Back = 8,
  Double = 16,
  Flip = 32,
  Additive = 64,
  NoColor = 128,
  AlphaCoverage = 256,
  PolygonBias = 512,
  DepthMask = 7 << 10,
  StencilTest = 8192
};
enum Mode : unsigned { Triangles, Lines, Points, Strip };
inline bool validRange(unsigned first, unsigned size, unsigned available) {
  return first <= available && size <= available - first;
}
} // namespace cpp3

// Vector input for GPU atlas rasterization, in physical pixels relative to a
// tile. All contours must be closed. Horizontal edges can be omitted.
#pragma once
#include "renderer.hpp"

namespace cpp3::ui {
struct Path {
  enum class Paint : unsigned { Mask, Linear, Radial, Conical };
  enum class Spread : unsigned { Pad, Repeat, Reflect };
  struct Stop {
    Color color;  // straight RGBA
    float position;
  };
  std::vector<Vec4> edges, clip; // from.x, from.y, to.x, to.y
  bool evenOdd = false, clipEvenOdd = false;
  Paint paint = Paint::Mask;
  Spread spread = Spread::Pad;
  // Two affine rows mapping tile pixels to gradient coordinates. A linear
  // gradient uses x, radial uses distance, conical uses the polar angle.
  Vec4 x, y;
  std::vector<Stop> stops;
};
struct PathTile {
  unsigned x, y, width, height;
  const Path* path;
};
} // namespace cpp3::ui

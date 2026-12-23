// The box and sphere around a mesh as its skeleton holds it now, for picking
// and culling. Drawing poses the vertices on its own.
#pragma once
#include "maths.hpp"
namespace cpp3 {
// `matrices` is laid out as palette() has it. `out` takes the corners, then the
// sphere's centre and radius. As in three.js the sphere grows a point at a
// time, so the order of the points decides which sphere it is, and with no
// points the box is inside out and the radius is -1. Returns false for a joint
// outside the skeleton.
inline bool skinBounds(const double *p, const unsigned *joints,
                       const double *weights, unsigned n,
                       const double *matrices, unsigned bones, double *out) {
  std::vector<double> poses(size_t(bones) * 16);
  for (unsigned i = 0; i < bones; ++i) {
    const double *bone = matrices + 32 * size_t(i + 1);
    double posed[16];
    multiply(posed, bone, bone + 16);
    multiply(&poses[16 * size_t(i)], posed, matrices + 16);
  }
  double *low = out, *high = out + 3, *center = out + 6, &radius = out[9];
  std::fill_n(low, 3, std::numeric_limits<double>::infinity());
  std::fill_n(high, 3, -std::numeric_limits<double>::infinity());
  std::fill_n(center, 3, 0.);
  radius = -1;
  for (size_t i = 0; i < n; ++i) {
    const double *v = p + 3 * i;
    double sum[3] = {}, at[3];
    for (unsigned k = 0; k < 4; ++k) {
      const double weight = weights[4 * i + k];
      if (weight == 0)
        continue;
      const unsigned joint = joints[4 * i + k];
      if (joint >= bones)
        return false;
      const double *m = &poses[16 * size_t(joint)];
      for (int j = 0; j < 3; ++j)
        sum[j] += weight *
                  (m[j] * v[0] + m[4 + j] * v[1] + m[8 + j] * v[2] + m[12 + j]);
    }
    // The way back is applied after the sum, so weights that don't add up to
    // one shrink the mesh towards the same place as they do in three.js.
    for (int j = 0; j < 3; ++j) {
      at[j] = matrices[j] * sum[0] + matrices[4 + j] * sum[1] +
              matrices[8 + j] * sum[2] + matrices[12 + j];
      low[j] = std::min(low[j], at[j]);
      high[j] = std::max(high[j], at[j]);
    }
    if (radius < 0) {
      std::copy_n(at, 3, center);
      radius = 0;
      continue;
    }
    double d[3];
    subtract(d, at, center);
    const double square = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    if (square <= radius * radius)
      continue;
    const double length = std::sqrt(square), grow = (length - radius) * .5;
    for (int j = 0; j < 3; ++j)
      center[j] += d[j] * (grow / length);
    radius += grow;
  }
  return true;
}
} // namespace cpp3

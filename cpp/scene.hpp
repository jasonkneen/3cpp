#pragma once
#include "abi.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <deque>
#include <vector>
// Culling, placement and draw order, shared by every backend.
namespace cpp3 {
// Matrices arrive as doubles, so large worlds keep their precision until the
// camera has been subtracted.
struct Item {
  double world[16];
  double sphere[4]; // A negative radius is never culled.
  double sprite[4]; // Whether it faces the camera, its turn and its centre.
};
struct View {
  double projection[16], view[16];
};
struct Placed {
  float modelView[16], normal[16], model[16], mirrored, spare[3];
};
struct Order {
  double z, visible;
};
struct RenderKey {
  double transparent, groupOrder, order, z, index;
};
struct Frame {
  View view;
  std::vector<Item> items;
  std::vector<Placed> placed;
  Placed copy;
};
static_assert(sizeof(Item) == 24 * sizeof(double));
static_assert(sizeof(Placed) == 52 * sizeof(float));

inline void multiply(double *out, const double *a, const double *b) {
  for (int c = 0; c < 4; ++c)
    for (int r = 0; r < 4; ++r)
      out[4 * c + r] = a[r] * b[4 * c] + a[4 + r] * b[4 * c + 1] +
                       a[8 + r] * b[4 * c + 2] + a[12 + r] * b[4 * c + 3];
}
inline void cross(double *out, const double *a, const double *b) {
  out[0] = a[1] * b[2] - a[2] * b[1];
  out[1] = a[2] * b[0] - a[0] * b[2];
  out[2] = a[0] * b[1] - a[1] * b[0];
}
inline double dot(const double *a, const double *b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
// Turns a sprite's axes to the camera, keeping its size.
inline void face(double *m, const double *sprite) {
  const double x = std::hypot(m[0], m[1], m[2]),
               y = std::hypot(m[4], m[5], m[6]), c = std::cos(sprite[1]),
               s = std::sin(sprite[1]);
  m[0] = x * c;
  m[1] = x * s;
  m[4] = -y * s;
  m[5] = y * c;
  m[2] = m[6] = 0;
  for (int i = 0; i < 2; ++i)
    m[12 + i] += (.5 - sprite[2]) * m[i] + (.5 - sprite[3]) * m[4 + i];
}
// The inverse transpose, which for a flattened object has no scale.
inline void normalMatrix(double *out, const double *m) {
  cross(out, m + 4, m + 8);
  cross(out + 3, m + 8, m);
  cross(out + 6, m, m + 4);
  const double volume = dot(m, out);
  if (volume)
    for (int i = 0; i < 9; ++i)
      out[i] /= volume;
}
inline void place(Placed &out, const double *world, const double *view,
                  const double *sprite) {
  double m[16], normal[9], side[3];
  multiply(m, view, world);
  if (sprite[0])
    face(m, sprite);
  normalMatrix(normal, m);
  std::memset(&out, 0, sizeof(out));
  for (int i = 0; i < 16; ++i) {
    out.modelView[i] = m[i];
    out.model[i] = world[i];
  }
  for (int c = 0; c < 3; ++c)
    for (int r = 0; r < 3; ++r)
      out.normal[4 * c + r] = normal[3 * c + r];
  out.normal[15] = 1;
  cross(side, world + 4, world + 8);
  out.mirrored = dot(world, side) < 0;
}
inline bool visible(const Item &item, const double (*planes)[4],
                    double (&centre)[3]) {
  const double *w = item.world, *s = item.sphere;
  if (s[3] < 0 && !s[0] && !s[1] && !s[2]) {
    std::copy_n(w + 12, 3, centre);
    return true;
  }
  double scale = 0;
  for (int r = 0; r < 3; ++r) {
    centre[r] = w[r] * s[0] + w[4 + r] * s[1] + w[8 + r] * s[2] + w[12 + r];
    scale = std::max(scale, dot(w + 4 * r, w + 4 * r));
  }
  if (s[3] < 0) return true;
  const double radius = s[3] * std::sqrt(scale);
  // A far plane 1e27 away rounds to no plane at all, and its distance to
  // anything isn't a number. It has to hide nothing, so this asks what is
  // outside rather than what is inside.
  for (int i = 0; i < 6; ++i)
    if (dot(planes[i], centre) + planes[i][3] < -radius)
      return false;
  return true;
}
inline void clipPlanes(const double *clip, double (&planes)[6][4]) {
  for (int i = 0; i < 6; ++i) {
    for (int j = 0; j < 4; ++j)
      planes[i][j] = clip[4 * j + 3] + (i & 1 ? 1 : -1) * clip[4 * j + i / 2];
    const double length = std::sqrt(dot(planes[i], planes[i]));
    for (double &x : planes[i])
      x /= length;
  }
}
inline void frustumPlanes(const View &view, double (&planes)[6][4]) {
  double clip[16];
  multiply(clip, view.projection, view.view);
  clipPlanes(clip, planes);
}
inline void arrange(Frame &frame, const Item *items, unsigned count,
                    const View &view, Order *order) {
  frame.view = view;
  frame.items.assign(items, items + count);
  frame.placed.resize(count);
  double planes[6][4], clip[16];
  multiply(clip, view.projection, view.view);
  clipPlanes(clip, planes);
  for (unsigned i = 0; i < count; ++i) {
    const double *w = items[i].world;
    double centre[3];
    order[i].visible = visible(items[i], planes, centre);
    // Sort on clip-space depth of the same centre used for culling.
    order[i].z = clip[2]*centre[0] + clip[6]*centre[1] + clip[10]*centre[2] + clip[14];
    if (order[i].visible)
      place(frame.placed[i], w, view.view, items[i].sprite);
  }
}
// Moves an object that changed after it was arranged.
inline void replace(Frame &frame, unsigned item, const double *world) {
  auto &it = frame.items.at(item);
  std::copy_n(world, 16, it.world);
  place(frame.placed.at(item), world, frame.view.view, it.sprite);
}
// Places one copy of an instanced object, for drawing on its own.
inline void placeCopy(Frame &frame, unsigned item, const double *local) {
  double world[16];
  const auto &it = frame.items.at(item);
  multiply(world, it.world, local);
  place(frame.copy, world, frame.view.view, it.sprite);
}
inline const Placed &placed(const Frame &frame, int item) {
  return item < 0 ? frame.copy : frame.placed.at(item);
}
inline void fill(Draw &draw, const Placed &p) {
  std::copy_n(p.modelView, 16, draw.modelView);
  std::copy_n(p.normal, 16, draw.normalMatrix);
  std::copy_n(p.model, 16, draw.modelMatrix);
}
inline void sortKeys(RenderKey *items, unsigned count) {
  std::stable_sort(items, items + count, [](const auto &a, const auto &b) {
    if (a.transparent != b.transparent)
      return a.transparent < b.transparent;
    if (a.groupOrder != b.groupOrder)
      return a.groupOrder < b.groupOrder;
    if (a.order != b.order)
      return a.order < b.order;
    return a.transparent ? a.z > b.z : a.z < b.z;
  });
}
// A render started from inside another gets a frame of its own.
inline Frame &frameAt(unsigned depth) {
  static std::deque<Frame> frames;
  while (frames.size() <= depth)
    frames.emplace_back();
  return frames[depth];
}
} // namespace cpp3

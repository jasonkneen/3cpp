// Qt-free UI draw list. All coordinates, radii and widths are in logical pixels.
#pragma once
#include <algorithm>
#include <cstdint>
#include <span>
#include <vector>

namespace cpp3::ui {
struct Vec4 {
  float x = 0, y = 0, z = 0, w = 0;
};
using Rect = Vec4;   // left, top, width, height
using Color = Vec4;  // straight RGBA, in the target color space

#define CPP3_UI_WALLPAPER 1
enum class Wallpaper : unsigned { Aurora = 1, LiquidGlass, Contour, Halftone };
enum class Brush : unsigned {
  Rectangle, Line, Shadow, Grid, Ripple, Beams, Orb, Traveler, Glass, Shader, Image, Ellipse, Wallpaper
};

// One instance of a quad. Layout also used by custom fragment shaders.
// Inputs use straight alpha, output is premultiplied. The order is painter's order.
struct Primitive {
  Rect bounds;
  Color fill, end, border, accent;
  Vec4 style; // brush, radius, stroke width, effect parameter
  Vec4 data, extra;
  // Ordinary 2D shapes and atlas images use extra for a per-instance hard
  // clip, in logical units. Shader and orb brushes keep their own parameters.
};
struct View {
  Vec4 size; // logical width, height, pixels per unit, seconds
  Rect clip;
  Vec4 options; // clip radius, reserved
};
static_assert(sizeof(Primitive) == 128 && sizeof(View) == 48);

class Frame {
public:
  void reset(float width, float height, float pixelRatio, float seconds = 0);
  void setSeconds(float seconds) { view_.size.w = seconds; }
  void mask(Rect clip, float radius);
  void rectangle(Rect box, float radius, Color fill, Color stroke = {}, float width = 0);
  void gradient(Rect box, float radius, Color top, Color bottom,
                Color stroke = {}, float width = 0);
  void shadow(Rect box, float radius, Color color, float spread);
  // Premultiplied source from the host texture. UV is {left,top,width,height}.
  // Use a separate batch from glass, which owns the same texture binding.
  void image(Rect box, Rect uv = {0,0,1,1}, float opacity = 1);
  void ellipse(Rect box, Color fill, Color stroke = {}, float width = 0);
  // Add a previously recorded primitive to the batch, preserving its clip.
  void append(const Primitive &primitive) { items_.push_back(primitive); }
  void line(Vec4 endpoints, float width, Color from, Color to);
  // Place a moving dot on the segment containing its current distance along a path.
  // Range is [start, end) as a fraction of total path length.
  void traveler(Vec4 endpoints, float start, float end, float cyclesPerSecond,
                float radius, Color fill, Color stroke, float strokeWidth);
  void grid(float pitch, float x, float y, bool dots, Color color);
  void backdrop(bool beams, float phase, float radius, Color card, Color edge,
                Color primary, Color chart1, Color chart2);
  void orb(float breath, float amplitude, float glow, float glowRadius,
           float ripple, float sweep, float voice, float light, Color foreground);
  // A translucent lens over the previously recorded shapes. The background is
  // sampled from a separate texture, never from the active color attachment.
  void glass(Rect box, float radius, Color tint, Color rim, float blur, float bend);
  // Effect 0 is the built-in glass background. Positive IDs dispatch to the
  // application's cpp3Effect function. Both parameter vectors are per instance.
  void shader(Rect box, float radius, unsigned effect, Color from, Color to,
              Vec4 params = {}, Vec4 extra = {});
  // One 36-second loop. Quiet center attenuates the reading area, 0–1.
  void wallpaper(Rect box, float radius, Wallpaper pattern, Color paper,
                 Color first, Color second, Color third, float intensity = 1,
                 float scale = 1, float quietCenter = 0, float grain = 3);
  Primitive &add(Brush brush, Rect box);
  const View &view() const { return view_; }
  std::span<const Primitive> items() const { return items_; }
  std::size_t backgroundCount() const { return firstGlass_; }
private:
  View view_{};
  std::vector<Primitive> items_;
  std::size_t firstGlass_ = 0;
};

inline void Frame::reset(float width, float height, float pixelRatio, float seconds) {
  view_ = {{width, height, pixelRatio, seconds}, {0, 0, width, height}, {}};
  items_.clear();
  firstGlass_ = 0;
}
inline void Frame::mask(Rect clip, float radius) {
  view_.clip = clip;
  view_.options.x = radius;
}
inline Primitive &Frame::add(Brush brush, Rect box) {
  auto &item = items_.emplace_back();
  item.style.x = float(brush);
  item.bounds = box;
  return item;
}
inline void Frame::rectangle(Rect box, float radius, Color fill, Color stroke, float width) {
  gradient(box, radius, fill, fill, stroke, width);
}
inline void Frame::gradient(Rect box, float radius, Color top, Color bottom,
                     Color stroke, float width) {
  auto &p = add(Brush::Rectangle, box);
  p.fill = top;
  p.end = bottom;
  p.border = stroke;
  p.style.y = radius;
  p.style.z = width;
}
inline void Frame::image(Rect box, Rect uv, float opacity) {
  auto &p = add(Brush::Image, box);
  p.data = uv;
  p.style.w = std::clamp(opacity, 0.f, 1.f);
}
inline void Frame::ellipse(Rect box, Color fill, Color stroke, float width) {
  auto &p = add(Brush::Ellipse, box);
  p.fill = p.end = fill;
  p.border = stroke;
  p.style.z = width;
}
inline void Frame::shadow(Rect box, float radius, Color color, float spread) {
  auto &p = add(Brush::Shadow, box);
  p.fill = color;
  p.style.y = radius;
  p.style.z = std::max(0.01f, spread);
}
inline void Frame::line(Vec4 endpoints, float width, Color from, Color to) {
  auto &p = add(Brush::Line, endpoints);
  p.fill = from;
  p.end = to;
  p.style.z = width;
}
inline void Frame::traveler(Vec4 endpoints, float start, float end, float cyclesPerSecond,
                     float radius, Color fill, Color stroke, float strokeWidth) {
  if (end <= start) return;
  auto &p = add(Brush::Traveler, endpoints);
  p.fill = fill;
  p.border = stroke;
  p.style.y = radius;
  p.style.z = strokeWidth;
  p.data = {start, end, cyclesPerSecond, 0};
}
inline void Frame::grid(float pitch, float x, float y, bool dots, Color color) {
  if (pitch <= 0) return;
  auto &p = add(Brush::Grid, {0, 0, view_.size.x, view_.size.y});
  p.fill = color;
  p.data = {pitch, x, y, dots ? 1.f : 0.f};
}
inline void Frame::backdrop(bool beams, float phase, float radius, Color card, Color edge,
                     Color primary, Color chart1, Color chart2) {
  auto &p = add(beams ? Brush::Beams : Brush::Ripple, {0, 0, view_.size.x, view_.size.y});
  p.style.y = radius;
  p.style.z = 1;
  p.style.w = phase;
  p.fill = card;
  p.end = beams ? chart1 : primary;
  p.accent = chart2;
  p.border = edge;
}
inline void Frame::orb(float breath, float amplitude, float glow, float glowRadius,
                float ripple, float sweep, float voice, float light, Color foreground) {
  auto &p = add(Brush::Orb, {0, 0, view_.size.x, view_.size.y});
  p.fill = foreground;
  p.data = {breath, amplitude, glow, glowRadius};
  p.extra = {ripple, sweep, voice, light};
}
inline void Frame::shader(Rect box, float radius, unsigned effect, Color from, Color to,
                          Vec4 params, Vec4 extra) {
  auto &p = add(Brush::Shader, box);
  p.style.y = radius;
  p.style.w = float(effect);
  p.fill = from;
  p.end = to;
  p.data = params;
  p.extra = extra;
}
inline void Frame::wallpaper(Rect box, float radius, Wallpaper pattern, Color paper,
                             Color first, Color second, Color third, float intensity,
                             float scale, float quietCenter, float grain) {
  auto &p = add(Brush::Wallpaper, box);
  p.style.y = radius;
  p.style.w = float(pattern);
  p.fill = paper;
  p.end = first;
  p.border = second;
  p.accent = third;
  p.data = {intensity, scale, quietCenter, grain};
}
inline void Frame::glass(Rect box, float radius, Color tint, Color rim, float blur, float bend) {
  if (items_.empty()) rectangle({0, 0, view_.size.x, view_.size.y}, 0, {});
  const bool resolve = !firstGlass_;
  if (resolve) firstGlass_ = items_.size();
  auto &p = add(Brush::Glass, box);
  // The first lens also resolves the background outside its bounds. No
  // need to shade the entire background twice or blend an opaque copy.
  p.style.w = resolve ? 1.f : 0.f;
  p.fill = tint;
  p.border = rim;
  p.style.y = radius;
  p.style.z = 1;
  p.data = {std::max(0.f, blur), bend, 0, 0};
}
} // namespace cpp3::ui

#pragma once
#include "art.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>
#include <glm/gtc/type_ptr.hpp>
#include <string>
#include <vector>
using namespace glm;
using std::vector;
constexpr float circleRadians = 6.28318530718f;
constexpr int count = std::size(art::names);
struct Cell {
  int id;
  float coast, h;
};
struct Vertex {
  vec3 p;
  vec2 uv;
  vec3 color;
};
struct Instance {
  mat4 model;
  vec3 color;
};
struct Map {
  vector<int> ids;
  vector<vec3> centers;
  int tiny = -1;
  vec3 downhill{};
  void layout(const vector<int> &list) {
    ids = list;
    tiny = -1;
    centers.clear();
    for (int i = 0; i < int(ids.size()); i++) {
      vec3 c;
      if (ids.size() == 1)
        c = {0, 0, 1};
      else if (i < 3)
        c = normalize(std::array<vec3, 3>{
            {{-.51, .21, .84}, {.55, .21, .81}, {.01, -.62, .78}}}[i]);
      else {
        float best = -1;
        for (int j = 0; j < 512; j++) {
          const double y = (j + .5) / 256 - 1, r = std::sqrt(1 - y * y),
                       a = j * 2.39996;
          vec3 p(r * std::cos(a), y, r * std::sin(a));
          float d = 5;
          for (auto q : centers)
            d = min(d, dot(p - q, p - q));
          if (d > best) {
            best = d;
            c = p;
          }
        }
      }
      centers.push_back(c);
      if (ids[i] == art::tiny)
        tiny = i;
      if (ids[i] == art::ski)
        downhill = quat(vec3(0, 1, 0), c) * vec3(0, 0, 1);
    }
  }
  Cell sample(vec3 p) const {
    if (ids.empty())
      return {-1, -1, 1};
    const auto x = p.x, y = p.y, z = p.z;
    float dist = tiny < 0 ? 10 : distance(p, centers[tiny]);
    float island = .123f - dist + .013f * sin(35 * x + 17 * y) * cos(29 * z);
    if (dist < .17f || (ids.size() == 1 && tiny == 0))
      return {tiny, island, 1 + clamp(island * .55f, 0.f, .042f)};
    int id = tiny == 0 ? 1 : 0;
    for (int i = 1; i < int(ids.size()); i++)
      if (i != tiny && dot(p, centers[i]) > dot(p, centers[id]))
        id = i;
    auto c = centers[id];
    float d = distance(c, p);
    float f = min(.59f, 1.67f / std::sqrt(float(ids.size()))) - d +
              .064f * sin(11 * x + 4 * z) * cos(y * 12) +
              .032f * sin(26 * y - 13 * z) + .016f * sin(44 * x + 21 * y);
    f = max(island, min(f, dist - .256f + .016f * sin(29 * y + 11 * x)));
    int kind = ids[id];
#ifdef BW_HARBOR_ISLAND
    // The city mesh supplies its own vertical seawalls and paved surface.
    if (kind == art::harbor)
      return {id, -.105f, 1.f};
#endif
    if (kind == art::ski)
      return {
          id, f,
          1 + smoothstep(0.f, .08f, f) *
                  (.052f + .145f * smoothstep(-.15f, .16f, -dot(p, downhill)))};
    bool flat = kind == art::field || kind == art::hall;
#ifdef BW_THEMED_ISLANDS
    if (art::themed[kind]) f = max(f, .204f - d);
    if (kind == art::lagoon) f = min(f, d - .153f);
    flat = flat || art::themed[kind] || kind == art::lagoon;
#endif
    float ridge = (flat ? smoothstep(.222f, .30f, d) : 1.f) *
                  max(0.f, 1 - 4 * abs(y - c.y - .24f + .08f * sin(x * 14)));
    float h =
        1 + max(0.f, min(.055f, f * .56f) + min(1.f, f * 5) * ridge *
                                                (.085f + .06f * sin(28 * x) +
                                                 .035f * cos(25 * z)));
    return {id, f, h};
  }
  Vertex ground(vec3 p) const {
    p = normalize(p);
    auto [id, f, h] = sample(p);
    int k = id < 0 ? 0 : ids[id];
    unsigned rgb = k == art::ski ? 0xe1f5ff
                   : h > 1.152f  ? 0xfffcf6
                   : h > 1.09f   ? (k ? 0x597b84 : 0x7861ac)
                                 : art::colors[k % std::size(art::colors)];
    vec3 tint =
        pow(vec3(rgb >> 16, (rgb >> 8) & 255, rgb & 255) / 255.f, vec3(2.2));
    tint *= .88f + .1f * sin(28 * p.x + 14 * p.y) * sin(22 * p.z) +
            .055f * sin(91 * p.y + 35 * p.z);
    return {p * h, {f, 0}, tint};
  }
};

struct Camera {
  quat rotation{1, 0, 0, 0};
  float width = 1, height = 1, zoom = 1, z = 5.32f, shift = 0, tilt = .32f;
  mat4 proj{1}, view{1};
  void resize(float w, float h, float scale, float fov, float blur,
              float margin) {
    width = max(w, 1.f);
    height = max(h, 1.f);
    zoom = clamp(scale, .8f, 2.15f);
    float aspect = width / height, base = max(5.32f, 5.25f / aspect);
    float slope = tan(radians(fov) * .5f);
    z = std::hypot(1.355f, std::sqrt(base * base - 1.355f * 1.355f) *
                               tan(circleRadians / 20) / slope);
    shift = margin / width;
    tilt = blur;
    proj = perspective(2 * atan(slope / zoom), aspect, .1f, 60.f);
    proj[2][0] = shift;
    view = translate(mat4(1), vec3(0, 0, -z));
  }
  vec3 ray(float x, float y) const {
    return normalize(vec3((2 * x / width - 1 + shift) / proj[0][0],
                          (1 - 2 * y / height) / proj[1][1], -1));
  }
  vec3 point(float x, float y, float radius = 1) const {
    vec3 dir = ray(x, y);
    float b = -z * dir.z, disc = b * b - z * z + radius * radius;
    if (disc <= 0)
      return vec3(0);
    return vec3(0, 0, z) + dir * (b - std::sqrt(disc));
  }
  void roll(float x, float y, float u, float v) {
    const vec3 a = point(x, y), b = point(u, v), axis(v - y, u - x, 0);
    if (length(axis) < .0001f)
      return;
    quat turn =
        min(a.z, b.z) > 1 / z + .08f
            ? quat(normalize(a), normalize(b))
            : angleAxis(length(axis) * 2 * (z - 1) / (height * proj[1][1]),
                        normalize(axis));
    rotation = normalize(turn * rotation);
  }
  vec2 project(vec3 p) const {
    vec4 q = proj * view * vec4(rotation * p, 1);
    return vec2(q) / q.w;
  }
  int pick(const Map &map, float x, float y) const {
    // Refine the hit against the displaced surface along the viewing ray.
    vec3 dir = inverse(rotation) * ray(x, y),
         eye = inverse(rotation) * vec3(0, 0, z);
    for (float t = z - 1.35f; t <= z; t += .006f) {
      vec3 p = eye + dir * t;
      auto cell = map.sample(normalize(p));
      if (length(p) <= cell.h)
        return cell.id;
    }
    return -1;
  }
};

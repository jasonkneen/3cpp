// Uniforms declared outside any block. WebGL sets them one at a time. Metal and
// WebGPU gather them into a block of their own, filled here for each draw.
#pragma once
#include "api.hpp"
#include <algorithm>
#include <cstring>

// What a sampler reads: a flat, solid or cube texture, or depths to compare.
enum class Form { Flat, Solid, Cube, Depth, Array, Count };
// One uniform in that block, laid out as std140 lays it out.
struct Member {
  std::string name;
  bool whole; // Holds integers rather than floats.
  unsigned offset, rows, columns, count, column, stride;
};
// A value a material supplies, and where it sits after the Call, in 32-bit words.
struct Param {
  std::string name;
  unsigned offset, size;
  bool whole;
};
// Where a member gets its value: from the engine, or from the material.
struct Source {
  enum { Material, View, Position, Orthographic, Exposure, LogDepth, SunMatrix,
         SunParams, Probe, Radiance, LocalOn, Tile, Range, Filter, Matrix,
         Axes, Frame } from;
  unsigned offset;
};
static std::vector<Source> findSources(const std::vector<Member> &members,
                                       const Samplers &units,
                                       std::vector<Param> &params) {
  const struct {
    const char *name;
    bool own;
    decltype(Source::from) from;
  } known[] = {{"viewMatrix", true, Source::View},
               {"cameraPosition", true, Source::Position},
               {"isOrthographic", true, Source::Orthographic},
               {"toneMappingExposure", true, Source::Exposure},
               {"logDepthBufFC", true, Source::LogDepth},
               {"gpuFrame", true, Source::Frame},
               {"sunMatrix", units.sun, Source::SunMatrix},
               {"sunParams", units.sun, Source::SunParams},
               {"probeView", units.probe, Source::View},
               {"probeParams", units.probe, Source::Probe},
               {"radianceInfo", units.radiance, Source::Radiance},
               {"localShadowOn", units.local, Source::LocalOn},
               {"localShadowTile", units.local, Source::Tile},
               {"localShadowRange", units.local, Source::Range},
               {"localShadowFilter", units.local, Source::Filter},
               {"localShadowMatrix", units.local, Source::Matrix},
               {"localShadowAxes", units.local, Source::Axes}};
  std::vector<Source> sources;
  for (const auto &m : members) {
    const auto engine =
        std::find_if(std::begin(known), std::end(known),
                     [&](const auto &k) { return k.own && m.name == k.name; });
    if (engine != std::end(known)) {
      sources.push_back({engine->from, 0});
      continue;
    }
    auto param = std::find_if(params.begin(), params.end(),
                              [&](const Param &x) { return x.name == m.name; });
    if (param == params.end()) {
      const unsigned end =
          params.empty() ? 0 : params.back().offset + params.back().size;
      params.push_back({m.name, end, m.count * m.columns * m.rows, m.whole});
      param = params.end() - 1;
    }
    sources.push_back({Source::Material, param->offset});
  }
  return sources;
}
// What programInputs tells JavaScript: samplers, then values and their places.
static const char *listInputs(const std::string &samplers,
                              const std::vector<Param> &params) {
  static std::string text;
  text = samplers;
  for (const auto &x : params)
    text += x.name + " " + std::to_string(x.offset) + " " +
            std::to_string(x.size) + (x.whole ? " i\n" : "\n");
  return text.c_str();
}
static void fillLoose(char *block, const std::vector<Member> &members,
                      const std::vector<Source> &sources, const Call &call,
                      const Eye &eye, const Sun &sun, const Local &local,
                      const float *frame = nullptr) {
  const auto *values = reinterpret_cast<const float *>(&call + 1);
  const float none[16]{}, on = call.local != 0;
  for (size_t j = 0; j < members.size(); ++j) {
    const auto &m = members[j];
    const auto &s = sources[j];
    const float *v = values + s.offset;
    switch (s.from) {
    case Source::Material: break;
    case Source::View: v = eye.view; break;
    case Source::Position: v = eye.position; break;
    case Source::Orthographic: v = &eye.orthographic; break;
    case Source::Exposure: v = &eye.exposure; break;
    case Source::LogDepth: v = &eye.logDepth; break;
    case Source::SunMatrix: v = sun.matrix; break;
    case Source::SunParams: v = call.sun ? sun.params : none; break;
    case Source::Probe: v = call.probe; break;
    case Source::Radiance: v = call.radiance; break;
    case Source::LocalOn: v = &on; break;
    case Source::Tile: v = local.tile; break;
    case Source::Range: v = local.range; break;
    case Source::Filter: v = local.filter; break;
    case Source::Matrix: v = local.matrix; break;
    case Source::Axes: v = local.axes; break;
    case Source::Frame: v = frame; break;
    }
    for (unsigned n = 0; n < m.count; ++n)
      for (unsigned column = 0; column < m.columns; ++column)
        for (unsigned row = 0; row < m.rows; ++row, ++v) {
          char *to =
              block + m.offset + n * m.stride + column * m.column + row * 4;
          // JS writes reflected material integers as raw words, preserving
          // all 32 bits. Engine-owned scalars still arrive in float slots.
          if (m.whole && s.from != Source::Material) {
            const int whole = int(*v);
            std::memcpy(to, &whole, 4);
          } else
            std::memcpy(to, v, 4);
        }
  }
}
// Adds a fourth channel holding one, for lack of three-channel textures.
static const void *pad(const void *data, size_t count, unsigned kind,
                       std::vector<char> &out) {
  static constexpr unsigned char one[3][4] = {
      {255}, {0, 0x3c}, {0, 0, 0x80, 0x3f}};
  const size_t width = size_t(1) << kind;
  out.resize(count * 4 * width);
  for (size_t i = 0; i < count; ++i) {
    std::memcpy(&out[i * 4 * width],
                static_cast<const char *>(data) + i * 3 * width, 3 * width);
    std::memcpy(&out[(i * 4 + 3) * width], one[kind], width);
  }
  return out.data();
}

// Built-in post-processing: EffectComposer's chain, buffer swapping, and the
// shaders of RenderPass, OutputPass and the rest. A scene's own Pass
// subclass, or a ShaderPass it built itself, keeps running as JS: this file
// only takes over the chain of built-ins, so a chain made only of those
// takes one call into the engine.
//
// RenderPass's scene draw has no frame.hpp to call yet, so PassKind::Render
// is treated exactly like PassKind::Custom below: composePasses stops there
// and JS runs that one pass with today's code, then resumes the chain. That
// is the only part of this file standing in for work frame.hpp will do.
#pragma once
#include "backend.hpp"
#include <array>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace cpp3::passes {

// One full-screen triangle, uploaded once and reused by every quad pass.
inline constexpr unsigned quadMesh = owned + 0x01000000;
inline bool quadReady = false;
inline void ensureQuad() {
  if (quadReady)
    return;
  quadReady = true;
  Vertex v[3]{};
  v[0].xyz[0] = -1;
  v[0].xyz[1] = -1;
  v[0].uv[0] = 0;
  v[0].uv[1] = 0;
  v[1].xyz[0] = 3;
  v[1].xyz[1] = -1;
  v[1].uv[0] = 2;
  v[1].uv[1] = 0;
  v[2].xyz[0] = -1;
  v[2].xyz[1] = 3;
  v[2].uv[0] = 0;
  v[2].uv[1] = 2;
  upload(quadMesh, v, 3, nullptr, 0);
}

// A compiled full-screen program and where its named values go, parsed once
// from programInputs the same way webgl.js's compile() does.
struct Program {
  unsigned id = 0;
  std::vector<std::string> samplers;
  std::unordered_map<std::string, std::pair<unsigned, unsigned>> params;
  unsigned length = 0; // floats following the Call in memory
};

inline std::unordered_map<std::string, Program> programCache;
inline unsigned nextProgramId = owned + 0x01100000;

inline Program &compileQuad(const std::string &key, const char *vertex,
                            const char *fragment) {
  auto found = programCache.find(key);
  if (found != programCache.end())
    return found->second;
  Program program;
  program.id = ++nextProgramId;
  if (!compileProgram(program.id, vertex, fragment))
    throw std::runtime_error("3cpp pass shader compilation failed: " + key);
  for (std::string_view text = programInputs(program.id); !text.empty();) {
    const size_t nl = text.find('\n');
    const std::string_view line = text.substr(0, nl == text.npos ? text.size() : nl);
    text = nl == text.npos ? std::string_view() : text.substr(nl + 1);
    if (line.empty())
      continue;
    const size_t sp1 = line.find(' ');
    if (sp1 == line.npos) {
      program.samplers.emplace_back(line);
      continue;
    }
    const size_t sp2 = line.find(' ', sp1 + 1);
    const unsigned offset = std::stoul(std::string(line.substr(sp1 + 1, sp2 - sp1 - 1))),
                   size = std::stoul(std::string(line.substr(sp2 + 1)));
    program.params[std::string(line.substr(0, sp1))] = {offset, size};
    program.length = std::max(program.length, offset + size);
  }
  return programCache.emplace(key, std::move(program)).first->second;
}

// A full-screen draw with the program's named samplers and float values set.
// Values missing from the program (an unused uniform) are silently skipped,
// as three.js's own uniform application does.
struct Value {
  const char *name;
  std::array<float, 4> v;
  unsigned size;
};
inline void drawQuad(Program &program, unsigned target, unsigned width,
                     unsigned height, bool clear, const float color[4],
                     const std::vector<std::pair<const char *, unsigned>> &textures,
                     const std::vector<Value> &values, unsigned extraFlags = 0) {
  ensureQuad();
  bindTarget(target, 0);
  const int box[4] = {0, 0, int(width), int(height)};
  area(box, false);
  if (clear)
    clearFrame(true, false, false, color[0], color[1], color[2], color[3]);
  std::vector<unsigned char> buffer(sizeof(Call) + size_t(program.length) * sizeof(float), 0);
  Call *call = reinterpret_cast<Call *>(buffer.data());
  call->program = program.id;
  call->mesh = quadMesh;
  call->flags = NoDepth | NoWrite | extraFlags;
  call->mode = Triangles;
  call->first = 0;
  call->size = 3;
  call->item = -1;
  for (auto &t : call->textures)
    t = nothing;
  for (auto &[name, id] : textures)
    for (unsigned i = 0; i < program.samplers.size(); i++)
      if (program.samplers[i] == name)
        call->textures[1 + i] = id;
  float *data = reinterpret_cast<float *>(buffer.data() + sizeof(Call));
  for (auto &value : values) {
    const auto found = program.params.find(value.name);
    if (found == program.params.end())
      continue;
    const auto [offset, size] = found->second;
    for (unsigned k = 0; k < size && k < value.size; k++)
      data[offset + k] = value.v[k];
  }
  draw(call);
}

// Space uses a linear HDR composer and applies display conversion once,
// last: matches src/passes.js's OutputPass exactly, so pixels do not move.
inline const char *const outputVertex =
    "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position,1.);}";
inline const char *const outputFragment = R"(
uniform sampler2D tDiffuse;
uniform float exposure;
uniform float filmic;
uniform float srgb;
varying vec2 vUv;
void main(){
vec4 pixel=texture2D(tDiffuse,vUv);
vec3 c=pixel.rgb;
if(filmic>0.5){
mat3 inputMatrix=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777);
mat3 outputMatrix=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
vec3 v=inputMatrix*(c*(exposure/.6));
c=clamp(outputMatrix*((v*(v+.0245786)-.000090537)/(v*(.983729*v+.432951)+.238081)),0.,1.);
}
if(srgb>.5)c=mix(1.055*pow(max(vec3(0.),c),vec3(.41666))-.055,12.92*c,lessThanEqual(c,vec3(.0031308)));
gl_FragColor=vec4(c,pixel.a);
})";

inline Program &outputProgram() {
  return compileQuad("output", outputVertex, outputFragment);
}

// UnrealBloomPass: a bright-pass filter, five separable gaussian blurs at
// halving resolutions, and an additive combine. Matches
// src/effects.js's UnrealBloomPass exactly, including its soft-knee
// threshold and its per-level weight curve.
inline const char *const highPassFragment = R"(
uniform sampler2D tDiffuse;
uniform float cutoff;
varying vec2 vUv;
void main(){
vec4 texel = texture2D( tDiffuse, vUv );
vec3 color=clamp(texel.rgb,0.,65504.);
float luma=dot(color,vec3(.2126,.7152,.0722));
float knee=max(.001,.25*cutoff);
float soft=clamp(luma-cutoff+knee,0.,2.*knee);
float excess=max(luma-cutoff,soft*soft/(4.*knee));
float glow=excess/(1.+excess);
gl_FragColor=vec4(color*(glow/max(luma,.00001)),1.);
})";
inline const char *const combineFragment = R"(
uniform sampler2D tDiffuse;
uniform vec3 factor;
varying vec2 vUv;
void main(){gl_FragColor=vec4(texture2D(tDiffuse,vUv).rgb*factor,1.);})";

inline Program &highPassProgram() {
  return compileQuad("bloomHighPass", outputVertex, highPassFragment);
}
inline Program &combineProgram() {
  return compileQuad("bloomCombine", outputVertex, combineFragment);
}
// Same separable 1D gaussian src/effects.js's gaussian(radius) builds, with
// every coefficient computed the same way so the taps round to the same
// float once the shader compiles, whatever text format prints them with.
inline Program &blurProgram(unsigned radius) {
  const std::string key = "bloomBlur" + std::to_string(radius);
  auto found = programCache.find(key);
  if (found != programCache.end())
    return found->second;
  const double sigma = radius / 3.0;
  std::vector<double> coeff(radius);
  for (unsigned i = 0; i < radius; i++)
    coeff[i] = (0.39894 / sigma) * std::exp(-0.5 * (i / sigma) * (i / sigma));
  double total = 0;
  for (double c : coeff)
    total += c;
  total = 2 * total - coeff[0];
  char buf[64];
  const auto num = [&](double v) {
    std::snprintf(buf, sizeof buf, "%.17g", v);
    return std::string(buf);
  };
  std::string taps;
  for (unsigned i = 1; i < radius; i++)
    taps += "sum+=" + num(coeff[i]) +
            "*(texture2D(tDiffuse,vUv+stepUV*" + std::to_string(i) +
            ".).rgb+texture2D(tDiffuse,vUv-stepUV*" + std::to_string(i) +
            ".).rgb);\n";
  const std::string fragment =
      "\nuniform sampler2D tDiffuse;\nuniform vec2 stepUV;\nvarying vec2 "
      "vUv;\nvoid main(){\nvec3 sum=texture2D(tDiffuse,vUv).rgb*" +
      num(coeff[0]) + ";\n" + taps + "gl_FragColor=vec4(sum/" + num(total) +
      ",1.);\n}";
  return compileQuad(key, outputVertex, fragment.c_str());
}

// Eleven private targets per instance: one bright pass, five horizontal and
// five vertical blurs, each level at half the previous one's size.
struct BloomTarget {
  unsigned color, frame;
};
struct BloomState {
  BloomTarget bright;
  BloomTarget horizontal[5], vertical[5];
  unsigned baseWidth = 0, baseHeight = 0;
  unsigned levelWidth[5], levelHeight[5]; // this level's own size, halved each step
};
inline std::unordered_map<unsigned, BloomState> bloomInstances;
inline unsigned nextBloomColor = owned + 0x01400000, nextBloomFrame = owned + 0x01500000,
                nextBloomId = owned + 0x01600000;

inline BloomTarget makeBloomTarget(unsigned w, unsigned h) {
  BloomTarget t{++nextBloomColor, ++nextBloomFrame};
  if (!attachment(t.color, int(w), int(h), 1 /* rgba16float */, false, 0) ||
      !makeTarget(t.frame, t.color, 0, int(w), int(h), false, false))
    throw std::runtime_error("3cpp bloom target allocation failed");
  return t;
}
inline void sizeBloomTarget(BloomTarget &t, unsigned w, unsigned h) {
  dropTarget(t.frame);
  release(t.color, true);
  t = makeBloomTarget(w, h);
}
API unsigned createBloom(unsigned width, unsigned height) {
  const unsigned id = ++nextBloomId;
  BloomState state;
  unsigned w = width, h = height;
  for (unsigned i = 0; i < 5; i++) {
    w = std::max(1u, (w + 1) / 2);
    h = std::max(1u, (h + 1) / 2);
    state.levelWidth[i] = w;
    state.levelHeight[i] = h;
    if (!i)
      state.bright = makeBloomTarget(w, h);
    state.horizontal[i] = makeBloomTarget(w, h);
    state.vertical[i] = makeBloomTarget(w, h);
  }
  state.baseWidth = width;
  state.baseHeight = height;
  bloomInstances.emplace(id, std::move(state));
  return id;
}
API void resizeBloom(unsigned id, unsigned width, unsigned height) {
  auto &state = bloomInstances.at(id);
  if (state.baseWidth == width && state.baseHeight == height)
    return;
  state.baseWidth = width;
  state.baseHeight = height;
  unsigned w = width, h = height;
  for (unsigned i = 0; i < 5; i++) {
    w = std::max(1u, (w + 1) / 2);
    h = std::max(1u, (h + 1) / 2);
    state.levelWidth[i] = w;
    state.levelHeight[i] = h;
    if (!i)
      sizeBloomTarget(state.bright, w, h);
    sizeBloomTarget(state.horizontal[i], w, h);
    sizeBloomTarget(state.vertical[i], w, h);
  }
}
API void dropBloom(unsigned id) {
  auto it = bloomInstances.find(id);
  if (it == bloomInstances.end())
    return;
  for (auto *t : {&it->second.bright})
    sizeBloomTarget(*t, 1, 1), dropTarget(t->frame), release(t->color, true);
  for (auto &t : it->second.horizontal)
    dropTarget(t.frame), release(t.color, true);
  for (auto &t : it->second.vertical)
    dropTarget(t.frame), release(t.color, true);
  bloomInstances.erase(it);
}
// strength, radius and threshold match UnrealBloomPass's constructor
// arguments; tint is left at white, the overwhelmingly common case, so a
// scene that colours a level keeps running that pass as JS instead.
// Draws nowhere: UnrealBloomPass never swaps, so it always ends by adding
// onto the read buffer in place, or (renderToScreen) onto the canvas.
inline void runBloom(unsigned id, unsigned readFrame, unsigned readTexture,
                     bool toScreen, float strength, float radius,
                     float threshold) {
  auto &state = bloomInstances.at(id);
  auto &high = highPassProgram();
  drawQuad(high, state.bright.frame, state.levelWidth[0], state.levelHeight[0],
          false, nullptr, {{"tDiffuse", readTexture}},
          {{"cutoff", {threshold, 0, 0, 0}, 1}});
  static constexpr unsigned radii[5] = {6, 10, 14, 18, 22};
  unsigned src = state.bright.color;
  for (unsigned i = 0; i < 5; i++) {
    auto &blur = blurProgram(radii[i]);
    auto &x = state.horizontal[i];
    auto &y = state.vertical[i];
    const unsigned w = state.levelWidth[i], h = state.levelHeight[i];
    drawQuad(blur, x.frame, w, h, false, nullptr, {{"tDiffuse", src}},
            {{"stepUV", {1.0f / w, 0, 0, 0}, 2}});
    drawQuad(blur, y.frame, w, h, false, nullptr, {{"tDiffuse", x.color}},
            {{"stepUV", {0, 1.0f / h, 0, 0}, 2}});
    src = y.color;
  }
  auto &combine = combineProgram();
  const unsigned composed = state.horizontal[0].frame,
                composedTexture = state.horizontal[0].color,
                w0 = state.levelWidth[0], h0 = state.levelHeight[0];
  bindTarget(composed, 0);
  const int box[4] = {0, 0, int(w0), int(h0)};
  area(box, false);
  clearFrame(true, false, false, 0, 0, 0, 0);
  for (unsigned i = 0; i < 5; i++) {
    const float weight = 1 - i * 0.2f,
                scale = strength * (weight + (1.2f - 2 * weight) * radius) / 3;
    drawQuad(combine, composed, w0, h0, false, nullptr,
            {{"tDiffuse", state.vertical[i].color}},
            {{"factor", {scale, scale, scale, 0}, 3}}, Additive);
  }
  const unsigned target = toScreen ? 0 : readFrame;
  if (toScreen) {
    const float clear[4] = {0, 0, 0, 0};
    drawQuad(combine, target, state.baseWidth, state.baseHeight, true, clear,
            {{"tDiffuse", readTexture}}, {{"factor", {1, 1, 1, 0}, 3}});
  }
  drawQuad(combine, target, state.baseWidth, state.baseHeight, false, nullptr,
          {{"tDiffuse", composedTexture}}, {{"factor", {1, 1, 1, 0}, 3}},
          Additive);
}

// One built-in post pass as JS packs it. Kinds not yet ported (Custom and,
// for now, Render) make composePasses stop and hand that pass back to JS.
enum PassKind : unsigned { Custom, Render, Output, Bloom };
struct PassRecord {
  unsigned kind, enabled, renderToScreen, needsSwap, clear, handle;
  float floats[4]; // Output: exposure, filmic, srgb. Bloom: strength, radius, threshold.
};
static_assert(sizeof(PassRecord) % 4 == 0);

// A render target is two ids: the framebuffer bindTarget draws into, and the
// colour texture a later pass samples once this one becomes the read side.
// Runs every built-in from `start` on, stopping at the first disabled chain
// end, a Custom or Render pass, or the last record. Returns the index JS
// must resume from (== count when the whole chain finished in this call),
// and leaves the write/read ids in their final, possibly swapped, roles.
API unsigned composePasses(const PassRecord *records, unsigned count,
                           unsigned start, unsigned width, unsigned height,
                           unsigned *writeFrame, unsigned *writeTexture,
                           unsigned *readFrame, unsigned *readTexture) {
  unsigned wf = *writeFrame, wt = *writeTexture, rf = *readFrame,
           rt = *readTexture, i = start;
  for (; i < count; i++) {
    const PassRecord &pass = records[i];
    if (!pass.enabled)
      continue;
    if (pass.kind == Custom || pass.kind == Render)
      break;
    switch (pass.kind) {
    case Output: {
      const unsigned target = pass.renderToScreen ? 0 : wf;
      auto &program = outputProgram();
      drawQuad(program, target, width, height, pass.clear, pass.floats,
              {{"tDiffuse", rt}},
              {{"exposure", {pass.floats[0], 0, 0, 0}, 1},
               {"filmic", {pass.floats[1], 0, 0, 0}, 1},
               {"srgb", {pass.floats[2], 0, 0, 0}, 1}});
      break;
    }
    case Bloom:
      // Never swaps: it always adds onto the read side, or the screen.
      runBloom(pass.handle, rf, rt, bool(pass.renderToScreen), pass.floats[0],
              pass.floats[1], pass.floats[2]);
      break;
    default:
      break;
    }
    if (pass.needsSwap) {
      std::swap(wf, rf);
      std::swap(wt, rt);
    }
  }
  *writeFrame = wf;
  *writeTexture = wt;
  *readFrame = rf;
  *readTexture = rt;
  return i;
}

} // namespace cpp3::passes

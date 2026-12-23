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
                     const std::vector<Value> &values) {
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
  call->flags = NoDepth | NoWrite;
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

// One built-in post pass as JS packs it. Kinds not yet ported (Custom and,
// for now, Render) make composePasses stop and hand that pass back to JS.
enum PassKind : unsigned { Custom, Render, Output };
struct PassRecord {
  unsigned kind, enabled, renderToScreen, needsSwap, clear;
  float floats[4]; // Output: exposure, filmic, srgb, unused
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
    const unsigned target = pass.renderToScreen ? 0 : wf;
    switch (pass.kind) {
    case Output: {
      auto &program = outputProgram();
      drawQuad(program, target, width, height, pass.clear, pass.floats,
              {{"tDiffuse", rt}},
              {{"exposure", {pass.floats[0], 0, 0, 0}, 1},
               {"filmic", {pass.floats[1], 0, 0, 0}, 1},
               {"srgb", {pass.floats[2], 0, 0, 0}, 1}});
      break;
    }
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

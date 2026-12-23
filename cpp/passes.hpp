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

// One full-screen triangle, uploaded once and reused by every quad pass. A
// GL/WebGPU mesh is per context, but this header has no context id of its
// own to key on, so every call site here is handed the context id its
// backend.hpp calls already acted under (see composePasses), and caches by
// that instead of a single flag: web.cpp's context (and its programs,
// meshes) is a different one for each renderer a page creates, so a flag
// true from the first renderer would wrongly skip setup for the second.
inline constexpr unsigned quadMesh = owned + 0x01000000;
inline std::unordered_map<unsigned, bool> quadReady;
inline void ensureQuad(unsigned context) {
  if (quadReady[context])
    return;
  quadReady[context] = true;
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
  // upload() counts a mesh's drawable range by its indices, not its
  // vertices, so an unindexed triangle still needs them spelled out.
  const unsigned ix[3] = {0, 1, 2};
  upload(quadMesh, v, 3, ix, 3);
}

// A compiled full-screen program and where its named values go, parsed once
// from programInputs the same way webgl.js's compile() does.
struct Program {
  unsigned id = 0;
  std::vector<std::string> samplers;
  std::unordered_map<std::string, std::pair<unsigned, unsigned>> params;
  unsigned length = 0; // floats following the Call in memory
};

// Keyed by context first (see ensureQuad's comment), then by the program's
// own name, since the same renderer draws the same named program's full
// chain (Output, Bloom's five blur levels, etc.) every call.
inline std::unordered_map<unsigned, std::unordered_map<std::string, Program>>
    programCache;
inline unsigned nextProgramId = owned + 0x01100000;

inline Program &compileQuad(unsigned context, const std::string &key,
                            const char *vertex, const char *fragment) {
  auto &cache = programCache[context];
  auto found = cache.find(key);
  if (found != cache.end())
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
  return cache.emplace(key, std::move(program)).first->second;
}

// A full-screen draw with the program's named samplers and float values set.
// Values missing from the program (an unused uniform) are silently skipped,
// as three.js's own uniform application does.
struct Value {
  const char *name;
  std::array<float, 4> v;
  unsigned size;
};
inline void drawQuad(unsigned context, Program &program, unsigned target,
                     unsigned width, unsigned height, bool clear,
                     const float color[4],
                     const std::vector<std::pair<const char *, unsigned>> &textures,
                     const std::vector<Value> &values, unsigned extraFlags = 0) {
  ensureQuad(context);
  bindTarget(target, 0);
  const int box[8] = {0, 0, int(width), int(height), 0, 0, int(width), int(height)};
  area(box, false);
  if (clear)
    clearFrame(true, false, false, color[0], color[1], color[2], color[3]);
  std::vector<unsigned char> buffer(sizeof(Call) + size_t(program.length) * sizeof(float), 0);
  Call *call = reinterpret_cast<Call *>(buffer.data());
  call->program = program.id;
  call->mesh = quadMesh;
  // item stays -1 (no scene item), which reads frameAt(depth)'s last
  // instanced copy for its mirrored-winding flag; Double avoids any face
  // culling from whatever that leftover flag says.
  call->flags = NoDepth | NoWrite | Double | extraFlags;
  call->mode = Triangles;
  call->first = 0;
  call->size = 3;
  call->item = -1;
  // Zero-initialized copies reads as "0 instances" to draw() (it takes the
  // instanced path whenever copies != 1), which draws nothing at all.
  call->copies = 1;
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
// last. mode picks a THREE.*ToneMapping constant at runtime (0 None, 1
// Linear, 2 Reinhard, 3 Cineon, 4 ACESFilmic, 5 AgX, 6 Neutral, 7 Custom
// passthrough); every function below is three/addons' OutputShader's
// tonemapping_pars_fragment chunk, unchanged down to its constants, just
// chosen with `if` instead of `#ifdef` since this program has no per-mode
// variant to recompile into.
// #version 300 es, with position/uv at the same layout locations webgl.js's
// mesh upload puts them (see ensureQuad), and precision/in/out/texture()
// throughout: the same dialect compileProgram's own internal shaders use
// (see cpp/web.cpp's probeVertex/probeFragment), since this goes straight
// to compileProgram and skips materials.js's rewrite from three's dialect.
inline const char *const outputVertex = R"(#version 300 es
layout(location=0) in vec3 position;
layout(location=3) in vec2 uv;
out vec2 vUv;
void main(){vUv=uv;gl_Position=vec4(position,1.);})";
inline const char *const outputFragment = R"(#version 300 es
precision highp float;
uniform sampler2D tDiffuse;
uniform float exposure;
uniform float mode;
uniform float srgb;
in vec2 vUv;
out vec4 resultColor;
vec3 linearToneMapping(vec3 c){return clamp(exposure*c,0.,1.);}
vec3 reinhardToneMapping(vec3 c){c*=exposure;return clamp(c/(vec3(1.)+c),0.,1.);}
vec3 cineonToneMapping(vec3 c){
c*=exposure;
c=max(vec3(0.),c-.004);
return pow((c*(6.2*c+.5))/(c*(6.2*c+1.7)+.06),vec3(2.2));
}
vec3 RRTAndODTFit(vec3 v){
vec3 a=v*(v+.0245786)-.000090537;
vec3 b=v*(.983729*v+.432951)+.238081;
return a/b;
}
vec3 acesFilmicToneMapping(vec3 c){
mat3 inputMatrix=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777);
mat3 outputMatrix=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
c*=exposure/.6;
c=inputMatrix*c;
c=RRTAndODTFit(c);
c=outputMatrix*c;
return clamp(c,0.,1.);
}
const mat3 LINEAR_REC2020_TO_LINEAR_SRGB=mat3(1.6605,-.1246,-.0182,-.5876,1.1329,-.1006,-.0728,-.0083,1.1187);
const mat3 LINEAR_SRGB_TO_LINEAR_REC2020=mat3(.6274,.0691,.0164,.3293,.9195,.0880,.0433,.0113,.8956);
vec3 agxDefaultContrastApprox(vec3 x){
vec3 x2=x*x;
vec3 x4=x2*x2;
return 15.5*x4*x2-40.14*x4*x+31.96*x4-6.868*x2*x+.4298*x2+.1191*x-.00232;
}
vec3 agxToneMapping(vec3 c){
mat3 AgXInsetMatrix=mat3(.856627153315983,.137318972929847,.11189821299995,.0951212405381588,.761241990602591,.0767994186031903,.0482516061458583,.101439036467562,.811302368396859);
mat3 AgXOutsetMatrix=mat3(1.1271005818144368,-.1413297634984383,-.14132976349843826,-.11060664309660323,1.157823702216272,-.11060664309660294,-.016493938717834573,-.016493938717834257,1.2519364065950405);
float AgxMinEv=-12.47393;
float AgxMaxEv=4.026069;
c*=exposure;
c=LINEAR_SRGB_TO_LINEAR_REC2020*c;
c=AgXInsetMatrix*c;
c=max(c,1e-10);
c=log2(c);
c=(c-AgxMinEv)/(AgxMaxEv-AgxMinEv);
c=clamp(c,0.,1.);
c=agxDefaultContrastApprox(c);
c=AgXOutsetMatrix*c;
c=pow(max(vec3(0.),c),vec3(2.2));
c=LINEAR_REC2020_TO_LINEAR_SRGB*c;
return clamp(c,0.,1.);
}
vec3 neutralToneMapping(vec3 c){
float StartCompression=.8-.04;
float Desaturation=.15;
c*=exposure;
float x=min(c.r,min(c.g,c.b));
float offset=x<.08?x-6.25*x*x:.04;
c-=offset;
float peak=max(c.r,max(c.g,c.b));
if(peak<StartCompression)return c;
float d=1.-StartCompression;
float newPeak=1.-d*d/(peak+d-StartCompression);
c*=newPeak/peak;
float g=1.-1./(Desaturation*(peak-newPeak)+1.);
return mix(c,vec3(newPeak),g);
}
void main(){
vec4 pixel=texture(tDiffuse,vUv);
vec3 c=pixel.rgb;
if(mode<.5){}
else if(mode<1.5)c=linearToneMapping(c);
else if(mode<2.5)c=reinhardToneMapping(c);
else if(mode<3.5)c=cineonToneMapping(c);
else if(mode<4.5)c=acesFilmicToneMapping(c);
else if(mode<5.5)c=agxToneMapping(c);
else if(mode<6.5)c=neutralToneMapping(c);
if(srgb>.5)c=mix(1.055*pow(max(vec3(0.),c),vec3(.41666))-.055,12.92*c,lessThanEqual(c,vec3(.0031308)));
resultColor=vec4(c,pixel.a);
})";

inline Program &outputProgram(unsigned context) {
  return compileQuad(context, "output", outputVertex, outputFragment);
}

// UnrealBloomPass: a bright-pass filter, five separable gaussian blurs at
// halving resolutions, and an additive combine. Matches
// src/effects.js's UnrealBloomPass exactly, including its soft-knee
// threshold and its per-level weight curve.
inline const char *const highPassFragment = R"(#version 300 es
precision highp float;
uniform sampler2D tDiffuse;
uniform float cutoff;
in vec2 vUv;
out vec4 resultColor;
void main(){
vec4 texel = texture( tDiffuse, vUv );
vec3 color=clamp(texel.rgb,0.,65504.);
float luma=dot(color,vec3(.2126,.7152,.0722));
float knee=max(.001,.25*cutoff);
float soft=clamp(luma-cutoff+knee,0.,2.*knee);
float excess=max(luma-cutoff,soft*soft/(4.*knee));
float glow=excess/(1.+excess);
resultColor=vec4(color*(glow/max(luma,.00001)),1.);
})";
inline const char *const combineFragment = R"(#version 300 es
precision highp float;
uniform sampler2D tDiffuse;
uniform vec3 factor;
in vec2 vUv;
out vec4 resultColor;
void main(){resultColor=vec4(texture(tDiffuse,vUv).rgb*factor,1.);})";

inline Program &highPassProgram(unsigned context) {
  return compileQuad(context, "bloomHighPass", outputVertex, highPassFragment);
}
inline Program &combineProgram(unsigned context) {
  return compileQuad(context, "bloomCombine", outputVertex, combineFragment);
}

// FXAA: src/shaders/FXAAShader.frag's own algorithm, unchanged down to its
// constants and helper functions, just in the engine's #version 300 es
// dialect (in/out/texture()) instead of materials.js's rewrite of three's.
inline const char *const fxaaFragment = R"(#version 300 es
precision highp float;
uniform sampler2D tDiffuse;
uniform vec2 resolution;
in vec2 vUv;
out vec4 resultColor;
#define EDGE_STEP_COUNT 6
#define EDGE_GUESS 8.0
#define EDGE_STEPS 1.0, 1.5, 2.0, 2.0, 2.0, 4.0
const float edgeSteps[EDGE_STEP_COUNT]=float[EDGE_STEP_COUNT](EDGE_STEPS);
float _ContrastThreshold=.0312;
float _RelativeThreshold=.063;
float _SubpixelBlending=1.;
vec4 Sample(sampler2D tex2D,vec2 uv){return texture(tex2D,uv);}
float SampleLuminance(sampler2D tex2D,vec2 uv){return dot(Sample(tex2D,uv).rgb,vec3(.3,.59,.11));}
float SampleLuminance(sampler2D tex2D,vec2 texSize,vec2 uv,float uOffset,float vOffset){
uv+=texSize*vec2(uOffset,vOffset);
return SampleLuminance(tex2D,uv);
}
struct LuminanceData{
float m,n,e,s,w;
float ne,nw,se,sw;
float highest,lowest,contrast;
};
LuminanceData SampleLuminanceNeighborhood(sampler2D tex2D,vec2 texSize,vec2 uv){
LuminanceData l;
l.m=SampleLuminance(tex2D,uv);
l.n=SampleLuminance(tex2D,texSize,uv,0.,1.);
l.e=SampleLuminance(tex2D,texSize,uv,1.,0.);
l.s=SampleLuminance(tex2D,texSize,uv,0.,-1.);
l.w=SampleLuminance(tex2D,texSize,uv,-1.,0.);
l.ne=SampleLuminance(tex2D,texSize,uv,1.,1.);
l.nw=SampleLuminance(tex2D,texSize,uv,-1.,1.);
l.se=SampleLuminance(tex2D,texSize,uv,1.,-1.);
l.sw=SampleLuminance(tex2D,texSize,uv,-1.,-1.);
l.highest=max(max(max(max(l.n,l.e),l.s),l.w),l.m);
l.lowest=min(min(min(min(l.n,l.e),l.s),l.w),l.m);
l.contrast=l.highest-l.lowest;
return l;
}
bool ShouldSkipPixel(LuminanceData l){
float threshold=max(_ContrastThreshold,_RelativeThreshold*l.highest);
return l.contrast<threshold;
}
float DeterminePixelBlendFactor(LuminanceData l){
float f=2.*(l.n+l.e+l.s+l.w);
f+=l.ne+l.nw+l.se+l.sw;
f*=1./12.;
f=abs(f-l.m);
f=clamp(f/l.contrast,0.,1.);
float blendFactor=smoothstep(0.,1.,f);
return blendFactor*blendFactor*_SubpixelBlending;
}
struct EdgeData{
bool isHorizontal;
float pixelStep;
float oppositeLuminance,gradient;
};
EdgeData DetermineEdge(vec2 texSize,LuminanceData l){
EdgeData e;
float horizontal=abs(l.n+l.s-2.*l.m)*2.+abs(l.ne+l.se-2.*l.e)+abs(l.nw+l.sw-2.*l.w);
float vertical=abs(l.e+l.w-2.*l.m)*2.+abs(l.ne+l.nw-2.*l.n)+abs(l.se+l.sw-2.*l.s);
e.isHorizontal=horizontal>=vertical;
float pLuminance=e.isHorizontal?l.n:l.e;
float nLuminance=e.isHorizontal?l.s:l.w;
float pGradient=abs(pLuminance-l.m);
float nGradient=abs(nLuminance-l.m);
e.pixelStep=e.isHorizontal?texSize.y:texSize.x;
if(pGradient<nGradient){
e.pixelStep=-e.pixelStep;
e.oppositeLuminance=nLuminance;
e.gradient=nGradient;
}else{
e.oppositeLuminance=pLuminance;
e.gradient=pGradient;
}
return e;
}
float DetermineEdgeBlendFactor(sampler2D tex2D,vec2 texSize,LuminanceData l,EdgeData e,vec2 uv){
vec2 uvEdge=uv;
vec2 edgeStep;
if(e.isHorizontal){
uvEdge.y+=e.pixelStep*.5;
edgeStep=vec2(texSize.x,0.);
}else{
uvEdge.x+=e.pixelStep*.5;
edgeStep=vec2(0.,texSize.y);
}
float edgeLuminance=(l.m+e.oppositeLuminance)*.5;
float gradientThreshold=e.gradient*.25;
vec2 puv=uvEdge+edgeStep*edgeSteps[0];
float pLuminanceDelta=SampleLuminance(tex2D,puv)-edgeLuminance;
bool pAtEnd=abs(pLuminanceDelta)>=gradientThreshold;
for(int i=1;i<EDGE_STEP_COUNT&&!pAtEnd;i++){
puv+=edgeStep*edgeSteps[i];
pLuminanceDelta=SampleLuminance(tex2D,puv)-edgeLuminance;
pAtEnd=abs(pLuminanceDelta)>=gradientThreshold;
}
if(!pAtEnd)puv+=edgeStep*EDGE_GUESS;
vec2 nuv=uvEdge-edgeStep*edgeSteps[0];
float nLuminanceDelta=SampleLuminance(tex2D,nuv)-edgeLuminance;
bool nAtEnd=abs(nLuminanceDelta)>=gradientThreshold;
for(int i=1;i<EDGE_STEP_COUNT&&!nAtEnd;i++){
nuv-=edgeStep*edgeSteps[i];
nLuminanceDelta=SampleLuminance(tex2D,nuv)-edgeLuminance;
nAtEnd=abs(nLuminanceDelta)>=gradientThreshold;
}
if(!nAtEnd)nuv-=edgeStep*EDGE_GUESS;
float pDistance,nDistance;
if(e.isHorizontal){
pDistance=puv.x-uv.x;
nDistance=uv.x-nuv.x;
}else{
pDistance=puv.y-uv.y;
nDistance=uv.y-nuv.y;
}
float shortestDistance;
bool deltaSign;
if(pDistance<=nDistance){
shortestDistance=pDistance;
deltaSign=pLuminanceDelta>=0.;
}else{
shortestDistance=nDistance;
deltaSign=nLuminanceDelta>=0.;
}
if(deltaSign==(l.m-edgeLuminance>=0.))return 0.;
return .5-shortestDistance/(pDistance+nDistance);
}
vec4 ApplyFXAA(sampler2D tex2D,vec2 texSize,vec2 uv){
LuminanceData luminance=SampleLuminanceNeighborhood(tex2D,texSize,uv);
if(ShouldSkipPixel(luminance))return Sample(tex2D,uv);
float pixelBlend=DeterminePixelBlendFactor(luminance);
EdgeData edge=DetermineEdge(texSize,luminance);
float edgeBlend=DetermineEdgeBlendFactor(tex2D,texSize,luminance,edge,uv);
float finalBlend=max(pixelBlend,edgeBlend);
if(edge.isHorizontal)uv.y+=edge.pixelStep*finalBlend;
else uv.x+=edge.pixelStep*finalBlend;
return Sample(tex2D,uv);
}
void main(){resultColor=ApplyFXAA(tDiffuse,resolution.xy,vUv);})";
inline Program &fxaaProgram(unsigned context) {
  return compileQuad(context, "fxaa", outputVertex, fxaaFragment);
}
// Same separable 1D gaussian src/effects.js's gaussian(radius) builds, with
// every coefficient computed the same way so the taps round to the same
// float once the shader compiles, whatever text format prints them with.
inline Program &blurProgram(unsigned context, unsigned radius) {
  const std::string key = "bloomBlur" + std::to_string(radius);
  auto &cache = programCache[context];
  auto found = cache.find(key);
  if (found != cache.end())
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
            "*(texture(tDiffuse,vUv+stepUV*" + std::to_string(i) +
            ".).rgb+texture(tDiffuse,vUv-stepUV*" + std::to_string(i) +
            ".).rgb);\n";
  const std::string fragment =
      "#version 300 es\nprecision highp float;\nuniform sampler2D "
      "tDiffuse;\nuniform vec2 stepUV;\nin vec2 vUv;\nout vec4 "
      "resultColor;\nvoid main(){\nvec3 sum=texture(tDiffuse,vUv).rgb*" +
      num(coeff[0]) + ";\n" + taps + "resultColor=vec4(sum/" + num(total) +
      ",1.);\n}";
  return compileQuad(context, key, outputVertex, fragment.c_str());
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
inline void runBloom(unsigned context, unsigned id, unsigned readFrame,
                     unsigned readTexture, bool toScreen, float strength,
                     float radius, float threshold) {
  auto &state = bloomInstances.at(id);
  auto &high = highPassProgram(context);
  drawQuad(context, high, state.bright.frame, state.levelWidth[0],
          state.levelHeight[0], false, nullptr, {{"tDiffuse", readTexture}},
          {{"cutoff", {threshold, 0, 0, 0}, 1}});
  static constexpr unsigned radii[5] = {6, 10, 14, 18, 22};
  unsigned src = state.bright.color;
  for (unsigned i = 0; i < 5; i++) {
    auto &blur = blurProgram(context, radii[i]);
    auto &x = state.horizontal[i];
    auto &y = state.vertical[i];
    const unsigned w = state.levelWidth[i], h = state.levelHeight[i];
    drawQuad(context, blur, x.frame, w, h, false, nullptr, {{"tDiffuse", src}},
            {{"stepUV", {1.0f / w, 0, 0, 0}, 2}});
    drawQuad(context, blur, y.frame, w, h, false, nullptr,
            {{"tDiffuse", x.color}}, {{"stepUV", {0, 1.0f / h, 0, 0}, 2}});
    src = y.color;
  }
  auto &combine = combineProgram(context);
  const unsigned composed = state.horizontal[0].frame,
                composedTexture = state.horizontal[0].color,
                w0 = state.levelWidth[0], h0 = state.levelHeight[0];
  bindTarget(composed, 0);
  const int box[8] = {0, 0, int(w0), int(h0), 0, 0, int(w0), int(h0)};
  area(box, false);
  clearFrame(true, false, false, 0, 0, 0, 0);
  for (unsigned i = 0; i < 5; i++) {
    const float weight = 1 - i * 0.2f,
                scale = strength * (weight + (1.2f - 2 * weight) * radius) / 3;
    drawQuad(context, combine, composed, w0, h0, false, nullptr,
            {{"tDiffuse", state.vertical[i].color}},
            {{"factor", {scale, scale, scale, 0}, 3}}, Additive);
  }
  const unsigned target = toScreen ? 0 : readFrame;
  if (toScreen) {
    const float clear[4] = {0, 0, 0, 0};
    drawQuad(context, combine, target, state.baseWidth, state.baseHeight, true,
            clear, {{"tDiffuse", readTexture}}, {{"factor", {1, 1, 1, 0}, 3}});
  }
  drawQuad(context, combine, target, state.baseWidth, state.baseHeight, false,
          nullptr, {{"tDiffuse", composedTexture}},
          {{"factor", {1, 1, 1, 0}, 3}}, Additive);
}

// One built-in post pass as JS packs it. Kinds not yet ported (Custom and,
// for now, Render) make composePasses stop and hand that pass back to JS.
enum PassKind : unsigned { Custom, Render, Output, Bloom, FXAA };
struct PassRecord {
  unsigned kind, enabled, renderToScreen, needsSwap, clear, handle;
  float floats[4]; // Output: exposure, mode, srgb. Bloom: strength, radius,
                   // threshold. FXAA: resolution.x, resolution.y (whatever
                   // the pass's own uniform currently holds, not necessarily
                   // 1/width,1/height).
};
static_assert(sizeof(PassRecord) % 4 == 0);

// A render target is two ids: the framebuffer bindTarget draws into, and the
// colour texture a later pass samples once this one becomes the read side.
// Runs every built-in from `start` on, stopping at the first disabled chain
// end, a Custom or Render pass, or the last record. Returns the index JS
// must resume from (== count when the whole chain finished in this call),
// and leaves the write/read ids in their final, possibly swapped, roles.
// context is whichever renderer's backend.hpp calls this already runs
// under (its JS-side numeric id); every GL/WebGPU object this file caches
// is this file's own, so it is the only thing identifying that renderer to
// this header, which otherwise has no notion of "current context" at all.
API unsigned composePasses(unsigned context, const PassRecord *records,
                           unsigned count, unsigned start, unsigned width,
                           unsigned height, unsigned *writeFrame,
                           unsigned *writeTexture, unsigned *readFrame,
                           unsigned *readTexture) {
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
      auto &program = outputProgram(context);
      const float black[4] = {0, 0, 0, 0};
      drawQuad(context, program, target, width, height, pass.clear, black,
              {{"tDiffuse", rt}},
              {{"exposure", {pass.floats[0], 0, 0, 0}, 1},
               {"mode", {pass.floats[1], 0, 0, 0}, 1},
               {"srgb", {pass.floats[2], 0, 0, 0}, 1}});
      break;
    }
    case Bloom:
      // Never swaps: it always adds onto the read side, or the screen.
      runBloom(context, pass.handle, rf, rt, bool(pass.renderToScreen),
              pass.floats[0], pass.floats[1], pass.floats[2]);
      break;
    case FXAA: {
      const unsigned target = pass.renderToScreen ? 0 : wf;
      auto &program = fxaaProgram(context);
      const float black[4] = {0, 0, 0, 0};
      drawQuad(context, program, target, width, height, pass.clear, black,
              {{"tDiffuse", rt}},
              {{"resolution", {pass.floats[0], pass.floats[1], 0, 0}, 2}});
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
  // WebGPU's draws only build a command buffer; nothing submits it without
  // this (web.cpp's and metal.hpp's own finish() are cheap/no-op, since GL
  // and Metal don't need it the same way). The normal render path's end()
  // calls this itself after its own draws, for the same reason.
  finish();
  return i;
}

} // namespace cpp3::passes

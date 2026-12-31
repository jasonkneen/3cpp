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
#include "smaa_textures.hpp"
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
  std::unordered_map<std::string, unsigned> samplers;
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
    if (sp1 == line.npos)
      throw std::runtime_error("Expected program input name and binding");
    const size_t sp2 = line.find(' ', sp1 + 1);
    if (sp2 == line.npos) {
      const auto unit = std::stoul(std::string(line.substr(sp1 + 1)));
      if (unit >= units)
        throw std::runtime_error("Pass sampler exceeds draw capacity");
      program.samplers.emplace(line.substr(0, sp1), unit);
      continue;
    }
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
                     const std::vector<Value> &values, unsigned extraFlags = 0,
                     unsigned mask = 0) {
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
  if (mask) {
    // 1 selects the clear region, 2 selects the drawn mask. Intermediate
    // blur/edge buffers have no stencil attachment and never set this.
    call->flags |= StencilTest;
    call->raster.stencil = 2; // Equal, Keep on all outcomes
    call->raster.masks = 0xff;
    call->raster.reference = mask - 1;
  }
  call->mode = Triangles;
  call->first = 0;
  call->size = 3;
  call->item = -1;
  // Zero-initialized copies reads as "0 instances" to draw() (it takes the
  // instanced path whenever copies != 1), which draws nothing at all.
  call->copies = 1;
  for (auto &t : call->textures)
    t = nothing;
  for (auto &[name, id] : textures) {
    const auto found = program.samplers.find(name);
    if (found != program.samplers.end())
      call->textures[found->second] = id;
  }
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
// halving resolutions, and an additive combine. The bright-pass matches
// real three's own LuminosityHighPassShader exactly now: a smoothstep
// between cutoff and cutoff+0.01 (three's UnrealBloomPass constructor
// always hardcodes smoothWidth to 0.01, never exposing it), mixing from
// black up to the ORIGINAL, unscaled texel - not a soft-knee/tonemap
// compression. A previous version of this shader (and of src/passes.js's
// matching JS copy) used a Reinhard-style "glow/(1+glow)" knee instead,
// which crushed a very bright HDR source down to near-unity before it
// ever reached the blur - roughly 500x too dim at 1500 luminance, which
// is why bloom spread barely reached pixels any distance from the
// source. Matching three's own math exactly fixes that at the root,
// upstream of the *3 composite-scale fix elsewhere in this file.
inline const char *const highPassFragment = R"(#version 300 es
precision highp float;
uniform sampler2D tDiffuse;
uniform float cutoff;
in vec2 vUv;
out vec4 resultColor;
void main(){
vec4 texel=clamp(texture(tDiffuse,vUv),0.,65504.);
float luma=dot(texel.rgb,vec3(.2126,.7152,.0722));
float alpha=smoothstep(cutoff,cutoff+0.01,luma);
resultColor=vec4(mix(vec3(0.),texel.rgb,alpha),1.);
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
// Same separable 1D gaussian src/passes.js's gaussian(radius) builds, with
// every coefficient computed the same way so the taps round to the same
// float once the shader compiles, whatever text format prints them with.
// Matches real three's own _getSeparableBlurMaterial: these coefficients
// are already a normalized Gaussian PDF by construction (0.39894 is
// 1/sqrt(2*pi)), so three sums the weighted taps directly with no further
// division. This used to divide by the taps' own truncated sum to force
// it to exactly 1 - three doesn't, and matching it exactly (not just
// approximately) is the point of this port.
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
      num(coeff[0]) + ";\n" + taps + "resultColor=vec4(sum,1.);\n}";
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
      !makeTarget(t.frame, t.color, 0, int(w), int(h), false, false, 0))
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
                     float radius, float threshold, unsigned mask) {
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
    // Real three's own composite shader: bloom = 3.0 * bloomStrength *
    // lerpBloomFactor(bloomFactors[i]) * tint * sample, summed over the
    // five mips (UnrealBloomPass.js's "3.0 for backwards compatibility
    // with previous alpha-based intensity"). lerpBloomFactor(f) is
    // mix(f, 1.2-f, radius) = f + radius*(1.2-2f), the second term here.
    // This used to divide by 3 instead of multiplying - nine times too
    // weak, which is why bloom looked visibly fainter than three's own.
    const float weight = 1 - i * 0.2f,
                scale = 3 * strength * (weight + (1.2f - 2 * weight) * radius);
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
          {{"factor", {1, 1, 1, 0}, 3}}, Additive, mask);
}

// SMAA: three stages (edge detection, blending-weight calculation, then
// neighborhood blending), each src/shaders/SMAA*Shader.frag/.vert's own
// algorithm unchanged down to its constants, in the engine's #version 300
// es dialect instead of materials.js's rewrite of three's. Matches
// src/effects.js's SMAAPass stage for stage: same three sub-passes, same
// uniform names, same lack of an explicit clear anywhere (the edges
// fragment's `discard` on a non-edge pixel leaves that pixel's previous
// contents in place on both sides, by construction rather than by design -
// matching it exactly is what pixel parity requires here, bug or not).
inline const char *const smaaEdgesVertex = R"(#version 300 es
layout(location=0) in vec3 position;
layout(location=3) in vec2 uv;
uniform vec2 resolution;
out vec2 vUv;
out vec4 vOffset[3];
void main(){
vUv=uv;
vOffset[0]=vUv.xyxy+resolution.xyxy*vec4(-1.,0.,0.,1.);
vOffset[1]=vUv.xyxy+resolution.xyxy*vec4(1.,0.,0.,-1.);
vOffset[2]=vUv.xyxy+resolution.xyxy*vec4(-2.,0.,0.,2.);
gl_Position=vec4(position,1.);
})";
inline const char *const smaaEdgesFragment = R"(#version 300 es
precision highp float;
#define SMAA_THRESHOLD 0.1
uniform sampler2D tDiffuse;
in vec2 vUv;
in vec4 vOffset[3];
out vec4 resultColor;
vec4 SMAAColorEdgeDetectionPS(vec2 texcoord,vec4 offset[3],sampler2D colorTex){
vec2 threshold=vec2(SMAA_THRESHOLD,SMAA_THRESHOLD);
vec4 delta;
vec3 C=texture(colorTex,texcoord).rgb;
vec3 Cleft=texture(colorTex,offset[0].xy).rgb;
vec3 t=abs(C-Cleft);
delta.x=max(max(t.r,t.g),t.b);
vec3 Ctop=texture(colorTex,offset[0].zw).rgb;
t=abs(C-Ctop);
delta.y=max(max(t.r,t.g),t.b);
vec2 edges=step(threshold,delta.xy);
if(dot(edges,vec2(1.,1.))==0.)discard;
vec3 Cright=texture(colorTex,offset[1].xy).rgb;
t=abs(C-Cright);
delta.z=max(max(t.r,t.g),t.b);
vec3 Cbottom=texture(colorTex,offset[1].zw).rgb;
t=abs(C-Cbottom);
delta.w=max(max(t.r,t.g),t.b);
float maxDelta=max(max(max(delta.x,delta.y),delta.z),delta.w);
vec3 Cleftleft=texture(colorTex,offset[2].xy).rgb;
t=abs(C-Cleftleft);
delta.z=max(max(t.r,t.g),t.b);
vec3 Ctoptop=texture(colorTex,offset[2].zw).rgb;
t=abs(C-Ctoptop);
delta.w=max(max(t.r,t.g),t.b);
maxDelta=max(max(maxDelta,delta.z),delta.w);
edges.xy*=step(.5*maxDelta,delta.xy);
return vec4(edges,0.,0.);
}
void main(){resultColor=SMAAColorEdgeDetectionPS(vUv,vOffset,tDiffuse);}
)";
inline const char *const smaaWeightsVertex = R"(#version 300 es
layout(location=0) in vec3 position;
layout(location=3) in vec2 uv;
uniform vec2 resolution;
#define SMAA_MAX_SEARCH_STEPS 8
out vec2 vUv;
out vec4 vOffset[3];
out vec2 vPixcoord;
void main(){
vUv=uv;
vPixcoord=vUv/resolution;
vOffset[0]=vUv.xyxy+resolution.xyxy*vec4(-.25,.125,1.25,.125);
vOffset[1]=vUv.xyxy+resolution.xyxy*vec4(-.125,.25,-.125,-1.25);
vOffset[2]=vec4(vOffset[0].xz,vOffset[1].yw)+vec4(-2.,2.,-2.,2.)*resolution.xxyy*float(SMAA_MAX_SEARCH_STEPS);
gl_Position=vec4(position,1.);
})";
inline const char *const smaaWeightsFragment = R"(#version 300 es
precision highp float;
#define SMAA_MAX_SEARCH_STEPS 8
#define SMAA_AREATEX_MAX_DISTANCE 16
#define SMAA_AREATEX_PIXEL_SIZE (1.0/vec2(160.0,80.0))
#define SMAASampleLevelZeroOffset(tex,coord,offset) texture(tex,coord+float(offset)*resolution,0.0)
uniform sampler2D tDiffuse;
uniform sampler2D tArea;
uniform sampler2D tSearch;
uniform vec2 resolution;
in vec2 vUv;
in vec4 vOffset[3];
in vec2 vPixcoord;
out vec4 resultColor;
float SMAASearchLength(sampler2D searchTex,vec2 e,float bias,float scale){
e.r=bias+e.r*scale;
return 255.0*texture(searchTex,e,0.0).r;
}
float SMAASearchXLeft(sampler2D edgesTex,sampler2D searchTex,vec2 texcoord,float end){
vec2 e=vec2(0.,1.);
for(int i=0;i<SMAA_MAX_SEARCH_STEPS;i++){
e=texture(edgesTex,texcoord,0.0).rg;
texcoord-=vec2(2.,0.)*resolution;
if(!(texcoord.x>end&&e.g>.8281&&e.r==0.))break;
}
texcoord.x+=.25*resolution.x;
texcoord.x+=resolution.x;
texcoord.x+=2.*resolution.x;
texcoord.x-=resolution.x*SMAASearchLength(searchTex,e,0.0,0.5);
return texcoord.x;
}
float SMAASearchXRight(sampler2D edgesTex,sampler2D searchTex,vec2 texcoord,float end){
vec2 e=vec2(0.,1.);
for(int i=0;i<SMAA_MAX_SEARCH_STEPS;i++){
e=texture(edgesTex,texcoord,0.0).rg;
texcoord+=vec2(2.,0.)*resolution;
if(!(texcoord.x<end&&e.g>.8281&&e.r==0.))break;
}
texcoord.x-=.25*resolution.x;
texcoord.x-=resolution.x;
texcoord.x-=2.*resolution.x;
texcoord.x+=resolution.x*SMAASearchLength(searchTex,e,0.5,0.5);
return texcoord.x;
}
float SMAASearchYUp(sampler2D edgesTex,sampler2D searchTex,vec2 texcoord,float end){
vec2 e=vec2(1.,0.);
for(int i=0;i<SMAA_MAX_SEARCH_STEPS;i++){
e=texture(edgesTex,texcoord,0.0).rg;
texcoord+=vec2(0.,2.)*resolution;
if(!(texcoord.y>end&&e.r>.8281&&e.g==0.))break;
}
texcoord.y-=.25*resolution.y;
texcoord.y-=resolution.y;
texcoord.y-=2.*resolution.y;
texcoord.y+=resolution.y*SMAASearchLength(searchTex,e.gr,0.0,0.5);
return texcoord.y;
}
float SMAASearchYDown(sampler2D edgesTex,sampler2D searchTex,vec2 texcoord,float end){
vec2 e=vec2(1.,0.);
for(int i=0;i<SMAA_MAX_SEARCH_STEPS;i++){
e=texture(edgesTex,texcoord,0.0).rg;
texcoord-=vec2(0.,2.)*resolution;
if(!(texcoord.y<end&&e.r>.8281&&e.g==0.))break;
}
texcoord.y+=.25*resolution.y;
texcoord.y+=resolution.y;
texcoord.y+=2.*resolution.y;
texcoord.y-=resolution.y*SMAASearchLength(searchTex,e.gr,0.5,0.5);
return texcoord.y;
}
vec2 SMAAArea(sampler2D areaTex,vec2 dist,float e1,float e2,float offset){
vec2 texcoord=float(SMAA_AREATEX_MAX_DISTANCE)*round(4.*vec2(e1,e2))+dist;
texcoord=SMAA_AREATEX_PIXEL_SIZE*texcoord+(0.5*SMAA_AREATEX_PIXEL_SIZE);
return texture(areaTex,texcoord,0.0).rg;
}
vec4 SMAABlendingWeightCalculationPS(vec2 texcoord,vec2 pixcoord,vec4 offset[3],sampler2D edgesTex,sampler2D areaTex,sampler2D searchTex,ivec4 subsampleIndices){
vec4 weights=vec4(0.,0.,0.,0.);
vec2 e=texture(edgesTex,texcoord).rg;
if(e.g>0.){
vec2 d;
vec2 coords;
coords.x=SMAASearchXLeft(edgesTex,searchTex,offset[0].xy,offset[2].x);
coords.y=offset[1].y;
d.x=coords.x;
float e1=texture(edgesTex,coords,0.0).r;
coords.x=SMAASearchXRight(edgesTex,searchTex,offset[0].zw,offset[2].y);
d.y=coords.x;
d=d/resolution.x-pixcoord.x;
vec2 sqrt_d=sqrt(abs(d));
coords.y-=1.*resolution.y;
float e2=SMAASampleLevelZeroOffset(edgesTex,coords,ivec2(1,0)).r;
weights.rg=SMAAArea(areaTex,sqrt_d,e1,e2,float(subsampleIndices.y));
}
if(e.r>0.){
vec2 d;
vec2 coords;
coords.y=SMAASearchYUp(edgesTex,searchTex,offset[1].xy,offset[2].z);
coords.x=offset[0].x;
d.x=coords.y;
float e1=texture(edgesTex,coords,0.0).g;
coords.y=SMAASearchYDown(edgesTex,searchTex,offset[1].zw,offset[2].w);
d.y=coords.y;
d=d/resolution.y-pixcoord.y;
vec2 sqrt_d=sqrt(abs(d));
coords.y-=1.*resolution.y;
float e2=SMAASampleLevelZeroOffset(edgesTex,coords,ivec2(0,1)).g;
weights.ba=SMAAArea(areaTex,sqrt_d,e1,e2,float(subsampleIndices.x));
}
return weights;
}
void main(){resultColor=SMAABlendingWeightCalculationPS(vUv,vPixcoord,vOffset,tDiffuse,tArea,tSearch,ivec4(0));}
)";
inline const char *const smaaBlendVertex = R"(#version 300 es
layout(location=0) in vec3 position;
layout(location=3) in vec2 uv;
uniform vec2 resolution;
out vec2 vUv;
out vec4 vOffset[2];
void main(){
vUv=uv;
vOffset[0]=vUv.xyxy+resolution.xyxy*vec4(-1.,0.,0.,1.);
vOffset[1]=vUv.xyxy+resolution.xyxy*vec4(1.,0.,0.,-1.);
gl_Position=vec4(position,1.);
})";
inline const char *const smaaBlendFragment = R"(#version 300 es
precision highp float;
uniform sampler2D tDiffuse;
uniform sampler2D tColor;
uniform vec2 resolution;
in vec2 vUv;
in vec4 vOffset[2];
out vec4 resultColor;
vec4 SMAANeighborhoodBlendingPS(vec2 texcoord,vec4 offset[2],sampler2D colorTex,sampler2D blendTex){
vec4 a;
a.xz=texture(blendTex,texcoord).xz;
a.y=texture(blendTex,offset[1].zw).g;
a.w=texture(blendTex,offset[1].xy).a;
if(dot(a,vec4(1.,1.,1.,1.))<1e-5){
return texture(colorTex,texcoord,0.0);
}else{
vec2 off;
off.x=a.a>a.b?a.a:-a.b;
off.y=a.g>a.r?-a.g:a.r;
if(abs(off.x)>abs(off.y)){off.y=0.;}else{off.x=0.;}
vec4 C=texture(colorTex,texcoord,0.0);
texcoord+=sign(off)*resolution;
vec4 Cop=texture(colorTex,texcoord,0.0);
float s=abs(off.x)>abs(off.y)?abs(off.x):abs(off.y);
C.xyz=pow(C.xyz,vec3(2.2));
Cop.xyz=pow(Cop.xyz,vec3(2.2));
vec4 mixed=mix(C,Cop,s);
mixed.xyz=pow(mixed.xyz,vec3(1.0/2.2));
return mixed;
}
}
void main(){resultColor=SMAANeighborhoodBlendingPS(vUv,vOffset,tColor,tDiffuse);}
)";
inline Program &smaaEdgesProgram(unsigned context) {
  return compileQuad(context, "smaaEdges", smaaEdgesVertex, smaaEdgesFragment);
}
inline Program &smaaWeightsProgram(unsigned context) {
  return compileQuad(context, "smaaWeights", smaaWeightsVertex, smaaWeightsFragment);
}
inline Program &smaaBlendProgram(unsigned context) {
  return compileQuad(context, "smaaBlend", smaaBlendVertex, smaaBlendFragment);
}
// The area/search lookup textures, matching real three's own SMAAPass.js
// exactly: area gets minFilter = LinearFilter (plain bilinear, NOT the
// mipmapped LinearMipmapLinearFilter a Texture defaults to) and
// generateMipmaps = false; search gets NearestFilter both ways and no
// mips either. dataTexture()'s own `how=0`/`NearMin|NearMag` already
// sample as flat GL_LINEAR/GL_NEAREST with no mip chain (see web.cpp's
// dataTexture(), which - unlike texture() - never calls glGenerateMipmap),
// so this is the one upload that actually reproduces three's filtering,
// not texture()'s. Shared per context (not per SMAA instance: the same
// bytes serve every one of a renderer's SMAA passes), uploaded once.
inline std::unordered_map<unsigned, std::pair<unsigned, unsigned>> smaaLookupTextures;
inline unsigned nextSmaaTexture = owned + 0x01700000;
inline std::pair<unsigned, unsigned> ensureSmaaTextures(unsigned context) {
  auto found = smaaLookupTextures.find(context);
  if (found != smaaLookupTextures.end())
    return found->second;
  const unsigned area = ++nextSmaaTexture, search = ++nextSmaaTexture;
  dataTexture(area, int(smaa::areaWidth), int(smaa::areaHeight), 0,
              smaa::areaChannels, 0, smaa::areaPixels, 0);
  dataTexture(search, int(smaa::searchWidth), int(smaa::searchHeight), 0,
              smaa::searchChannels, 0, smaa::searchPixels, NearMin | NearMag);
  return smaaLookupTextures.emplace(context, std::make_pair(area, search)).first->second;
}

// Two persistent targets per instance (edges, blending weights), both the
// same shape as a bloom level's own target, so BloomTarget/makeBloomTarget
// serve here unchanged.
struct SmaaState {
  BloomTarget edges, weights;
  unsigned baseWidth = 0, baseHeight = 0;
};
inline std::unordered_map<unsigned, SmaaState> smaaInstances;
inline unsigned nextSmaaId = owned + 0x01800000;
API unsigned createSmaa(unsigned width, unsigned height) {
  const unsigned id = ++nextSmaaId;
  SmaaState state;
  state.edges = makeBloomTarget(width, height);
  state.weights = makeBloomTarget(width, height);
  state.baseWidth = width;
  state.baseHeight = height;
  smaaInstances.emplace(id, std::move(state));
  return id;
}
API void resizeSmaa(unsigned id, unsigned width, unsigned height) {
  auto &state = smaaInstances.at(id);
  if (state.baseWidth == width && state.baseHeight == height)
    return;
  state.baseWidth = width;
  state.baseHeight = height;
  sizeBloomTarget(state.edges, width, height);
  sizeBloomTarget(state.weights, width, height);
}
API void dropSmaa(unsigned id) {
  auto it = smaaInstances.find(id);
  if (it == smaaInstances.end())
    return;
  for (auto *t : {&it->second.edges, &it->second.weights})
    dropTarget(t->frame), release(t->color, true);
  smaaInstances.erase(it);
}
// Always swaps (matches SMAAPass's needsSwap=true): the blend stage writes
// to a new buffer, not in place like Bloom's additive combine. resolution
// comes from the pass's own uniform (see recordFor), the same reasoning as
// FXAA's: setSize keeps it current, but nothing guarantees a caller called
// it.
inline void runSmaa(unsigned context, unsigned id, unsigned readTexture,
                    unsigned writeFrame, bool toScreen, bool clear,
                    float resX, float resY, float clearR, float clearG, unsigned mask) {
  auto &state = smaaInstances.at(id);
  const auto [area, search] = ensureSmaaTextures(context);
  auto &edges = smaaEdgesProgram(context);
  // Clears to the renderer's own current clear colour (only r,g matter: see
  // recordFor), matching what renderer.render()'s own autoClear does to
  // this target every frame on the JS side - a plain ShaderPass never
  // disables it, and the edges fragment's discard means a pixel it skips
  // keeps whatever this clear leaves rather than whatever drew here last.
  const float edgesClear[4] = {clearR, clearG, 0, 0};
  drawQuad(context, edges, state.edges.frame, state.baseWidth,
          state.baseHeight, true, edgesClear, {{"tDiffuse", readTexture}},
          {{"resolution", {resX, resY, 0, 0}, 2}});
  auto &weights = smaaWeightsProgram(context);
  drawQuad(context, weights, state.weights.frame, state.baseWidth,
          state.baseHeight, false, nullptr,
          {{"tDiffuse", state.edges.color}, {"tArea", area}, {"tSearch", search}},
          {{"resolution", {resX, resY, 0, 0}, 2}});
  auto &blend = smaaBlendProgram(context);
  const unsigned target = toScreen ? 0 : writeFrame;
  const float black[4] = {0, 0, 0, 0};
  drawQuad(context, blend, target, state.baseWidth, state.baseHeight, clear,
          black, {{"tDiffuse", state.weights.color}, {"tColor", readTexture}},
          {{"resolution", {resX, resY, 0, 0}, 2}}, 0, mask);
}

// One built-in post pass as JS packs it. Kinds not yet ported (Custom and,
// for now, Render) make composePasses stop and hand that pass back to JS.
enum PassKind : unsigned { Custom, Render, Output, Bloom, FXAA, SMAA };
struct PassRecord {
  unsigned kind, enabled, renderToScreen, needsSwap, flags, handle;
  bool clear() const { return flags & 1; }
  unsigned mask() const { return (flags >> 1) & 3; }
  float floats[4]; // Output: exposure, mode, srgb. Bloom: strength, radius,
                   // threshold. FXAA/SMAA: resolution.x, resolution.y
                   // (whatever the pass's own uniform currently holds, not
                   // necessarily 1/width,1/height).
};
static_assert(sizeof(PassRecord) == 40);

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
      drawQuad(context, program, target, width, height, pass.clear(), black,
              {{"tDiffuse", rt}},
              {{"exposure", {pass.floats[0], 0, 0, 0}, 1},
               {"mode", {pass.floats[1], 0, 0, 0}, 1},
               {"srgb", {pass.floats[2], 0, 0, 0}, 1}}, 0, pass.mask());
      break;
    }
    case Bloom:
      // Never swaps: it always adds onto the read side, or the screen.
      runBloom(context, pass.handle, rf, rt, bool(pass.renderToScreen),
              pass.floats[0], pass.floats[1], pass.floats[2], pass.mask());
      break;
    case FXAA: {
      const unsigned target = pass.renderToScreen ? 0 : wf;
      auto &program = fxaaProgram(context);
      const float black[4] = {0, 0, 0, 0};
      drawQuad(context, program, target, width, height, pass.clear(), black,
              {{"tDiffuse", rt}},
              {{"resolution", {pass.floats[0], pass.floats[1], 0, 0}, 2}}, 0, pass.mask());
      break;
    }
    case SMAA:
      runSmaa(context, pass.handle, rt, wf, bool(pass.renderToScreen),
             pass.clear(), pass.floats[0], pass.floats[1], pass.floats[2],
             pass.floats[3], pass.mask());
      break;
    default:
      break;
    }
    if (pass.needsSwap) {
      // Preserve pixels outside the mask from the current read side before
      // swapping. The output shader with zeroed uniforms is an identity copy.
      if (pass.mask())
        drawQuad(context, outputProgram(context), wf, width, height, false,
                 nullptr, {{"tDiffuse", rt}}, {}, 0, 3 - pass.mask());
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

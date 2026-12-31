// Image-based lighting: the CPU prefilter fallback (port of the loop that
// lived in src/resources.js), the GPU atlas filter (src/environment.js
// `radiance()`), and the radiance atlas lookup GLSL that the shader
// generator (src/materials.js, moving to the shaders agent's
// cpp/shaders.hpp) splices into a material when it reads scene.environment.
// Included from the tail of backend.hpp, once Call/API/owned are in scope
// (the GPU filter draws with those ops, same as every other engine here).
#pragma once
#include "shapes.hpp" // for cpp3::pi - not M_PI, which MSVC lacks by default
#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <initializer_list>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace cpp3 {

// `faces 0..2` sit in the lower row of a level, `3..5` above it. Shared
// with radiance() below (minus the sampler declaration: its own filter
// pass reads the atlas as a plain, not engine-reserved, sampler) and with
// the material shader generator, which gets the whole of radiancePars.
inline constexpr const char *radianceLookup =
    "uniform vec4 radianceInfo;\n"
    "float radianceFace(vec3 d){\n"
    " vec3 a=abs(d);\n"
    " if(a.x>a.z){if(a.x>a.y)return d.x>0.?0.:3.;return d.y>0.?1.:4.;}\n"
    " if(a.z>a.y)return d.z>0.?2.:5.;\n"
    " return d.y>0.?1.:4.;\n"
    "}\n"
    "vec2 radianceUV(vec3 d,float face){\n"
    " vec2 uv;\n"
    " if(face==0.)uv=vec2(d.z,d.y)/abs(d.x);\n"
    " else if(face==1.)uv=vec2(-d.x,-d.z)/abs(d.y);\n"
    " else if(face==2.)uv=vec2(-d.x,d.y)/abs(d.z);\n"
    " else if(face==3.)uv=vec2(-d.z,d.y)/abs(d.x);\n"
    " else if(face==4.)uv=vec2(-d.x,d.z)/abs(d.y);\n"
    " else uv=vec2(d.x,d.y)/abs(d.z);\n"
    " return .5*(uv+1.);\n"
    "}\n"
    "vec3 radianceTexel(vec3 d,float mip){\n"
    " float face=radianceFace(d);\n"
    " float extra=max(4.-mip,0.);\n"
    " mip=max(mip,4.);\n"
    " float size=exp2(mip);\n"
    " vec2 uv=radianceUV(d,face)*(size-2.)+1.;\n"
    " if(face>2.){uv.y+=size;face-=3.;}\n"
    " uv.x+=face*size+extra*48.;\n"
    " uv.y+=4.*(exp2(radianceInfo.z)-size);\n"
    " return textureLod(radianceMap,uv*radianceInfo.xy,0.).rgb;\n"
    "}\n"
    "float radianceMip(float r){\n"
    " if(r>=.8)return (1.-r)*5.-2.;\n"
    " if(r>=.4)return (.8-r)*7.5-1.;\n"
    " if(r>=.305)return (.4-r)/.095+2.;\n"
    " if(r>=.21)return (.305-r)/.095+3.;\n"
    " return -2.*log2(1.16*r);\n"
    "}\n"
    "vec3 radianceSample(vec3 d,float roughness){\n"
    " float mip=clamp(radianceMip(roughness),-2.,radianceInfo.z);\n"
    " float f=fract(mip);\n"
    " mip=floor(mip);\n"
    " vec3 c=radianceTexel(d,mip);\n"
    " if(f!=0.)c=mix(c,radianceTexel(d,mip+1.),f);\n"
    " return c;\n"
    "}\n";

// What a material gets: the sampler declared as the engine reserves it
// (see cpp/api.hpp findUnits), plus the lookup above. A plain `const
// char*`, as before, backed by a same-lifetime std::string: safe, since
// both are inline variables initialized in this order wherever this
// header is first included.
inline const std::string radianceParsText =
    std::string("uniform highp sampler2D radianceMap;\n") + radianceLookup;
inline const char *radiancePars = radianceParsText.c_str();

struct Vec3 {
  double x, y, z;
  Vec3 operator+(const Vec3 &o) const { return {x + o.x, y + o.y, z + o.z}; }
  Vec3 operator*(double s) const { return {x * s, y * s, z * s}; }
};
inline Vec3 cross(const Vec3 &a, const Vec3 &b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
inline double length(const Vec3 &a) {
  return std::sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}
inline Vec3 normalize(const Vec3 &a) {
  const double l = length(a);
  return l > 0 ? Vec3{a.x / l, a.y / l, a.z / l} : a;
}
inline double clamp01(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
// Matches a Uint8Array write of a JS number: NaN becomes 0, not whatever
// lround(NaN) or a float-to-int cast of it happens to do (both undefined).
inline uint8_t toByte(double v) {
  return std::isnan(v) ? 0 : uint8_t(std::lround(clamp01(v) * 255));
}

// The direction a prefiltered texel stands for, same layout the equirect
// atlas and the three engines agree on.
inline Vec3 probeDirection(int x, int y, int w, int h) {
  const double a = 2 * pi * ((x + 0.5) / w - 0.5),
               b = pi * ((y + 0.5) / h - 0.5);
  return {std::cos(a) * std::cos(b), std::sin(b), std::sin(a) * std::cos(b)};
}

// Convolves one level with GGX importance sampling, matching the roughness
// schedule and Fibonacci-spiral sample angles of the JS CPU fallback.
template <class Sample>
void prefilterLevel(int w, int h, int levelIndex, uint8_t *out, Sample sample) {
  const double roughness = std::min(1.0, levelIndex / 5.0);
  const int count = roughness > 0 ? 24 : 1;
  const double rough4 = roughness * roughness * roughness * roughness;
  for (int j = 0; j < h; ++j)
    for (int i = 0; i < w; ++i) {
      const Vec3 axis = probeDirection(i, j, w, h);
      const Vec3 u = normalize(cross({0, 1, 0}, axis));
      const Vec3 v = cross(axis, u);
      double sumR = 0, sumG = 0, sumB = 0, weight = 0;
      for (int k = 0; k < count; ++k) {
        const double z = (k + 0.5) / count;
        const double cosT = 2 * (1 - z) / (1 - z + rough4 * z) - 1;
        if (cosT <= 0)
          continue;
        const double s = std::sqrt(std::max(0.0, 1 - cosT * cosT));
        const double ang = k * 2.39996323;
        const Vec3 d =
            axis * cosT + u * (s * std::cos(ang)) + v * (s * std::sin(ang));
        double r, g, b;
        sample(d, r, g, b);
        sumR += r * cosT;
        sumG += g * cosT;
        sumB += b * cosT;
        weight += cosT;
      }
      const double r = weight > 0 ? sumR / weight : sumR,
                   g = weight > 0 ? sumG / weight : sumG,
                   b = weight > 0 ? sumB / weight : sumB;
      uint8_t *px = out + 4 * (size_t(j) * w + i);
      px[0] = toByte(r);
      px[1] = toByte(g);
      px[2] = toByte(b);
      px[3] = 255;
    }
}

inline double srgbToLinear(double x) {
  return x <= 0.04045 ? x / 12.92 : std::pow((x + 0.055) / 1.055, 2.4);
}

// Samples an equirectangular source the way fromEquirectangular() did: a
// direction looks up one texel, no filtering, with the same wrap and clamp.
struct Equirect {
  const void *data;
  int w, h;
  bool isFloat, srgb;
  // Reads source texel (x, y) directly, converting colour space but doing
  // no further lookup - shared by the exact top-level mapping below and
  // the direction-based one blurred levels still use.
  void fetch(int x, int y, double &r, double &g, double &b) const {
    const size_t at = 4 * (size_t(y) * w + x);
    if (isFloat) {
      const float *f = static_cast<const float *>(data);
      r = f[at];
      g = f[at + 1];
      b = f[at + 2];
    } else {
      const uint8_t *u = static_cast<const uint8_t *>(data);
      r = u[at] / 255.0;
      g = u[at + 1] / 255.0;
      b = u[at + 2] / 255.0;
    }
    if (srgb) {
      r = srgbToLinear(r);
      g = srgbToLinear(g);
      b = srgbToLinear(b);
    }
  }
  void operator()(const Vec3 &d, double &r, double &g, double &b) const {
    int x = int(std::floor((std::atan2(d.z, d.x) / (2 * pi) + 0.5) * w)) % w;
    if (x < 0)
      x += w;
    const int y = std::min(
        h - 1,
        int(std::floor(
            (std::asin(std::max(-1.0, std::min(1.0, d.y))) / pi + 0.5) * h)));
    fetch(x, y, r, g, b);
  }
};

// The unblurred top level needs no trigonometry: output texel (i, j) reads
// exactly source texel floor((2i+1)*W/(2w)), floor((2j+1)*H/(2h)) - the
// texel the maths mean, computed in integers so every platform agrees.
// direction()'s atan2/asin round trip (still used for the blurred levels
// below, which average away the one or two texels it might pick wrong)
// disagreed between engines on the many samples that land exactly on a
// source texel boundary, which happens whenever W is a multiple of w.
inline void prefilterTopLevel(int w, int h, const Equirect &source,
                              uint8_t *out) {
  for (int j = 0; j < h; ++j) {
    const int y = int((int64_t(2 * j + 1) * source.h) / (2 * h));
    for (int i = 0; i < w; ++i) {
      const int x = int((int64_t(2 * i + 1) * source.w) / (2 * w));
      double r, g, b;
      source.fetch(x, y, r, g, b);
      uint8_t *px = out + 4 * (size_t(j) * w + i);
      px[0] = toByte(r);
      px[1] = toByte(g);
      px[2] = toByte(b);
      px[3] = 255;
    }
  }
}

// Builds the full mip chain down to 1x1 into one flat buffer, `sizes`
// receiving each level's byte offset, width and height. Returns the level
// count, matching resources.js `prefilter()`.
inline int prefilterChain(int w, int h, const Equirect &source,
                          std::vector<uint8_t> &out, std::vector<int> &sizes) {
  int level = 0, offset = 0, lw = w, lh = h;
  while (true) {
    out.resize(offset + size_t(lw) * lh * 4);
    if (level == 0)
      prefilterTopLevel(lw, lh, source, out.data() + offset);
    else
      prefilterLevel(lw, lh, level, out.data() + offset, source);
    sizes.push_back(offset);
    sizes.push_back(lw);
    sizes.push_back(lh);
    offset += int(size_t(lw) * lh * 4);
    ++level;
    if (lw == 1 && lh == 1)
      break;
    lw = std::max(1, lw >> 1);
    lh = std::max(1, lh >> 1);
  }
  return level;
}

// Builds the fromEquirectangular() mip chain: min(128,w) x min(64,h) levels
// down to 1x1, sampling the equirect source with no interpolation.
inline int prefilterEquirectangular(const void *data, int srcW, int srcH,
                                    bool isFloat, bool srgb,
                                    std::vector<uint8_t> &out,
                                    std::vector<int> &sizes) {
  const int w = std::min(128, srcW), h = std::min(64, srcH);
  return prefilterChain(w, h, Equirect{data, srcW, srcH, isFloat, srgb}, out,
                        sizes);
}

// CPU fallback for small static probes (PMREMGenerator.fromEquirectangular):
// plan the mip chain's offsets/sizes, then fill it. `sizes` holds 3 ints per
// level (byte offset, width, height) and one trailing total-byte-count entry.
API int prefilterPlan(int srcW, int srcH, int *sizes) {
  int w = std::min(128, srcW), h = std::min(64, srcH), level = 0, offset = 0;
  while (true) {
    sizes[3 * level] = offset;
    sizes[3 * level + 1] = w;
    sizes[3 * level + 2] = h;
    offset += w * h * 4;
    ++level;
    if (w == 1 && h == 1)
      break;
    w = std::max(1, w >> 1);
    h = std::max(1, h >> 1);
  }
  sizes[3 * level] = offset;
  return level;
}
API void prefilterEquirect(const void *data, int srcW, int srcH, bool isFloat,
                           bool srgb, uint8_t *out) {
  std::vector<uint8_t> buf;
  std::vector<int> sizes;
  prefilterEquirectangular(data, srcW, srcH, isFloat, srgb, buf, sizes);
  std::copy(buf.begin(), buf.end(), out);
}

// ---- radiance(): the GPU atlas filter, over backend.hpp's shared ops ----
// Ported from src/environment.js, which still keeps the per-renderer
// compile-once cache (a WeakMap, matching the one GL/WebGPU/Metal context
// each renderer owns), the dispose listener, and the {texture, info} entry
// a material reads. This half draws; that JS wrapper owns resource
// lifetime, same split as fromCubemap already has with filterProbe.
constexpr int radianceLodMin = 4, radianceExtraLods = 6;
constexpr unsigned radianceQuad = owned + 0x02000000,
                   radianceProjectKey = owned + 0x02000001,
                   radianceFilterKey = owned + 0x02000002,
                   radianceCopyKey = owned + 0x02000003,
                   radianceCubeProjectKey = owned + 0x02000004;

inline const char *radianceCommonVertex = R"(#version 300 es
layout(location=0) in vec3 position;
void main(){gl_Position=vec4(position.xy,0.,1.);}
)";
// The cube-face direction a fragment of the level being written stands
// for. Each face overshoots by a texel so bilinear reads stay inside it.
inline const char *radianceDirection = R"(
uniform vec3 cell;
vec3 cellDirection(){
 vec2 at=(gl_FragCoord.xy-cell.xy)/cell.z;
 vec2 corner=floor(at);
 float face=corner.x+3.*corner.y;
 vec2 uv=((at-corner)*cell.z-1.)/(cell.z-2.)*2.-1.;
 vec3 d;
 if(face==0.)d=vec3(1.,uv.y,uv.x);
 else if(face==1.)d=vec3(-uv.x,1.,-uv.y);
 else if(face==2.)d=vec3(-uv.x,uv.y,1.);
 else if(face==3.)d=vec3(-1.,uv.y,-uv.x);
 else if(face==4.)d=vec3(-uv.x,-1.,uv.y);
 else d=vec3(uv.x,uv.y,-1.);
 return normalize(d);
}
)";
inline std::string radianceProjectFragment() {
  return std::string(R"(#version 300 es
precision highp float;
uniform sampler2D source;
)") + radianceDirection +
         R"(
layout(location=0) out vec4 resultColor;
void main(){
 vec3 d=cellDirection();
 vec2 uv=vec2(atan(d.z,d.x)*.15915494309+.5,asin(clamp(d.y,-1.,1.))*.31830988618+.5);
 resultColor=vec4(textureLod(source,uv,0.).rgb,1.);
}
)";
}
// Same mip-0 project pass, for a source that is already a cube texture
// (fromCubemap/fromScene's captured probe) instead of an equirectangular
// one: cellDirection()'s direction is exactly what a cube sampler wants,
// no atan/asin reprojection needed. If this reads mirrored or rotated
// against three's own cube convention, cellDirection()'s face table (the
// one shared equirect projection already matches) is more likely to be
// right than this being wrong in a new way - check here first regardless.
inline std::string radianceCubeProjectFragment() {
  return std::string(R"(#version 300 es
precision highp float;
uniform samplerCube source;
)") + radianceDirection +
         R"(
layout(location=0) out vec4 resultColor;
void main(){
 vec3 d=cellDirection();
 resultColor=vec4(textureLod(source,d,0.).rgb,1.);
}
)";
}
inline std::string radianceFilterFragment() {
  // radianceMap here is a plain, not engine-reserved, sampler: no `highp`,
  // same as src/environment.js's own filter pass declares it.
  return std::string(R"(#version 300 es
precision highp float;
precision highp int;
uniform sampler2D radianceMap;
)") + radianceLookup +
         radianceDirection + R"(
uniform vec2 level;
float radicalInverse(uint bits){
 bits=(bits<<16u)|(bits>>16u);
 bits=((bits&0x55555555u)<<1u)|((bits&0xAAAAAAAAu)>>1u);
 bits=((bits&0x33333333u)<<2u)|((bits&0xCCCCCCCCu)>>2u);
 bits=((bits&0x0F0F0F0Fu)<<4u)|((bits&0xF0F0F0F0u)>>4u);
 bits=((bits&0x00FF00FFu)<<8u)|((bits&0xFF00FF00u)>>8u);
 return float(bits)*2.3283064365386963e-10;
}
layout(location=0) out vec4 resultColor;
void main(){
 vec3 N=cellDirection();
 float alpha=level.x*level.x;
 vec3 up=abs(N.z)<.999?vec3(0.,0.,1.):vec3(1.,0.,0.);
 vec3 tangent=normalize(cross(up,N));
 vec3 bitangent=cross(N,tangent);
 vec3 sum=vec3(0.);
 float weight=0.;
 for(int i=0;i<256;i++){
  float r=sqrt(float(i)/256.);
  float phi=6.28318530718*radicalInverse(uint(i));
  vec2 t=r*vec2(cos(phi),sin(phi));
  vec3 h=normalize(vec3(alpha*t,max(0.,sqrt(max(0.,1.-dot(t,t))))));
  vec3 H=normalize(tangent*h.x+bitangent*h.y+N*h.z);
  vec3 L=normalize(H*(2.*dot(N,H))-N);
  float NdotL=max(dot(N,L),0.);
  if(NdotL>0.){sum+=radianceTexel(L,level.y)*NdotL;weight+=NdotL;}
 }
 resultColor=vec4(weight>0.?sum/weight:sum,1.);
}
)";
}
inline const char *radianceCopyFragment = R"(#version 300 es
precision highp float;
uniform sampler2D source;
uniform vec2 texel;
layout(location=0) out vec4 resultColor;
void main(){resultColor=textureLod(source,gl_FragCoord.xy*texel,0.);}
)";

// programInputs() lines are "name unit" for samplers, or "name offset length" for
// a custom uniform; parses the latter into offset (in floats) by name.
inline std::unordered_map<std::string, unsigned>
radianceParamOffsets(const char *text) {
  std::unordered_map<std::string, unsigned> out;
  std::string s(text);
  for (size_t pos = 0; pos < s.size();) {
    size_t end = s.find('\n', pos);
    if (end == std::string::npos)
      end = s.size();
    const size_t sp1 = s.find(' ', pos);
    if (sp1 != std::string::npos && sp1 < end) {
      const size_t sp2 = s.find(' ', sp1 + 1);
      if (sp2 != std::string::npos && sp2 < end)
        out[s.substr(pos, sp1 - pos)] =
            unsigned(std::stoul(s.substr(sp1 + 1, sp2 - sp1 - 1)));
    }
    pos = end + 1;
  }
  return out;
}

// One full-screen draw at viewport (x, y, w, h), program `key` reading
// `sampler` (every pass here declares exactly one of its own, which the
// engine's generic sampler numbering always starts at unit 1 - see
// cpp/api.hpp findUnits) and the named custom floats in `offsets`/`values`.
inline void radianceDraw(
    unsigned key, int x, int y, int w, int h, unsigned sampler,
    const std::unordered_map<std::string, unsigned> &offsets,
    std::initializer_list<std::pair<const char *, std::initializer_list<float>>>
        values) {
  unsigned span = 0;
  for (const auto &[name, v] : values)
    span = std::max(span, offsets.at(name) + unsigned(v.size()));
  std::vector<unsigned char> buf(sizeof(Call) + span * sizeof(float), 0);
  auto *call = reinterpret_cast<Call *>(buf.data());
  call->program = key;
  call->mesh = radianceQuad;
  call->mode = Triangles;
  call->first = 0;
  call->size = 6;
  call->copies = 1;
  // No culling: frame.copy (item -1's placement) can hold a stale mirrored
  // flag from an unrelated draw, and this quad has no front or back to care
  // about either way.
  call->flags = NoDepth | NoWrite | Double;
  call->item = -1;
  for (auto &t : call->textures)
    t = keep;
  call->textures[1] = sampler;
  auto *extra = reinterpret_cast<float *>(buf.data() + sizeof(Call));
  for (const auto &[name, v] : values)
    std::copy(v.begin(), v.end(), extra + offsets.at(name));
  // area() always reads box[4..7] as the scissor rect even though scissor
  // testing is off here; give it a real (unused) rect, not an OOB read.
  int box[8] = {x, y, w, h, x, y, w, h};
  area(box, false);
  draw(call);
}

// Builds the filtered atlas for an equirectangular source already uploaded
// to the GPU (`src`, a texture id, same as every other native texture - see
// renderer.js's _map) into `atlas`, using `scratch` as ping-pong working
// space; both already made at (width, height) = (3*max(cube,112), 4*cube).
// bindTarget() takes a target's *frame* id (renderer.js's targets.get(t).frame,
// a separate id from the texture/attachment id _map() returns), so the
// caller passes both: atlasFrame/scratchFrame to draw into, atlasColor/
// scratchColor (== _map(t.texture)) to sample from, same distinction
// _makeTarget() keeps between `frame` and `color`.
// The caller (src/environment.js) decides when the source actually changed,
// and when this context is building its atlas for the first time - only
// then does this recompile the three passes and reupload the quad, since
// compileProgram() has no cheap "already this" check of its own and always
// relinks; a context's programs/meshes otherwise persist across calls (see
// current, set by use()), so recompiling only on firstUse is sound, not a
// one-time-only static C++ flag that could straddle more than one context.
inline bool compileRadiance() {
  if (!compileProgram(radianceProjectKey, radianceCommonVertex,
                       radianceProjectFragment().c_str()) ||
       !compileProgram(radianceCubeProjectKey, radianceCommonVertex,
                       radianceCubeProjectFragment().c_str()) ||
       !compileProgram(radianceFilterKey, radianceCommonVertex,
                       radianceFilterFragment().c_str()) ||
       !compileProgram(radianceCopyKey, radianceCommonVertex,
                       radianceCopyFragment))
    return false;
  // A full-screen quad; its geometry carries no meaning beyond covering
  // every fragment of whatever viewport is set once, each draw below.
  const Vertex quad[4] = {
      {{-1, -1, 0}, {0, 0, 1}, {1, 1, 1}, {0, 0}},
      {{1, -1, 0}, {0, 0, 1}, {1, 1, 1}, {1, 0}},
      {{1, 1, 0}, {0, 0, 1}, {1, 1, 1}, {1, 1}},
      {{-1, 1, 0}, {0, 0, 1}, {1, 1, 1}, {0, 1}},
  };
  const unsigned ix[6] = {0, 1, 2, 0, 2, 3};
  upload(radianceQuad, quad, 4, ix, 6);
  return true;
}
inline bool radianceBuild(unsigned src, unsigned atlasFrame,
                          unsigned atlasColor, unsigned scratchFrame,
                          unsigned scratchColor, int cube, bool firstUse,
                          bool cubeSource, float blur, float *info) {
  if (firstUse && !compileRadiance()) return false;

  // lodMax stays a double, as it does in the JS this replaces: cube need
  // not be a power of two, so log2(cube) need not be a whole number, and
  // the shader's exp2(radianceInfo.z) must reconstruct it exactly. Real
  // sources are always an exact power of two, though - take that case by
  // integer bit count instead of std::log2, which a different libm could
  // round either side of the exact boundary (the same hazard the top-level
  // prefilter boundary fix avoided for the same reason).
  const bool pot = cube > 0 && (cube & (cube - 1)) == 0;
  const double lodMax =
      pot ? std::countr_zero(unsigned(cube)) : std::log2(double(cube));
  const int width = 3 * std::max(cube, 16 * 7), height = 4 * cube;
  info[0] = 1.f / width;
  info[1] = 1.f / height;
  info[2] = float(lodMax);
  info[3] = 1;

  // The JS this replaced built sizes as 2**lod (a float, for a fractional
  // lod) and only ever met an integer viewport width at the FFI boundary,
  // where a float truncates toward zero, not rounds - match that exactly.
  std::vector<int> sizes;
  for (double lod = lodMax, i = 0;
       i < lodMax - radianceLodMin + 1 + radianceExtraLods; i++) {
    sizes.push_back(int(std::pow(2.0, lod)));
    if (lod > radianceLodMin)
      lod -= 1.0;
  }
  const auto projectKey = cubeSource ? radianceCubeProjectKey : radianceProjectKey;
  const auto projectIn = radianceParamOffsets(programInputs(projectKey));
  const auto filterIn = radianceParamOffsets(programInputs(radianceFilterKey));
  const auto copyIn = radianceParamOffsets(programInputs(radianceCopyKey));

  const auto cellFor = [&](int lod) {
    const int size = sizes[lod],
              x = int(3 * size * std::max(0.0, lod - lodMax + radianceLodMin)),
              y = 4 * (cube - size);
    return std::array<int, 4>{x, y, 3 * size, 2 * size};
  };
  bindTarget(atlasFrame, 0);
  {
    const auto [x, y, w, h] = cellFor(0);
    radianceDraw(projectKey, x, y, w, h, src, projectIn,
                 {{"cell", {float(x), float(y), float(sizes[0])}}});
  }
  // fromScene's background blur (three's PMREMGenerator blurs mip 0 in
  // place before generating the rest of the chain, so the blur propagates
  // through every later level too): run the same GGX filter the per-level
  // loop below uses, at `blur`'s roughness, over mip 0's own cell, through
  // the same scratch ping-pong. cellDirection() already resolves a cube
  // face's tangent space correctly, so this has no seam at a face edge the
  // way a plain screen-space blur would.
  if (blur > 0) {
    const auto [x, y, w, h] = cellFor(0);
    bindTarget(scratchFrame, 0);
    radianceDraw(radianceFilterKey, x, y, w, h, atlasColor, filterIn,
                 {{"cell", {float(x), float(y), float(sizes[0])}},
                  {"radianceInfo", {info[0], info[1], info[2], info[3]}},
                  {"level", {blur, float(lodMax)}}});
    bindTarget(atlasFrame, 0);
    radianceDraw(radianceCopyKey, x, y, w, h, scratchColor, copyIn,
                 {{"texel", {1.f / width, 1.f / height}}});
  }
  const int last = int(sizes.size()) - 1;
  for (int lod = 1; lod <= last; lod++) {
    const double wanted = double(lod) / last, had = double(lod - 1) / last;
    const float sigma = float(std::sqrt(wanted * wanted - had * had) * wanted *
                              1.25),
                fromLod = float(lodMax - (lod - 1));
    {
      const auto [x, y, w, h] = cellFor(lod);
      bindTarget(scratchFrame, 0);
      radianceDraw(radianceFilterKey, x, y, w, h, atlasColor, filterIn,
                   {{"cell", {float(x), float(y), float(sizes[lod])}},
                    {"radianceInfo", {info[0], info[1], info[2], info[3]}},
                    {"level", {sigma, fromLod}}});
    }
    {
      const auto [x, y, w, h] = cellFor(lod);
      bindTarget(atlasFrame, 0);
      radianceDraw(radianceCopyKey, x, y, w, h, scratchColor, copyIn,
                   {{"texel", {1.f / width, 1.f / height}}});
    }
  }
  return true;
}
// firstUse comes before info (an output buffer) - native.js's run() treats
// the last `outs` positional args as copied back out, so info must stay
// last here and at every call site below.
API bool radianceFilter(unsigned src, unsigned atlasFrame, unsigned atlasColor,
                        unsigned scratchFrame, unsigned scratchColor, int cube,
                        bool firstUse, float *info) {
  return radianceBuild(src, atlasFrame, atlasColor, scratchFrame, scratchColor,
                       cube, firstUse, false, 0.f, info);
}
// Same as radianceFilter, but `src` is a cube texture (fromCubemap/fromScene's
// captured probe) rather than an equirectangular one - see
// radianceCubeProjectFragment. Used by PMREMGenerator so fromCubemap,
// fromScene and a live scene.environment share one filter and one atlas
// layout, the way three keeps a single reflection path. `blur` is
// fromScene's background blur (its `sigma`, in radians - 0 skips it).
API bool radianceFilterCube(unsigned src, unsigned atlasFrame,
                            unsigned atlasColor, unsigned scratchFrame,
                            unsigned scratchColor, int cube, bool firstUse,
                            float blur, float *info) {
  return radianceBuild(src, atlasFrame, atlasColor, scratchFrame, scratchColor,
                       cube, firstUse, true, blur, info);
}

} // namespace cpp3

// What JavaScript calls that doesn't draw, and the blocks of memory it hands
// over for drawing. The browser and Mac engines both build this file, and
// define API to export a function in their own way.
#pragma once
#ifndef __EMSCRIPTEN__
#include "draco.hpp" // native only: the browser gets its own separate,
                      // lazily-fetched build instead (cpp/draco-web.cpp)
#endif
#include "raster.hpp"
#include "exr.hpp"
#include "gltf.hpp"
#include "hdr.hpp"
#include "shapes.hpp"
#include "skinning.hpp"
#include "stl.hpp"
#include <cstddef>
#include <string>
#include <unordered_map>
#include <vector>
using namespace cpp3;
constexpr unsigned units = 32, keep = ~0u, nothing = ~0u - 1;
// One draw as JavaScript packs it. The material's own values follow.
struct Call {
  Draw draw;
  unsigned program, mesh, flags, mode, first, size, copies, batch, depth;
  int item;
  unsigned sun, local;
  float probe[2], radiance[4];
  unsigned textures[units];
  Raster raster;
};
static_assert(offsetof(Call, program) == 1024 &&
              offsetof(Call, probe) == 1072 &&
              offsetof(Call, textures) == 1096 &&
              offsetof(Call, raster) == 1224 && sizeof(Call) == 324 * 4);
// Everything that stays the same for one pass over the scene.
struct Eye {
  float view[16], position[3], orthographic, exposure, logDepth;
};
struct Sun {
  float params[4], matrix[16];
};
struct Local {
  float tile[32], range[32], filter[32], matrix[128], axes[54];
};
enum Sampling : unsigned {
  // The base texel filter within whichever of MipNearest/MipLinear/neither
  // applies below - matches three's own NearestFilter/LinearFilter choice
  // independently of its mipmap half.
  NearMin = 1,
  NearMag = 2,
  RepeatS = 4,
  RepeatT = 8,
  RepeatR = 16,
  // dataTextureLevel is about to overwrite more levels after this one, so
  // skip generating any (GenerateMips below) and leave MAX_LEVEL as is.
  Mips = 32,
  // minFilter's own mipmap half: neither bit set is a flat (non-mipmap)
  // minFilter (three's LinearFilter/NearestFilter); MipNearest or MipLinear
  // chooses how levels blend into each other (three's ...MipmapNearest/
  // ...MipmapLinearFilter). Levels still have to actually exist - from
  // GenerateMips, Mips, or an ordinary texture's own glGenerateMipmap - or
  // sampling is undefined, same as in a browser.
  MipNearest = 64,
  MipLinear = 128,
  // Call glGenerateMipmap after upload: generateMipmaps was asked for and
  // nothing is about to supply its own levels instead (Mips, above).
  GenerateMips = 256,
  // The mirrored kind of each axis, seven bits above its repeat.
  MirrorS = 512,
  MirrorT = 1024,
  MirrorR = 2048,
  ArrayLayers = 4096,
  AnisotropyShift = 13
};
// WebGPU requires all three filters to be linear for anisotropic sampling.
static unsigned anisotropy(unsigned how) {
  if (!(how & MipLinear) || (how & (NearMin | NearMag))) return 1;
  return ((how >> AnisotropyShift) & 15) + 1;
}
static unsigned samplerKey(unsigned how, bool mips, bool compare) {
  // Keep the sampler cache flags clear of GenerateMips and MirrorS.
  return how | (unsigned(mips) << 24) | (unsigned(compare) << 25);
}
// User samplers can be declared with or without a precision qualifier.
static void findSamplers(const std::string &source, std::string &list) {
  const char *space = " \t\r\n";
  for (size_t at = 0; (at = source.find("uniform", at)) != std::string::npos;) {
    at += 7;
    size_t type = source.find_first_not_of(space, at);
    if (type == std::string::npos || type == at)
      continue;
    const auto precision = source.substr(type, source.find_first_of(space, type) - type);
    if (precision == "highp" || precision == "mediump" || precision == "lowp") {
      type = source.find_first_not_of(space, type + precision.size());
      if (type == std::string::npos) continue;
    }
    // Signed and unsigned integer samplers take the same texture units.
    if (source[type] == 'i' || source[type] == 'u') ++type;
    size_t typeLen = 9;
    if (!source.compare(type, 14, "sampler2DArray"))
      typeLen = 14;
    else if (source.compare(type, 9, "sampler2D") &&
        source.compare(type, 9, "sampler3D")) {
      if (source.compare(type, 11, "samplerCube"))
        continue;
      typeLen = 11;
    }
    const size_t name = source.find_first_not_of(space, type + typeLen);
    if (name == std::string::npos || name == type + typeLen)
      continue;
    const size_t end = source.find_first_of(" \t\r\n;", name),
                 stop = source.find_first_not_of(space, end);
    if (stop == std::string::npos || source[stop] != ';')
      continue;
    const auto word = source.substr(name, end - name);
    if (word != "baseMap" &&
        ("\n" + list).find("\n" + word + "\n") == std::string::npos)
      list += word + "\n";
  }
}
// Which texture unit each sampler reads. The material's own come first, then
// the fixed units of the maps and lighting that the engine supplies.
struct Samplers {
  std::string own;
  std::vector<std::pair<std::string, int>> units;
  bool radiance, local, sun, probe;
};
static Samplers findUnits(const char *vertex, const char *fragment) {
  Samplers s;
  std::string names;
  findSamplers(vertex, names);
  findSamplers(fragment, names);
  s.units.push_back({"baseMap", 0});
  if (std::strstr(vertex, "highp sampler2D skinBones;"))
    s.units.push_back({"skinBones", 8});
  if (std::strstr(vertex, "highp sampler2D morphAtlas;"))
    s.units.push_back({"morphAtlas", 10});
  if (std::strstr(vertex, "highp sampler2D morphWeights;"))
    s.units.push_back({"morphWeights", 9});
  // The engine lights a shader that declares its sampler exactly as below. In
  // any other shader the same names are the material's own.
  const auto lit = [&](const char *declaration, const char *name, int i) {
    const bool found = std::strstr(fragment, declaration);
    if (found)
      s.units.push_back({name, i});
    return found;
  };
  lit("highp sampler2D transmissionMap;", "transmissionMap", 12);
  s.radiance = lit("highp sampler2D radianceMap;", "radianceMap", 11) ||
               lit("highp samplerCube radianceMap;", "radianceMap", 11);
  s.local = lit("sampler2DShadow localShadowMap;", "localShadowMap", 13);
  s.sun = lit("uniform highp sampler2D sunDepth;", "sunDepth", 14);
  s.probe = lit("uniform highp samplerCube probeMap;", "probeMap", 15);
  // Assign graph and hook textures around the actual material, skin and
  // shadow slots. Report each unit explicitly to the draw marshaller.
  bool taken[units]{};
  for (const auto &entry : s.units) taken[entry.second] = true;
  unsigned unit = 1;
  for (size_t at = 0; at < names.size();) {
    const size_t end = names.find('\n', at);
    const auto name = names.substr(at, end - at);
    at = end + 1;
    bool reserved = false;
    for (const auto &entry : s.units) reserved |= entry.first == name;
    if (reserved) continue;
    while (unit < units && taken[unit]) ++unit;
    // JavaScript rejects a program over capacity before the first draw.
    s.own += name + " " + std::to_string(unit) + "\n";
    if (unit < units) s.units.push_back({name, int(unit++)});
  }
  return s;
}
// The inverse lookup in the material is lod = roughness*(2-roughness)*levels.
// Negative roughness requests an angular Gaussian capture blur.
static float probeRoughness(int level, int levels, float blur) {
  if (blur>0) return -blur;
  return levels ? 1.f-std::sqrt(1.f-float(level)/levels) : 0.f;
}
// Filters a cube texture for one roughness, one face at a time.
static const char *const probeVertex = R"(#version 300 es
out vec2 uv;
void main(){
  uv=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  gl_Position=vec4(uv,0.,1.);
})";
static const char *const probeFragment = R"(#version 300 es
precision highp float;
precision highp int;
uniform highp samplerCube source;
uniform int face;
uniform float rough;
uniform float sourceX;
uniform int integral;
in vec2 uv;
out vec4 color;
void main(){
  vec3 n=normalize(face==0?vec3(1.,-uv.y,-uv.x):
    face==1?vec3(-1.,-uv.y,uv.x):
    face==2?vec3(uv.x,1.,uv.y):
    face==3?vec3(uv.x,-1.,-uv.y):
    face==4?vec3(uv.x,-uv.y,1.):vec3(-uv.x,-uv.y,-1.));
  n.x*=sourceX;
  if(rough==0.){color=textureLod(source,n,0.);return;}
  vec3 x=normalize(cross(abs(n.z)<.999?vec3(0,0,1):vec3(1,0,0),n));
  vec3 y=cross(n,x);
  if(rough<0.){
    // Stratify the truncated radial Gaussian and account for the area
    // element of the sphere, including at very wide blur angles.
    float extent=min(3.,3.14159265/-rough);
    float mass=1.-exp(-.5*extent*extent);
    vec3 total=vec3(0.);
    float weights=0.;
    for(int i=0;i<20;i++){
      float phase=2.39996323*float(i);
      float angle=-rough*sqrt(-2.*log(1.-mass*(float(i)+.5)/20.));
      float w=sin(angle)/angle;
      vec3 direction=n*cos(angle)+sin(angle)*(x*cos(phase)+y*sin(phase));
      total+=textureLod(source,direction,0.).rgb*w;
      weights+=w;
    }
    color=vec4(total/weights,1.);
    return;
  }
  float a=rough*rough;
  float width=float(textureSize(source,0).x);
  vec3 sum=vec3(0);
  float weight=0.;
  if(integral!=0){
    // In the broadest three lobes, integrate all directions at 16x16.
    // Each texel and its antipode contribute to opposite hemispheres.
    float mip=max(0.,log2(width/16.));
    for(int side=0;side<3;side++)
      for(int j=0;j<16;j++)
        for(int i=0;i<16;i++){
          vec2 p=(vec2(float(i),float(j))+.5)*.125-1.;
          vec3 l=side==0 ? vec3(1.,p) : side==1 ? vec3(p.x,1.,p.y) : vec3(p,1.);
          float area=inversesqrt(1.+dot(p,p));
          float cosine=dot(n,l);
          if(cosine<0.)l=-l;
          cosine=abs(cosine)*area;
          float denom=1.+a*a+(a*a-1.)*cosine;
          float w=cosine*area*area*area/(denom*denom);
          sum+=w*textureLod(source,l,mip).rgb;
          weight+=w;
        }
  }else{
    // Mirror-view GGX with a 256-point Hammersley sequence. Use a footprint
    // in source texels for the mip choice, independent of output resolution.
    float bias=log2(width)+.5*log2(12./(256.*a*a));
    for(int i=0;i<256;i++){
      float u=float(i)/256.;
      float q=1./(1.-u+a*a*u);
      float w=(1.-u-a*a*u)*q;
      if(w<=0.)break;
      int b=((i&85)<<1)|((i&170)>>1);
      b=((b&51)<<2)|((b&204)>>2);
      b=((b&15)<<4)|(b>>4);
      float phi=6.28318530718*float(b)/256.;
      float radial=2.*a*sqrt(u*(1.-u))*q;
      vec3 l=w*n+radial*(x*cos(phi)+y*sin(phi));
      float lod=max(0.,log2(a*a*q)+bias);
      sum+=w*textureLod(source,l,lod).rgb;
      weight+=w;
    }
  }
  color=vec4(sum/weight,1.);
})";
// Returns 0 when no copy is mirrored, 1 when all are and 2 for a mixture,
// which one draw cannot show because winding is fixed for its whole length.
static int mirrors(const float *matrices, unsigned count) {
  bool plain = false, mirrored = false;
  for (const float *m = matrices, *end = m + size_t(count) * 16; m < end;
       m += 16) {
    const double x = double(m[5]) * m[10] - double(m[6]) * m[9],
                 y = double(m[6]) * m[8] - double(m[4]) * m[10],
                 z = double(m[4]) * m[9] - double(m[5]) * m[8],
                 volume = m[0] * x + m[1] * y + m[2] * z;
    plain |= volume > 0;
    mirrored |= volume < 0;
  }
  return mirrored ? 1 + plain : 0;
}

// BatchedMesh uses the same GPU instance streams as InstancedMesh. Compute
// the order in batch-local space so a camera change never transforms vertices
// or rebuilds geometry. A negative geometry id denotes a hidden or empty slot.
struct BatchItem {
  double index, key, z;
};
static_assert(sizeof(BatchItem) == sizeof(double) * 3);
API unsigned orderInstances(unsigned count, const int *ids, const float *matrices,
                            unsigned geometries, const double *spheres,
                            const View *view, unsigned flags, BatchItem *out) {
  const bool cull = flags & 1, sort = flags & 2, transparent = flags & 4;
  double planes[6][4];
  if (cull)
    frustumPlanes(*view, planes);
  unsigned size = 0;
  const auto *v = view->view;
  for (unsigned i = 0; i < count; ++i) {
    const unsigned geometry = unsigned(ids[i]);
    if (geometry >= geometries)
      continue;
    const auto *m = matrices + 16 * size_t(i);
    const auto *s = spheres + 4 * size_t(geometry);
    double center[3], scale = 0;
    for (int j = 0; j < 3; ++j) {
      center[j] = m[j]*s[0] + m[4+j]*s[1] + m[8+j]*s[2] + m[12+j];
      const float *a = m + 4*j;
      scale = std::max(scale, double(a[0])*a[0]+double(a[1])*a[1]+double(a[2])*a[2]);
    }
    if (cull) {
      const double radius = s[3] * std::sqrt(scale);
      bool skip = false;
      for (const auto &p : planes)
        if (dot(p,center) + p[3] < -radius) {
          skip = true;
          break;
        }
      if (skip)
        continue;
    }
    const double z = -(v[2]*center[0] + v[6]*center[1] + v[10]*center[2] + v[14]);
    // Winding is fixed for a hardware draw. Split opposite handedness instead
    // of falling back to an individual draw for every mirrored copy.
    out[size++] = {double(i), 2.0 * geometry + mirrors(m, 1), z};
  }
  if (sort)
    std::stable_sort(out, out + size, [transparent](const auto &a, const auto &b) {
      // Preserve painter's order for transparency. Opaque draws can group
      // by geometry first and sort front to back within each group.
      if (!transparent && a.key != b.key) return a.key < b.key;
      return transparent ? a.z > b.z : a.z < b.z;
    });
  return size;
}

API void upload(unsigned id, const Vertex *v, unsigned nv, const unsigned *ix,
                unsigned ni);
API void arrangeItems(unsigned depth, const Item *items, unsigned count,
                      const View *view, Order *order) {
  arrange(frameAt(depth), items, count, *view, order);
}
API void replaceItem(unsigned depth, unsigned item, const double *world) {
  replace(frameAt(depth), item, world);
}
API void placeItemCopy(unsigned depth, unsigned item, const double *local) {
  placeCopy(frameAt(depth), item, local);
}
API void sortQueue(RenderKey *items, unsigned count) { sortKeys(items, count); }

API int uploadPlanes(unsigned id, unsigned n, const float *position,
                     const float *normal, const float *color, const float *uv,
                     const float *distance, const unsigned *index,
                     unsigned count, bool wire, bool loop,
                     const unsigned *joints, const float *weights,
                     const float *palette, unsigned bones) {
  std::vector<Vertex> vertices(n);
  std::vector<unsigned> indices(2 * count + 1);
  const int size = pack({n, position, normal, color, uv, distance, index, count,
                         wire, loop, joints, weights, palette, bones},
                        vertices.data(), indices.data());
  if (size >= 0)
    upload(id, vertices.data(), n, indices.data(), size);
  return size;
}
API int packPlanes(unsigned n, const float *position, const float *normal,
                   const float *color, const float *uv, const float *distance,
                   const unsigned *index, unsigned count, bool wire, bool loop,
                   const unsigned *joints, const float *weights,
                   const float *palette, unsigned bones, Vertex *vertices,
                   unsigned *indices) {
  return pack({n, position, normal, color, uv, distance, index, count, wire,
               loop, joints, weights, palette, bones},
              vertices, indices);
}
API void measure(const double *p, unsigned n, double *out) {
  bounds(p, n, out);
}
API bool findNormals(const double *p, unsigned n, const unsigned *index,
                     unsigned count, float *out) {
  return normals(p, n, index, count, out);
}
API void movePoints(const double *p, const double *normal, unsigned n,
                    const double *m, double *outP, double *outN) {
  transform(p, normal, n, m, outP, outN);
}
API void findPalette(const double *matrices, unsigned n, float *out) {
  palette(matrices, n, out);
}
API bool measureSkin(const double *p, const unsigned *joints,
                     const double *weights, unsigned n, const double *matrices,
                     unsigned bones, double *out) {
  return skinBounds(p, joints, weights, n, matrices, bones, out);
}
API bool rayReach(const Target *target, const double *copies, unsigned count) {
  return reach(*target, copies, count);
}
API unsigned rayStrike(const Target *target, const double *copies,
                       unsigned count, const double *p, unsigned n,
                       const unsigned *index, unsigned first, unsigned last,
                       unsigned side) {
  return strike(*target, copies, count, p, n, index, first, last, side);
}
API void rayStruck(Hit *out) { struck(out); }
API unsigned clipKeep(const double *times, const double *values,
                      const Track *tracks, unsigned count) {
  return keepClip(times, values, tracks, count);
}
API void clipSample(unsigned id, double time, double *out) {
  sampleClip(id, time, out);
}
API void shapeMake(unsigned kind, const double *numbers, unsigned count,
                   unsigned *sizes) {
  makeShape(Kind(kind), numbers, count, sizes);
}
API unsigned shapeEdges(const double *p, unsigned n, const unsigned *index,
                        unsigned count, double threshold) {
  return edges(p, n, index, count, threshold);
}
API void shapeTake(float *position, float *normal, float *uv, unsigned *index,
                   unsigned *groups) {
  takeShape(position, normal, uv, index, groups);
}
API void clipDrop(unsigned id) { dropClip(id); }

// Attribute tuples, including UVs and normals, keep seam vertices distinct.
struct TupleHash {
  size_t operator()(const std::vector<int32_t> &key) const {
    uint32_t h = 2166136261u;
    for (auto x : key)
      h = (h ^ static_cast<uint32_t>(x)) * 16777619u;
    return h;
  }
};
API int weld(const int32_t *keys, unsigned stride, unsigned vertexCount,
             uint32_t *indices, unsigned count, uint32_t *sources) {
  std::unordered_map<std::vector<int32_t>, uint32_t, TupleHash> lookup;
  std::vector<int32_t> tuple(stride);
  for (unsigned j = 0; j < count; ++j) {
    const auto vertex = indices[j];
    if (vertex >= vertexCount)
      return -1;
    std::copy_n(keys + vertex * stride, stride, tuple.begin());
    auto [entry, added] = lookup.try_emplace(tuple, lookup.size());
    if (added)
      sources[entry->second] = vertex;
    indices[j] = entry->second;
  }
  return lookup.size();
}

// Sky Reach stores noise and depth data in IEEE binary16. Match the
// source texture writer's truncation of low mantissa bits.
API unsigned toHalf(float value) {
  union {
    float f;
    uint32_t u;
  } bits{value};
  const unsigned sign = (bits.u >> 16) & 0x8000;
  int exponent = int((bits.u >> 23) & 255) - 127;
  unsigned fraction = bits.u & 0x7fffff;
  if (exponent > 15)
    return sign | (exponent == 128 && fraction ? 0x7e00 : 0x7bff);
  if (exponent < -24)
    return sign;
  if (exponent < -14)
    return sign | ((fraction | 0x800000) >> (-exponent - 1));
  return sign | ((exponent + 15) << 10) | (fraction >> 13);
}
API float fromHalf(unsigned value) {
  unsigned exponent = (value >> 10) & 31, fraction = value & 1023;
  union {
    uint32_t u;
    float f;
  } bits{(value & 0x8000) << 16};
  if (!exponent && fraction) {
    int e = -14;
    while (!(fraction & 1024)) {
      fraction <<= 1;
      --e;
    }
    bits.u |= ((e + 127) << 23) | ((fraction & 1023) << 13);
  } else if (exponent)
    bits.u |=
        ((exponent == 31 ? 255 : exponent + 112) << 23) | (fraction << 13);
  return bits.f;
}

// glTF: JavaScript frames the GLB container and parses its JSON itself;
// accessor bounds-checking and decoding move to C++ whole.
// Bounds-only check for a tight accessor or a plain buffer view (numComponents
// 1, width 1, strideBytes 0 degenerates to offset + length <= regionLength).
API int gltfBounds(uint32_t width, uint32_t numComponents, uint32_t count,
                   uint32_t byteOffset, uint32_t strideBytes,
                   uint32_t regionLength) {
  return gltf::accessorBounds(width, numComponents, count, byteOffset,
                              strideBytes, regionLength);
}
API int gltfAccessor(const uint8_t *bin, uint32_t binLength,
                     uint32_t componentType, uint32_t numComponents,
                     uint32_t count, uint32_t hasBase, uint32_t dataOffset,
                     uint32_t strideBytes, uint32_t normalized,
                     uint32_t sparseCount, uint32_t sparseIndexComponentType,
                     uint32_t sparseIndexOffset, uint32_t sparseValueOffset,
                     float *out) {
  return gltf::decodeAccessor(bin, binLength, componentType, numComponents,
                              count, hasBase, dataOffset, strideBytes,
                              normalized, sparseCount, sparseIndexComponentType,
                              sparseIndexOffset, sparseValueOffset, out);
}
#ifndef __EMSCRIPTEN__
// Draco (KHR_draco_mesh_compression), native apps only: one mesh open at a
// time, matching draco.js's open/read-every-attribute/close call sequence.
// Not compiled for the browser: cpp/draco-web.cpp gives it its own build
// instead, fetched only when a file actually uses Draco.
API uint32_t dracoOpen(const uint8_t *data, uint32_t length) {
  return cpp3::draco::dracoOpen(data, length);
}
API uint32_t dracoFaceCount() { return cpp3::draco::dracoFaceCount(); }
API int dracoAttribute(uint32_t uniqueId, uint32_t size, float *out) {
  return cpp3::draco::dracoAttribute(uniqueId, size, out);
}
API int dracoNamedAttribute(int type) {
  return cpp3::draco::dracoNamedAttribute(type);
}
API int dracoAttributeSize(uint32_t id) {
  return cpp3::draco::dracoAttributeSize(id);
}
API int dracoReadAttribute(uint32_t id, uint32_t size, uint32_t type, void *out) {
  return cpp3::draco::dracoReadAttribute(id, size, type, out);
}
API int dracoIndices(uint32_t *out) { return cpp3::draco::dracoIndices(out); }
API void dracoClose() { cpp3::draco::dracoClose(); }
#endif
// prefilterPlan/prefilterEquirect moved to environment.hpp: that header now
// needs Call/owned/the API macro from backend.hpp, included at its tail
// instead of from here, to avoid a circular include.

// HDRLoader: `bytes` is everything in the file after its ASCII header
// (parsed in JS - see hdr.hpp), `out` is w*h RGBA texels already sized for
// `half` (Uint16Array backing) or not (Float32Array backing).
API bool hdrDecode(const uint8_t *bytes, uint32_t length, int w, int h,
                   bool half, void *out) {
  return hdr::decodePixels(bytes, length, w, h, half, out);
}

// EXRLoader: `bytes` is the whole file (its header, unlike HDR's, is binary
// and attacker-sized throughout, so it's all parsed in C++ - see exr.hpp).
// exrHeader fills out[3] = {width, height, compression} without touching
// pixel data, so the loader can allocate and report an unsupported
// compression scheme by name before ever calling exrDecode.
API bool exrHeader(const uint8_t *bytes, uint32_t length, int32_t *out) {
  exr::Header h;
  if (!exr::readHeader(bytes, length, h))
    return false;
  out[0] = h.maxX - h.minX + 1;
  out[1] = h.maxY - h.minY + 1;
  out[2] = h.compression;
  return true;
}
API bool exrDecode(const uint8_t *bytes, uint32_t length, bool half,
                   void *out) {
  exr::Header h;
  if (!exr::readHeader(bytes, length, h) || h.compression != 0)
    return false;
  const int32_t w = h.maxX - h.minX + 1, height = h.maxY - h.minY + 1;
  std::vector<float> floats(size_t(w) * size_t(height) * 4);
  if (!exr::decode(bytes, length, h, floats.data()))
    return false;
  if (half) {
    uint16_t *dst = static_cast<uint16_t *>(out);
    for (size_t i = 0; i < floats.size(); ++i)
      dst[i] = hdr::floatToHalf(std::min(floats[i], 65504.0f));
  } else
    std::memcpy(out, floats.data(), floats.size() * sizeof(float));
  return true;
}

// STLLoader: `bytes` is the file's facet records only (offset 84 onward,
// after the header and face count already read in JS - see stl.hpp).
// positions/normals are each faces*9 floats.
API bool stlDecodeBinary(const uint8_t *bytes, uint32_t length,
                         uint32_t faces, const float *palette, float *positions,
                         float *normals, float *colors) {
  return stl::decodeBinary(bytes, length, faces, palette, positions, normals, colors);
}

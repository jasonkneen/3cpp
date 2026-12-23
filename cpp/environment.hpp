// Image-based lighting: the CPU prefilter fallback (port of the loop that
// lived in src/resources.js) and the radiance atlas lookup GLSL that the
// shader generator (src/materials.js, moving to the shaders agent's
// cpp/shaders.hpp) splices into a material when it reads scene.environment.
// The GPU atlas filter (src/environment.js `radiance()`) still runs in
// JavaScript; it moves here once it can draw through the shared backend
// ops the frame agent is building (see the SendMessage on this).
#pragma once
#include "shapes.hpp" // for cpp3::pi - not M_PI, which MSVC lacks by default
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace cpp3 {

// Shared with the material shader generator: declares radianceMap and
// radianceInfo and looks a direction up in the atlas radiance() builds.
// `faces 0..2` sit in the lower row of a level, `3..5` above it.
inline constexpr const char *radiancePars =
    "uniform highp sampler2D radianceMap;\n"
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

} // namespace cpp3

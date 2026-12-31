#pragma once
#include "scene.hpp"
#include <limits>
#include <map>
// Work over whole geometries, skeletons and clips, shared by every backend.
namespace cpp3 {
// A matrix that has no inverse is left as it is.
inline void invert(double *out, const double *a) {
  const double b00 = a[0] * a[5] - a[1] * a[4], b01 = a[0] * a[6] - a[2] * a[4],
               b02 = a[0] * a[7] - a[3] * a[4], b03 = a[1] * a[6] - a[2] * a[5],
               b04 = a[1] * a[7] - a[3] * a[5], b05 = a[2] * a[7] - a[3] * a[6],
               b06 = a[8] * a[13] - a[9] * a[12],
               b07 = a[8] * a[14] - a[10] * a[12],
               b08 = a[8] * a[15] - a[11] * a[12],
               b09 = a[9] * a[14] - a[10] * a[13],
               b10 = a[9] * a[15] - a[11] * a[13],
               b11 = a[10] * a[15] - a[11] * a[14];
  const double det =
      b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) {
    std::copy_n(a, 16, out);
    return;
  }
  const double all[16] = {a[5] * b11 - a[6] * b10 + a[7] * b09,
                          a[2] * b10 - a[1] * b11 - a[3] * b09,
                          a[13] * b05 - a[14] * b04 + a[15] * b03,
                          a[10] * b04 - a[9] * b05 - a[11] * b03,
                          a[6] * b08 - a[4] * b11 - a[7] * b07,
                          a[0] * b11 - a[2] * b08 + a[3] * b07,
                          a[14] * b02 - a[12] * b05 - a[15] * b01,
                          a[8] * b05 - a[10] * b02 + a[11] * b01,
                          a[4] * b10 - a[5] * b08 + a[7] * b06,
                          a[1] * b08 - a[0] * b10 - a[3] * b06,
                          a[12] * b04 - a[13] * b02 + a[15] * b00,
                          a[9] * b02 - a[8] * b04 - a[11] * b00,
                          a[5] * b07 - a[4] * b09 - a[6] * b06,
                          a[0] * b09 - a[1] * b07 + a[2] * b06,
                          a[13] * b01 - a[12] * b03 - a[14] * b00,
                          a[8] * b03 - a[9] * b01 + a[10] * b00};
  for (int i = 0; i < 16; ++i)
    out[i] = all[i] * (1 / det);
}
inline void movePoint(double *out, const double *m, const double *p) {
  const double x = p[0], y = p[1], z = p[2];
  double w = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (!w)
    w = 1;
  for (int i = 0; i < 3; ++i)
    out[i] = (m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]) / w;
}
inline void unit(double *v) {
  const double length = std::hypot(v[0], v[1], v[2]);
  if (length > 0)
    for (int i = 0; i < 3; ++i)
      v[i] /= length;
}
inline void subtract(double *out, const double *a, const double *b) {
  for (int i = 0; i < 3; ++i)
    out[i] = a[i] - b[i];
}

// The corners, then the centre and radius of a sphere about the same middle.
// One bad number makes the whole result bad, rather than being skipped.
inline void bounds(const double *p, unsigned n, double *out) {
  for (int k = 0; k < 3; ++k) {
    double low = std::numeric_limits<double>::infinity(), high = -low;
    for (unsigned i = 0; i < n; ++i) {
      const double v = p[3 * i + k];
      if (std::isnan(v) || v < low)
        low = v;
      if (std::isnan(v) || v > high)
        high = v;
      if (std::isnan(v))
        break;
    }
    out[k] = low;
    out[3 + k] = high;
    out[6 + k] = (low + high) * .5;
  }
  double radius = 0;
  for (unsigned i = 0; i < n; ++i) {
    double d[3];
    subtract(d, p + 3 * i, out + 6);
    const double length = std::hypot(d[0], d[1], d[2]);
    if (std::isnan(length) || length > radius)
      radius = length;
    if (std::isnan(length))
      break;
  }
  out[9] = radius;
}
inline bool normals(const double *p, unsigned n, const unsigned *index,
                    unsigned count, float *out) {
  std::fill_n(out, 3 * n, 0.f);
  for (unsigned i = 0; i + 2 < count; i += 3) {
    unsigned at[3];
    for (unsigned j = 0; j < 3; ++j)
      if ((at[j] = index ? index[i + j] : i + j) >= n)
        return false;
    double u[3], v[3], normal[3];
    subtract(u, p + 3 * at[1], p + 3 * at[0]);
    subtract(v, p + 3 * at[2], p + 3 * at[0]);
    cross(normal, u, v);
    for (unsigned j : at)
      for (int k = 0; k < 3; ++k)
        out[3 * j + k] += normal[k];
  }
  for (unsigned i = 0; i < n; ++i) {
    double v[3] = {out[3 * i], out[3 * i + 1], out[3 * i + 2]};
    unit(v);
    std::copy_n(v, 3, out + 3 * i);
  }
  return true;
}
// Normals are optional and keep their length of one.
inline void transform(const double *p, const double *normal, unsigned n,
                      const double *m, double *outP, double *outN) {
  double nm[9];
  normalMatrix(nm, m);
  for (unsigned i = 0; i < 3 * n; i += 3) {
    movePoint(outP + i, m, p + i);
    if (!normal)
      continue;
    const double *v = normal + i;
    for (int k = 0; k < 3; ++k)
      outN[i + k] = nm[k] * v[0] + nm[3 + k] * v[1] + nm[6 + k] * v[2];
    unit(outN + i);
  }
}

// Where each bone takes a vertex, in the skinned object's own space.
// The matrices are the object's inverse and its bind matrix, then each bone's
// world matrix and inverse bind matrix.
inline void palette(const double *matrices, unsigned n, float *out) {
  for (unsigned i = 0; i < n; ++i) {
    const double *bone = matrices + 32 * (i + 1);
    double a[16], b[16];
    multiply(a, matrices, bone);
    multiply(b, a, bone + 16);
    multiply(a, b, matrices + 16);
    std::copy_n(a, 16, out + 16 * i);
  }
}
struct Planes {
  unsigned n;
  const float *position, *normal, *color, *uv, *distance;
  const unsigned *index;
  unsigned count;
  bool wire, loop;
  const unsigned *joints;
  const float *weights, *palette;
  unsigned bones;
};
// Interleaves a geometry's attributes, posed by its skeleton if it has one.
// Returns how many indices there are, -1 for one outside the vertices or -2
// for a joint outside the skeleton.
inline int pack(const Planes &g, Vertex *vertices, unsigned *indices) {
  for (unsigned i = 0; i < g.n; ++i) {
    auto &v = vertices[i];
    for (unsigned j = 0; j < 3; ++j) {
      v.xyz[j] = g.position[3 * i + j];
      v.normal[j] = g.normal ? g.normal[3 * i + j] : j == 2;
      v.rgb[j] = g.color ? g.color[3 * i + j] : 1.f;
    }
    if (g.palette) {
      float point[3] = {}, direction[3] = {};
      for (unsigned k = 0; k < 4; ++k) {
        const unsigned joint = g.joints[4 * i + k];
        const float weight = g.weights[4 * i + k];
        if (!weight)
          continue;
        if (joint >= g.bones)
          return -2;
        const auto *m = g.palette + 16 * joint;
        for (unsigned j = 0; j < 3; ++j) {
          point[j] += weight * (m[j] * v.xyz[0] + m[4 + j] * v.xyz[1] +
                                m[8 + j] * v.xyz[2] + m[12 + j]);
          direction[j] +=
              weight * (m[j] * v.normal[0] + m[4 + j] * v.normal[1] +
                        m[8 + j] * v.normal[2]);
        }
      }
      std::copy_n(point, 3, v.xyz);
      std::copy_n(direction, 3, v.normal);
    }
    v.uv[0] = g.distance ? g.distance[i] : g.uv ? g.uv[2 * i] : 0.f;
    v.uv[1] = g.uv ? g.uv[2 * i + 1] : 0.f;
  }
  const auto at = [&](unsigned i) { return g.index ? g.index[i] : i; };
  int size = 0;
  for (unsigned i = 0; i < g.count; ++i) {
    const unsigned a = at(i);
    if (a >= g.n)
      return -1;
    if (!g.wire)
      indices[size++] = a;
    else if (i % 3 == 2)
      for (unsigned j : {at(i - 2), at(i - 1), at(i - 1), a, a, at(i - 2)})
        indices[size++] = j;
  }
  if (g.loop && !g.wire && g.count)
    indices[size++] = indices[0];
  return size;
}

// Named nearest/farthest, not near/far: those are legacy macros windows.h
// defines (pulled in transitively by EGL's eglplatform.h on that target),
// which would otherwise clobber these field names at the preprocessor level.
struct Aim {
  double origin[3], direction[3], nearest, farthest;
};
struct Hit {
  double distance, point[3], normal[3], a, b, c, face, copy;
};
// A ray, and the object it may strike with the box around its geometry.
struct Target {
  Aim aim;
  double world[16], box[6];
};
static_assert(sizeof(Target) == 30 * 8 && sizeof(Hit) == 12 * 8);
inline std::vector<Hit> hits;
// Takes a ray into an object's own space, or that of one of its copies.
inline Aim aimAt(const Aim &aim, const double *world, const double *copies,
                 unsigned copy, double *m) {
  Aim local = aim;
  double back[16];
  if (copies)
    multiply(m, world, copies + 16 * copy);
  else
    std::copy_n(world, 16, m);
  invert(back, m);
  movePoint(local.origin, back, aim.origin);
  for (int k = 0; k < 3; ++k)
    local.direction[k] = back[k] * aim.direction[0] +
                         back[4 + k] * aim.direction[1] +
                         back[8 + k] * aim.direction[2];
  unit(local.direction);
  return local;
}
inline bool meets(const Aim &ray, const double *box) {
  double low = -std::numeric_limits<double>::infinity(), high = -low;
  for (int k = 0; k < 3; ++k) {
    const double d = ray.direction[k], o = ray.origin[k];
    if (!d) {
      if (o < box[k] || o > box[3 + k])
        return false;
      continue;
    }
    const double a = (box[k] - o) / d, z = (box[3 + k] - o) / d;
    low = std::max(low, std::min(a, z));
    high = std::min(high, std::max(a, z));
  }
  return !(high < std::max(0., low));
}
// Whether a ray meets the box around an object or around any of its copies.
inline bool reach(const Target &target, const double *copies, unsigned count) {
  double m[16];
  for (unsigned i = 0; i < count; ++i)
    if (meets(aimAt(target.aim, target.world, copies, i, m), target.box))
      return true;
  return false;
}
// Finds every triangle a ray passes through and keeps them for `struck`.
// The side is as materials number it: 0 front, 1 back, 2 both.
inline unsigned strike(const Target &target, const double *copies,
                       unsigned count, const double *p, unsigned n,
                       const unsigned *index, unsigned first, unsigned last,
                       unsigned side) {
  const Aim &aim = target.aim;
  hits.clear();
  for (unsigned copy = 0; copy < count; ++copy) {
    double m[16];
    const Aim ray = aimAt(aim, target.world, copies, copy, m);
    if (!meets(ray, target.box))
      continue;
    for (unsigned i = first; i + 2 < last; i += 3) {
      unsigned at[3];
      for (unsigned j = 0; j < 3; ++j)
        at[j] = index ? index[i + j] : i + j;
      if (at[0] >= n || at[1] >= n || at[2] >= n)
        continue;
      const double *a = p + 3 * at[0], *b = p + 3 * at[1], *c = p + 3 * at[2];
      if (side == 1)
        std::swap(a, c);
      double e[3], f[3], g[3], s[3], q[3];
      subtract(e, b, a);
      subtract(f, c, a);
      cross(g, ray.direction, f);
      const double det = dot(e, g);
      if (side == 2 ? !det : det <= 0)
        continue;
      subtract(s, ray.origin, a);
      const double u = dot(s, g) / det;
      if (u < 0 || u > 1)
        continue;
      cross(q, s, e);
      const double v = dot(ray.direction, q) / det;
      if (v < 0 || u + v > 1)
        continue;
      const double t = dot(f, q) / det;
      if (!(t >= 0))
        continue;
      Hit hit;
      for (int k = 0; k < 3; ++k)
        hit.point[k] = ray.origin[k] + ray.direction[k] * t;
      movePoint(hit.point, m, hit.point);
      subtract(s, hit.point, aim.origin);
      hit.distance = std::hypot(s[0], s[1], s[2]);
      if (!(hit.distance >= aim.nearest && hit.distance <= aim.farthest))
        continue;
      // The way the triangle was wound, whichever side was struck.
      cross(hit.normal, side == 1 ? f : e, side == 1 ? e : f);
      unit(hit.normal);
      hit.a = at[0];
      hit.b = at[1];
      hit.c = at[2];
      hit.face = i / 3.;
      hit.copy = copy;
      hits.push_back(hit);
    }
  }
  return hits.size();
}
inline void struck(Hit *out) { std::copy(hits.begin(), hits.end(), out); }

struct Track {
  unsigned keys, width, kind;
};
enum { Linear, Step, Turn, Bezier };
// Bezier payloads append two (time, value) tangent pairs per component.
// This keeps the track descriptor and the result stride unchanged.
inline size_t trackSize(const Track &track) {
  return size_t(track.keys) * track.width * (track.kind == Bezier ? 5 : 1);
}
struct Clip {
  std::vector<double> times, values;
  std::vector<Track> tracks;
};
inline std::map<unsigned, Clip> clips;
inline unsigned keepClip(const double *times, const double *values,
                         const Track *tracks, unsigned count) {
  static unsigned serial = 0;
  size_t keys = 0, size = 0;
  for (unsigned i = 0; i < count; ++i) {
    keys += tracks[i].keys;
    size += trackSize(tracks[i]);
  }
  clips[++serial] = {{times, times + keys},
                     {values, values + size},
                     {tracks, tracks + count}};
  return serial;
}
inline void slerp(double *out, const double *a, const double *b, double t) {
  double cosine = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3],
         sign = 1, from = 1 - t, to = t;
  if (cosine < 0) {
    cosine = -cosine;
    sign = -1;
  }
  if (1 - cosine > 1e-6) {
    const double angle = std::acos(cosine), sine = std::sin(angle);
    from = std::sin((1 - t) * angle) / sine;
    to = std::sin(t * angle) / sine;
  }
  for (int i = 0; i < 4; ++i)
    out[i] = from * a[i] + to * sign * b[i];
}
inline double cubicValue(double u, double a, double b, double c, double d) {
  const double v = 1-u;
  return v*v*v*a + 3*u*v*v*b + 3*u*u*v*c + u*u*u*d;
}
inline double bezierParameter(double time, double begin, double left,
                              double right, double end, double u) {
  for (int i=0; i<8; ++i) {
    const double error = cubicValue(u,begin,left,right,end)-time;
    if (std::abs(error)<1e-10) break;
    const double v = 1-u;
    const double derivative = 3*(v*v*(left-begin) + 2*u*v*(right-left) + u*u*(end-right));
    if (std::abs(derivative)<1e-10) break;
    u = std::clamp(u-error/derivative,0.,1.);
  }
  return u;
}
// Writes the value of every track at one moment, one after another.
inline void sampleClip(unsigned id, double time, double *out) {
  const auto &clip = clips.at(id);
  const double *times = clip.times.data(), *values = clip.values.data();
  for (const auto &track : clip.tracks) {
    const auto [keys, width, kind] = track;
    const auto after = std::upper_bound(times, times + keys, time) - times;
    const unsigned i = after ? after - 1 : 0;
    const double *a = values + size_t(i) * width, *b = a + width;
    if (kind == Step || i + 1 == keys || time <= times[i])
      std::copy_n(a, width, out);
    else {
      const double t = (time - times[i]) / (times[i + 1] - times[i]);
      if (kind == Turn)
        slerp(out, a, b, t);
      else if (kind == Bezier) {
        const size_t count = size_t(keys)*width;
        const double *in = values+count+2*size_t(i+1)*width;
        const double *outgoing = values+3*count+2*size_t(i)*width;
        for (unsigned j=0; j<width; ++j) {
          const double u = bezierParameter(time,times[i],outgoing[j*2],in[j*2],times[i+1],t);
          out[j] = cubicValue(u,a[j],outgoing[j*2+1],in[j*2+1],b[j]);
        }
      } else
        for (unsigned j = 0; j < width; ++j)
          out[j] = a[j] + (b[j] - a[j]) * t;
    }
    out += width;
    times += keys;
    values += trackSize(track);
  }
}
inline void dropClip(unsigned id) { clips.erase(id); }
} // namespace cpp3

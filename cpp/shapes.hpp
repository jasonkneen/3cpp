#pragma once
#include "earcut.hpp"
#include "maths.hpp"
#include <algorithm>
#include <array>
#include <string>
#include <unordered_map>
// The ready-made shapes. Every one lists its vertices row by row.
namespace cpp3 {
constexpr double pi = 3.14159265358979323846, tau = 2 * pi;
// A count given as a number. Anything below zero, or not a number, is none.
inline unsigned whole(double x) { return x > 0 ? unsigned(x) : 0; }
struct V3 {
  double x = 0, y = 0, z = 0;
  V3 operator+(V3 b) const { return {x + b.x, y + b.y, z + b.z}; }
  V3 operator-(V3 b) const { return {x - b.x, y - b.y, z - b.z}; }
  V3 operator*(double s) const { return {x * s, y * s, z * s}; }
};
inline double dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline V3 cross(V3 a, V3 b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
inline V3 unit(V3 v) {
  const double length = std::hypot(v.x, v.y, v.z);
  return length ? V3{v.x / length, v.y / length, v.z / length} : v;
}
struct Shape {
  std::vector<float> position, normal, uv;
  std::vector<unsigned> index, groups;
  unsigned count() const { return position.size() / 3; }
  void add(V3 p, V3 n, double u, double v) {
    for (double x : {p.x, p.y, p.z})
      position.push_back(x);
    for (double x : {n.x, n.y, n.z})
      normal.push_back(x);
    uv.push_back(u);
    uv.push_back(v);
  }
  void face(unsigned a, unsigned b, unsigned c) {
    index.insert(index.end(), {a, b, c});
  }
  void group(unsigned start, unsigned end) {
    groups.insert(groups.end(), {start, end - start});
  }
  // Flat shading, for shapes that share no vertices between faces.
  void flatten() {
    const std::vector<double> p(position.begin(), position.end());
    normals(p.data(), count(), nullptr, count(), normal.data());
  }
};
enum class Kind {
  Plane,
  Box,
  Rounded,
  Cylinder,
  Lathe,
  Capsule,
  Sphere,
  Torus,
  Knot,
  Circle,
  Ring,
  Solid,
  Extrude,
  Tube,
  Flat,
  Triangulate
};

inline void plane(Shape &s, double w, double h, unsigned cols, unsigned rows) {
  for (unsigned y = 0; y <= rows; ++y)
    for (unsigned x = 0; x <= cols; ++x) {
      const double u = double(x) / cols, v = double(y) / rows;
      s.add({w * (u - .5), h * (.5 - v), 0}, {0, 0, 1}, u, 1 - v);
      if (x < cols && y < rows) {
        const unsigned a = y * (cols + 1) + x, b = a + cols + 1;
        s.face(a, b, a + 1);
        s.face(b, b + 1, a + 1);
      }
    }
}
// Face order, axes and UV directions follow Three so textures and
// tangent-dependent shading land the same way on every side.
inline void box(Shape &s, const double *size, const double *steps) {
  static constexpr struct {
    int u, v, axis, udir, vdir, out;
  } sides[] = {{2, 1, 0, -1, -1, 1}, {2, 1, 0, 1, -1, -1},
               {0, 2, 1, 1, 1, 1},   {0, 2, 1, 1, -1, -1},
               {0, 1, 2, 1, -1, 1},  {0, 1, 2, -1, -1, -1}};
  for (const auto &side : sides) {
    const unsigned first = s.count(), start = s.index.size(),
                   gx = whole(steps[side.u]),
                   gy = whole(steps[side.v]);
    const double depth = side.out * size[side.axis];
    for (unsigned y = 0; y <= gy; ++y)
      for (unsigned x = 0; x <= gx; ++x) {
        double p[3], n[3] = {};
        p[side.u] = (double(x) / gx - .5) * size[side.u] * side.udir;
        p[side.v] = (double(y) / gy - .5) * size[side.v] * side.vdir;
        p[side.axis] = depth / 2;
        n[side.axis] = depth > 0 ? 1 : -1;
        s.add({p[0], p[1], p[2]}, {n[0], n[1], n[2]}, double(x) / gx,
              1 - double(y) / gy);
      }
    for (unsigned y = 0; y < gy; ++y)
      for (unsigned x = 0; x < gx; ++x) {
        const unsigned a = first + x + (gx + 1) * y, b = a + gx + 1;
        s.face(a, b, a + 1);
        s.face(b, b + 1, a + 1);
      }
    s.group(start, s.index.size());
  }
}
inline double sign(double x) { return (x > 0) - (x < 0); }
inline void rounded(Shape &s, const double *size, double r, unsigned steps) {
  for (int axis = 0; axis < 3; ++axis)
    for (int way : {1, -1}) {
      const unsigned start = s.index.size();
      for (unsigned y = 0; y <= steps; ++y)
        for (unsigned x = 0; x <= steps; ++x) {
          const double u = double(x) / steps, v = double(y) / steps;
          const unsigned a = s.count();
          double normal[3], p[3], n[3];
          normal[axis] = way;
          normal[(axis + 1) % 3] = way * (2 * u - 1);
          normal[(axis + 2) % 3] = 2 * v - 1;
          for (int j = 0; j < 3; ++j)
            n[j] = sign(normal[j]) *
                   std::max(0., std::abs(normal[j]) - 1. / steps);
          unit(n);
          for (int j = 0; j < 3; ++j) {
            p[j] = r ? sign(normal[j]) * (size[j] / 2 - r) + r * n[j]
                     : normal[j] * size[j] / 2;
            if (!r)
              n[j] = j == axis ? way : 0;
          }
          s.add({p[0], p[1], p[2]}, {n[0], n[1], n[2]}, u, v);
          if (x < steps && y < steps) {
            s.face(a, a + 1, a + steps + 1);
            s.face(a + 1, a + steps + 2, a + steps + 1);
          }
        }
      s.group(start, s.index.size());
    }
}
inline void cylinder(Shape &s, double top, double bottom, double h,
                     unsigned segments, unsigned rows, bool open,
                     double thetaStart, double thetaLength) {
  const unsigned base = s.count();
  for (unsigned y = 0; y <= rows; ++y)
    for (unsigned x = 0; x <= segments; ++x) {
      const double u = double(x) / segments, v = double(y) / rows,
                   theta = thetaStart + u * thetaLength,
                   sine = std::sin(theta), cosine = std::cos(theta),
                   r = top + (bottom - top) * v;
      s.add({r * sine, (.5 - v) * h, r * cosine},
            unit(V3{sine, (bottom - top) / h, cosine}), u, 1 - v);
    }
  // Three builds the torso's faces with x outer, y inner -- the opposite
  // nesting from the vertex loop above -- so the index order matches it too.
  for (unsigned x = 0; x < segments; ++x)
    for (unsigned y = 0; y < rows; ++y) {
      const unsigned i = base + y * (segments + 1) + x, j = i + segments + 1;
      if (top || y)
        s.face(i, j, i + 1);
      if (bottom || y + 1 < rows)
        s.face(j, j + 1, i + 1);
    }
  s.group(0, s.index.size());
  for (int way : {1, -1}) {
    const double r = way > 0 ? top : bottom;
    if (open || !r) {
      // An empty group, so the other cap keeps its own material.
      s.group(0, 0);
      continue;
    }
    const unsigned start = s.index.size(), center = s.count();
    // Three keeps one centre vertex per face/segment, since each needs its
    // own UV, rather than sharing a single hub vertex.
    for (unsigned i = 0; i < segments; ++i)
      s.add({0, way * h / 2, 0}, {0, double(way), 0}, .5, .5);
    const unsigned ring = s.count();
    for (unsigned i = 0; i <= segments; ++i) {
      const double t = thetaStart + double(i) / segments * thetaLength,
                   sine = std::sin(t), cosine = std::cos(t);
      s.add({r * sine, way * h / 2, r * cosine}, {0, double(way), 0},
            .5 + .5 * cosine, .5 + .5 * way * sine);
    }
    for (unsigned x = 0; x < segments; ++x) {
      const unsigned c = center + x, i = ring + x;
      if (way > 0)
        s.face(i, i + 1, c);
      else
        s.face(i + 1, i, c);
    }
    s.group(start, s.index.size());
  }
}
// Turns a profile, given as x and y pairs, about the y axis.
inline void lathe(Shape &s, unsigned segments, double phiStart,
                  double phiLength, const double *profile, unsigned length) {
  const auto slope = [&](unsigned j) {
    const double *a = profile + 2 * j;
    return V3{a[3] - a[1], a[0] - a[2], 0};
  };
  for (unsigned i = 0; i <= segments; ++i)
    for (unsigned j = 0; j < length; ++j) {
      const double phi = phiStart + double(i) / segments * phiLength,
                   sine = std::sin(phi), cosine = std::cos(phi),
                   x = profile[2 * j], y = profile[2 * j + 1];
      V3 m;
      if (j)
        m = m + slope(j - 1);
      if (j + 1 < length)
        m = m + slope(j);
      m = unit(m);
      s.add({sine * x, y, cosine * x}, {sine * m.x, m.y, cosine * m.x},
            double(i) / segments, double(j) / (length - 1.));
      const unsigned k = i * length + j;
      if (i < segments && j + 1 < length) {
        s.face(k, k + length, k + 1);
        s.face(k + length + 1, k + 1, k + length);
      }
    }
}
inline void capsule(Shape &s, double r, double h, unsigned cap,
                    unsigned segments, unsigned rows) {
  const double half = h / 2, capArc = pi / 2 * r, totalArc = 2 * capArc + h;
  const unsigned rings = cap * 2 + rows;
  for (unsigned iy = 0; iy <= rings; ++iy) {
    double y, radius, normalY, arc;
    if (iy <= cap) {
      const double t = double(iy) / cap, angle = t * pi / 2;
      y = -half - r * std::cos(angle);
      radius = r * std::sin(angle);
      normalY = -r * std::cos(angle);
      arc = t * capArc;
    } else if (iy <= cap + rows) {
      const double t = double(iy - cap) / rows;
      y = -half + t * h;
      radius = r;
      normalY = 0;
      arc = capArc + t * h;
    } else {
      const double t = double(iy - cap - rows) / cap, angle = t * pi / 2;
      y = half + r * std::sin(angle);
      radius = r * std::cos(angle);
      normalY = r * std::sin(angle);
      arc = capArc + h + t * capArc;
    }
    const double v = std::max(0., std::min(1., arc / totalArc));
    double uOffset = 0;
    if (iy == 0)
      uOffset = -.5 / segments;
    else if (iy == rings)
      uOffset = .5 / segments;
    for (unsigned ix = 0; ix <= segments; ++ix) {
      const double u = double(ix) / segments, theta = u * tau,
                   sine = std::sin(theta), cosine = std::cos(theta);
      s.add({-radius * cosine, y, radius * sine},
            unit(V3{-radius * cosine, normalY, radius * sine}), u + uOffset,
            v);
    }
    if (iy > 0) {
      const unsigned prev = (iy - 1) * (segments + 1);
      for (unsigned ix = 0; ix < segments; ++ix) {
        const unsigned i1 = prev + ix, i2 = prev + ix + 1,
                       i3 = iy * (segments + 1) + ix, i4 = i3 + 1;
        s.face(i1, i2, i3);
        s.face(i2, i4, i3);
      }
    }
  }
}
inline void sphere(Shape &s, double r, unsigned w, unsigned h, double phiStart,
                   double phiLength, double thetaStart, double thetaLength) {
  const double thetaEnd = std::min(thetaStart + thetaLength, pi);
  for (unsigned y = 0; y <= h; ++y) {
    // sin/cos of the same angle are a unit vector by construction, so the
    // direction below is already unit length -- the normal reuses it
    // directly instead of normalizing the scaled position back down.
    const double v = double(y) / h, theta = thetaStart + v * thetaLength,
                 cosTheta = std::cos(theta), ring = std::sin(theta);
    double uOffset = 0;
    if (y == 0 && thetaStart == 0)
      uOffset = .5 / w;
    else if (y == h && thetaEnd == pi)
      uOffset = -.5 / w;
    for (unsigned x = 0; x <= w; ++x) {
      const double u = double(x) / w, phi = phiStart + u * phiLength;
      const V3 d{-ring * std::cos(phi), cosTheta, ring * std::sin(phi)};
      s.add(d * r, d, u + uOffset, 1 - v);
      const unsigned i = y * (w + 1) + x, j = i + w + 1;
      if (x < w && y < h) {
        if (y != 0 || thetaStart > 0)
          s.face(i + 1, i, j + 1);
        if (y + 1 != h || thetaEnd < pi)
          s.face(i, j, j + 1);
      }
    }
  }
}
inline void torus(Shape &s, double r, double t, unsigned rows, unsigned cols,
                  double arc, double thetaStart, double thetaLength) {
  for (unsigned j = 0; j <= rows; ++j)
    for (unsigned i = 0; i <= cols; ++i) {
      const double u = double(i) / cols * arc,
                   b = thetaStart + double(j) / rows * thetaLength,
                   sine = std::sin(u), cosine = std::cos(u),
                   cosB = std::cos(b), sinB = std::sin(b);
      const unsigned k = j * (cols + 1) + i;
      const V3 p{cosine * (r + t * cosB), sine * (r + t * cosB), t * sinB};
      // cosine/sine and cosB/sinB are each already unit length, so this
      // direction is too (see sphere's note above).
      const V3 d{cosine * cosB, sine * cosB, sinB};
      s.add(p, d, double(i) / cols, double(j) / rows);
      if (i < cols && j < rows) {
        s.face(k + cols + 1, k, k + cols + 2);
        s.face(k, k + 1, k + cols + 2);
      }
    }
}
inline void knot(Shape &s, double r, double t, unsigned cols, unsigned rows,
                 double p, double q) {
  const auto path = [&](double a) {
    const double b = q * a / p, h = r * (1 + .5 * std::cos(b));
    return V3{h * std::cos(a), h * std::sin(a), .5 * r * std::sin(b)};
  };
  for (unsigned i = 0; i <= cols; ++i) {
    const double a = tau * p * i / cols;
    const V3 center = path(a), next = path(a + .01), tangent = next - center,
             binormal = unit(cross(tangent, next + center)),
             normal = unit(cross(binormal, tangent));
    for (unsigned j = 0; j <= rows; ++j) {
      const double b = tau * j / rows;
      const V3 out = normal * -std::cos(b) + binormal * std::sin(b);
      const unsigned k = i * (rows + 1) + j;
      s.add(center + out * t, out, double(i) / cols, double(j) / rows);
      if (i < cols && j < rows) {
        s.face(k, k + rows + 1, k + 1);
        s.face(k + rows + 1, k + rows + 2, k + 1);
      }
    }
  }
}
inline void circle(Shape &s, double r, unsigned segments, double start,
                   double span) {
  s.add({}, {0, 0, 1}, .5, .5);
  for (unsigned i = 0; i <= segments; ++i) {
    const double t = start + span * i / segments, x = std::cos(t),
                 y = std::sin(t);
    s.add({r * x, r * y, 0}, {0, 0, 1}, .5 + x / 2, .5 + y / 2);
    if (i)
      s.face(i, i + 1, 0);
  }
}
inline void ring(Shape &s, double inner, double outer, unsigned segments,
                 unsigned rows, double start, double span) {
  for (unsigned j = 0; j <= rows; ++j)
    for (unsigned i = 0; i <= segments; ++i) {
      const double r = inner + (outer - inner) * j / rows,
                   t = start + span * i / segments, x = r * std::cos(t),
                   y = r * std::sin(t);
      const unsigned k = s.count(), b = k + segments + 1;
      s.add({x, y, 0}, {0, 0, 1}, .5 + x / (outer * 2), .5 + y / (outer * 2));
      if (i < segments && j < rows) {
        s.face(k, b, k + 1);
        s.face(b, b + 1, k + 1);
      }
    }
}
// A regular solid named by its number of faces, with three's own vertex and
// triangle tables and subdivision algorithm (PolyhedronGeometry), so the
// vertex order and UVs agree with it exactly, not only the overall shape.
inline V3 lerp(V3 a, V3 b, double t) { return a + (b - a) * t; }
inline void solid(Shape &s, unsigned faces, double r, unsigned detail) {
  const double phi = (1 + std::sqrt(5)) / 2, t = phi, R = 1 / phi;
  std::vector<V3> verts;
  std::vector<unsigned> idx;
  if (faces == 4) {
    verts = {{1, 1, 1}, {-1, -1, 1}, {-1, 1, -1}, {1, -1, -1}};
    idx = {2, 1, 0, 0, 3, 2, 1, 3, 0, 2, 3, 1};
  } else if (faces == 8) {
    verts = {{1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}};
    idx = {0, 2, 4, 0, 4, 3, 0, 3, 5, 0, 5, 2,
           1, 2, 5, 1, 5, 3, 1, 3, 4, 1, 4, 2};
  } else if (faces == 20) {
    verts = {{-1, t, 0}, {1, t, 0},   {-1, -t, 0}, {1, -t, 0}, {0, -1, t},
             {0, 1, t},  {0, -1, -t}, {0, 1, -t},  {t, 0, -1}, {t, 0, 1},
             {-t, 0, -1}, {-t, 0, 1}};
    idx = {0, 11, 5, 0, 5, 1,  0, 1, 7,  0, 7, 10, 0, 10, 11, 1, 5, 9,
           5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4,  3, 4, 2,
           3, 2, 6,  3, 6, 8,  3, 8, 9,  4, 9, 5,  2, 4, 11, 6, 2, 10,
           8, 6, 7,  9, 8, 1};
  } else {
    verts = {{-1, -1, -1}, {-1, -1, 1}, {-1, 1, -1}, {-1, 1, 1},
             {1, -1, -1},  {1, -1, 1},  {1, 1, -1},  {1, 1, 1},
             {0, -R, -t},  {0, -R, t},  {0, R, -t},  {0, R, t},
             {-R, -t, 0},  {-R, t, 0},  {R, -t, 0},  {R, t, 0},
             {-t, 0, -R},  {t, 0, -R},  {-t, 0, R},  {t, 0, R}};
    idx = {3, 11, 7,  3, 7, 15,  3, 15, 13, 7, 19, 17, 7, 17, 6, 7,  6,  15,
           17, 4, 8,  17, 8, 10, 17, 10, 6, 8, 0, 16, 8, 16, 2, 8,  2,  10,
           0, 12, 1,  0, 1, 18,  0, 18, 16, 6, 10, 2,  6, 2, 13, 6, 13, 15,
           2, 16, 18, 2, 18, 3,  2, 3, 13,  18, 1, 9,  18, 9, 11, 18, 11, 3,
           4, 14, 12, 4, 12, 0,  4, 0, 8,   11, 9, 5,  11, 5, 19, 11, 19, 7,
           19, 5, 14, 19, 14, 4, 19, 4, 17, 1, 12, 14, 1, 14, 5,  1,  5,  9};
  }
  const unsigned cols = detail + 1;
  for (unsigned i = 0; i + 2 < idx.size(); i += 3) {
    const V3 a = verts[idx[i]], b = verts[idx[i + 1]], c = verts[idx[i + 2]];
    // The subdivision lattice: v[i][j] interpolates from the a-c and b-c
    // edges, then across them, exactly as three's subdivideFace does.
    std::vector<std::vector<V3>> v(cols + 1);
    for (unsigned x = 0; x <= cols; ++x) {
      const V3 aj = lerp(a, c, double(x) / cols), bj = lerp(b, c, double(x) / cols);
      const unsigned rows = cols - x;
      v[x].resize(rows + 1);
      for (unsigned y = 0; y <= rows; ++y)
        v[x][y] = (y == 0 && x == cols) ? aj : lerp(aj, bj, double(y) / rows);
    }
    for (unsigned x = 0; x < cols; ++x)
      for (unsigned y = 0; y < 2 * (cols - x) - 1; ++y) {
        const unsigned k = y / 2;
        if (y % 2 == 0) {
          s.add(v[x][k + 1], {}, 0, 0);
          s.add(v[x + 1][k], {}, 0, 0);
          s.add(v[x][k], {}, 0, 0);
        } else {
          s.add(v[x][k + 1], {}, 0, 0);
          s.add(v[x + 1][k + 1], {}, 0, 0);
          s.add(v[x + 1][k], {}, 0, 0);
        }
      }
  }
  // Push every vertex out to the sphere of radius r, then derive its UV.
  const auto azimuth = [](V3 u) { return std::atan2(u.z, -u.x); };
  const auto inclination = [](V3 u) {
    return std::atan2(-u.y, std::hypot(u.x, u.z));
  };
  for (unsigned i = 0; i < s.count(); ++i) {
    const V3 u = unit(V3{s.position[3 * i], s.position[3 * i + 1],
                         s.position[3 * i + 2]});
    const V3 p = u * r;
    s.position[3 * i] = float(p.x);
    s.position[3 * i + 1] = float(p.y);
    s.position[3 * i + 2] = float(p.z);
    s.uv[2 * i] = float(azimuth(u) / tau + .5);
    s.uv[2 * i + 1] = float(1 - (inclination(u) / pi + .5));
  }
  // Per face, correct the UV of each corner against the face's own azimuth
  // (three's correctUVs/correctUV), then fix up a face that straddles the
  // seam (correctSeam) -- in that order, since correctSeam runs last.
  for (unsigned i = 0; i + 2 < s.count(); i += 3) {
    const V3 a{s.position[3 * i], s.position[3 * i + 1], s.position[3 * i + 2]},
        b{s.position[3 * i + 3], s.position[3 * i + 4], s.position[3 * i + 5]},
        c{s.position[3 * i + 6], s.position[3 * i + 7], s.position[3 * i + 8]};
    const V3 centroid = (a + b + c) * (1. / 3);
    const double azi = azimuth(centroid);
    for (int j = 0; j < 3; ++j) {
      const V3 v{s.position[3 * (i + j)], s.position[3 * (i + j) + 1],
                s.position[3 * (i + j) + 2]};
      if (azi < 0 && s.uv[2 * (i + j)] == 1)
        s.uv[2 * (i + j)] -= 1;
      if (v.x == 0 && v.z == 0)
        s.uv[2 * (i + j)] = float(azi / tau + .5);
    }
  }
  for (unsigned i = 0; i + 2 < s.uv.size() / 2; i += 3) {
    double x[3] = {s.uv[2 * i], s.uv[2 * (i + 1)], s.uv[2 * (i + 2)]};
    const double hi = std::max({x[0], x[1], x[2]}), lo = std::min({x[0], x[1], x[2]});
    if (hi > .9 && lo < .1)
      for (int j = 0; j < 3; ++j)
        if (x[j] < .2)
          s.uv[2 * (i + j)] += 1;
  }
  if (!detail)
    s.flatten();
  else
    // Three's normal buffer starts as a copy of the (radius-scaled)
    // position, then normalizeNormals() makes each unit length again.
    for (unsigned i = 0; i < s.count(); ++i) {
      const V3 n = unit(V3{s.position[3 * i], s.position[3 * i + 1],
                           s.position[3 * i + 2]});
      s.normal[3 * i] = float(n.x);
      s.normal[3 * i + 1] = float(n.y);
      s.normal[3 * i + 2] = float(n.z);
    }
}
struct V2 {
  double x = 0, y = 0;
};
// A line-for-line port of three's own ExtrudeGeometry (src/geometries/
// ExtrudeGeometry.js), which is a whole small renderer of its own: bevels,
// steps, a path to extrude along and holes all combine, so there is no
// shortcut that stays faithful to three's picture. Normals and UV keep
// their own fp pragmas below for the same reason earcut.hpp does: the
// bevel vectors and the caps built from them feed the same earcut, and the
// winding-area sign they depend on must round the same way everywhere.
#pragma clang fp contract(off)
#pragma clang fp reassociate(off)
namespace extrude_detail {
inline double area(const std::vector<V2> &p) {
  double a = 0;
  for (size_t i = 0, n = p.size(), j = n - 1; i < n; j = i++)
    a += p[j].x * p[i].y - p[i].x * p[j].y;
  return a;
}
inline bool clockwise(const std::vector<V2> &p) { return area(p) < 0; }
// Splices out a point that is within a (coordinate-scaled) hair's width of
// the one before it, wrapping once past the end -- so on a closed contour
// this can remove point 0, not the last point, exactly as three's own
// mergeOverlappingPoints does (the wrap-around compares the last surviving
// point against point 0, and erases whichever one loses the splice).
inline void mergeOverlapping(std::vector<V2> &points) {
  if (points.empty())
    return;
  constexpr double threshold = 1e-10, thresholdSq = threshold * threshold;
  V2 prev = points[0];
  for (size_t i = 1; i <= points.size(); ++i) {
    const size_t at = i % points.size();
    const V2 cur = points[at];
    const double dx = cur.x - prev.x, dy = cur.y - prev.y,
                 distSq = dx * dx + dy * dy,
                 scale = std::max({std::abs(cur.x), std::abs(cur.y),
                                   std::abs(prev.x), std::abs(prev.y)});
    if (distSq <= thresholdSq * scale * scale) {
      points.erase(points.begin() + at);
      --i;
      continue;
    }
    prev = cur;
  }
}
// For inPt, the point on a new contour one unit to the left of both edges
// meeting at inPt (so, walking the contour clockwise, outside it); the
// intersection of the two lines parallel to those edges, one unit over.
inline V2 bevelVec(V2 pt, V2 prev, V2 next) {
  double transX, transY, shrink;
  const double prevX = pt.x - prev.x, prevY = pt.y - prev.y,
               nextX = next.x - pt.x, nextY = next.y - pt.y,
               prevLenSq = prevX * prevX + prevY * prevY,
               collinear = prevX * nextY - prevY * nextX;
  if (std::abs(collinear) > std::numeric_limits<double>::epsilon()) {
    const double prevLen = std::sqrt(prevLenSq),
                 nextLen = std::sqrt(nextX * nextX + nextY * nextY),
                 prevShiftX = prev.x - prevY / prevLen,
                 prevShiftY = prev.y + prevX / prevLen,
                 nextShiftX = next.x - nextY / nextLen,
                 nextShiftY = next.y + nextX / nextLen,
                 sf = ((nextShiftX - prevShiftX) * nextY -
                       (nextShiftY - prevShiftY) * nextX) /
                      (prevX * nextY - prevY * nextX);
    transX = prevShiftX + prevX * sf - pt.x;
    transY = prevShiftY + prevY * sf - pt.y;
    const double transLenSq = transX * transX + transY * transY;
    if (transLenSq <= 2)
      return {transX, transY};
    shrink = std::sqrt(transLenSq / 2);
  } else {
    bool sameDir = false;
    if (prevX > std::numeric_limits<double>::epsilon())
      sameDir = nextX > std::numeric_limits<double>::epsilon();
    else if (prevX < -std::numeric_limits<double>::epsilon())
      sameDir = nextX < -std::numeric_limits<double>::epsilon();
    else
      sameDir = (prevY > 0) - (prevY < 0) == (nextY > 0) - (nextY < 0);
    if (sameDir) {
      transX = -prevY;
      transY = prevX;
      shrink = std::sqrt(prevLenSq);
    } else {
      transX = prevX;
      transY = prevY;
      shrink = std::sqrt(prevLenSq / 2);
    }
  }
  return {transX / shrink, transY / shrink};
}
inline V2 scale(V2 pt, V2 vec, double size) {
  return {pt.x + vec.x * size, pt.y + vec.y * size};
}
inline std::vector<V2> movements(const std::vector<V2> &ring) {
  std::vector<V2> out(ring.size());
  for (size_t i = 0, n = ring.size(); i < n; ++i)
    out[i] = bevelVec(ring[i], ring[(i + n - 1) % n], ring[(i + 1) % n]);
  return out;
}
} // namespace extrude_detail
// Each shape's own numbers: the outer contour (unreversed) as a count of
// points then x,y pairs, then a count of holes and each hole the same way.
// Shared across every shape in the array: depth, steps, the resolved bevel
// settings (bevelEnabled already folded into bevelSegments/Thickness/Size/
// Offset all reading 0, as three's own safeguard does), and -- when
// extruding along a path -- steps+1 rings of point, normal and binormal
// (9 numbers each), three's own computeFrenetFrames already applied in JS.
inline void extrude(Shape &s, double depth, double steps_, bool bevelEnabled,
                    double bevelThickness, double bevelSize,
                    double bevelOffset, double bevelSegments_,
                    const double *path, unsigned pathRings,
                    const double *v, const double *end) {
  using namespace extrude_detail;
  const unsigned steps = whole(steps_) ? whole(steps_) : 1;
  const bool byPath = pathRings > 0;
  // Three disables bevels whenever there's a path to extrude along --
  // "bevels not supported for path extrusion" -- before reading any of the
  // other bevel settings, so this must happen first too.
  if (byPath)
    bevelEnabled = false;
  unsigned bevelSegments = whole(bevelSegments_);
  if (!bevelEnabled) {
    bevelSegments = 0;
    bevelThickness = bevelSize = bevelOffset = 0;
  }
  while (v < end) {
    const unsigned first = s.count();
    const unsigned contourLen = whole(*v++);
    std::vector<V2> contour(contourLen);
    for (auto &p : contour) {
      p = {v[0], v[1]};
      v += 2;
    }
    const unsigned numHoles = whole(*v++);
    std::vector<std::vector<V2>> holes(numHoles);
    for (auto &hole : holes) {
      const unsigned n = whole(*v++);
      hole.resize(n);
      for (auto &p : hole) {
        p = {v[0], v[1]};
        v += 2;
      }
    }
    if (!clockwise(contour))
      std::reverse(contour.begin(), contour.end());
    for (auto &hole : holes)
      if (clockwise(hole))
        std::reverse(hole.begin(), hole.end());
    mergeOverlapping(contour);
    for (auto &hole : holes)
      mergeOverlapping(hole);
    std::vector<V2> vertices = contour;
    for (auto &hole : holes)
      vertices.insert(vertices.end(), hole.begin(), hole.end());
    const unsigned vlen = vertices.size();
    const std::vector<V2> contourMoves = movements(contour);
    std::vector<std::vector<V2>> holeMoves(holes.size());
    std::vector<V2> allMoves = contourMoves;
    for (size_t h = 0; h < holes.size(); ++h) {
      holeMoves[h] = movements(holes[h]);
      allMoves.insert(allMoves.end(), holeMoves[h].begin(),
                      holeMoves[h].end());
    }
    // Faces, as triangle index triples into `vertices` (contour then
    // holes), found either directly, or (with bevels) from the one shape
    // every bevel segment's ring shares: the t=0 contracted/expanded one.
    std::vector<unsigned> faces;
    if (bevelSegments == 0) {
      std::vector<double> flat;
      std::vector<unsigned> ends;
      for (const auto &p : contour)
        flat.insert(flat.end(), {p.x, p.y});
      ends.push_back(flat.size() / 2);
      for (const auto &hole : holes) {
        for (const auto &p : hole)
          flat.insert(flat.end(), {p.x, p.y});
        ends.push_back(flat.size() / 2);
      }
      Earcut(faces).cut(flat.data(), ends);
    } else {
      std::vector<V2> cap = contour;
      std::vector<std::vector<V2>> capHoles = holes;
      for (size_t i = 0; i < contour.size(); ++i)
        cap[i] = scale(contour[i], contourMoves[i], bevelOffset);
      for (size_t h = 0; h < holes.size(); ++h)
        for (size_t i = 0; i < holes[h].size(); ++i)
          capHoles[h][i] = scale(holes[h][i], holeMoves[h][i], bevelOffset);
      std::vector<double> flat;
      std::vector<unsigned> ends;
      for (const auto &p : cap)
        flat.insert(flat.end(), {p.x, p.y});
      ends.push_back(flat.size() / 2);
      for (const auto &hole : capHoles) {
        for (const auto &p : hole)
          flat.insert(flat.end(), {p.x, p.y});
        ends.push_back(flat.size() / 2);
      }
      Earcut(faces).cut(flat.data(), ends);
    }
    const unsigned flen = faces.size() / 3;
    const double outerBs = bevelSize + bevelOffset;
    // One ring (vlen points) per layer, bottom to top, exactly as three's
    // placeholder fills it: bevelSegments contracting toward z=0, the
    // depth=0 plane, `steps` planes from there to z=depth (so z=depth is
    // already included), then bevelSegments expanding away from z=depth.
    std::vector<std::vector<V3>> rings;
    const auto atPath = [&](unsigned ring, V2 pt) {
      const double *r = path + 9 * ring;
      return V3{r[0] + r[3] * pt.x + r[6] * pt.y,
                r[1] + r[4] * pt.x + r[7] * pt.y,
                r[2] + r[5] * pt.x + r[8] * pt.y};
    };
    const auto flatRing = [&](double z, double bs) {
      std::vector<V3> out(vlen);
      for (unsigned i = 0; i < vlen; ++i) {
        const V2 moved = bevelEnabled
                             ? scale(vertices[i], allMoves[i], bs)
                             : vertices[i];
        out[i] = byPath ? atPath(std::min<unsigned>(unsigned(z), pathRings - 1),
                                 moved)
                        : V3{moved.x, moved.y, z};
      }
      return out;
    };
    for (unsigned b = 0; b < bevelSegments; ++b) {
      const double t = double(b) / bevelSegments,
                   z = bevelThickness * std::cos(t * pi / 2),
                   bs = bevelSize * std::sin(t * pi / 2) + bevelOffset;
      std::vector<V3> ring(vlen);
      for (unsigned i = 0; i < vlen; ++i) {
        const V2 moved = scale(vertices[i], allMoves[i], bs);
        ring[i] = {moved.x, moved.y, -z};
      }
      rings.push_back(std::move(ring));
    }
    rings.push_back(flatRing(0, outerBs));
    for (unsigned sIdx = 1; sIdx <= steps; ++sIdx)
      rings.push_back(flatRing(byPath ? sIdx : depth / steps * sIdx, outerBs));
    for (int b = int(bevelSegments) - 1; b >= 0; --b) {
      const double t = double(b) / bevelSegments,
                   z = bevelThickness * std::cos(t * pi / 2),
                   bs = bevelSize * std::sin(t * pi / 2) + bevelOffset;
      std::vector<V3> ring(vlen);
      for (unsigned i = 0; i < vlen; ++i) {
        const V2 moved = scale(vertices[i], allMoves[i], bs);
        ring[i] = byPath ? V3{moved.x, moved.y + path[9 * (pathRings - 1) + 1],
                              path[9 * (pathRings - 1)] + z}
                        : V3{moved.x, moved.y, depth + z};
      }
      rings.push_back(std::move(ring));
    }
    const unsigned layers = rings.size();
    // Lid faces: the bottom-most ring (wound backward) and the top-most.
    const unsigned lidStart = s.count();
    for (unsigned i = 0; i < flen; ++i)
      for (unsigned k : {2u, 1u, 0u}) {
        const V3 p = rings.front()[faces[3 * i + k]];
        s.add(p, {}, p.x, p.y);
      }
    for (unsigned i = 0; i < flen; ++i)
      for (unsigned k : {0u, 1u, 2u}) {
        const V3 p = rings.back()[faces[3 * i + k]];
        s.add(p, {}, p.x, p.y);
      }
    s.group(lidStart, s.count());
    // Side faces: quads between each consecutive pair of layers, walking
    // the contour then each hole backwards (three's own `while (--i >= 0)`).
    const unsigned sideStart = s.count();
    unsigned offset = 0;
    const auto sidewalls = [&](const std::vector<V2> &ring) {
      const unsigned n = ring.size();
      for (unsigned ii = n; ii-- > 0;) {
        const unsigned j = ii, k = ii == 0 ? n - 1 : ii - 1;
        for (unsigned layer = 0; layer + 1 < layers; ++layer) {
          const V3 &a = rings[layer][offset + j], &b = rings[layer][offset + k],
                   &c = rings[layer + 1][offset + k],
                   &d = rings[layer + 1][offset + j];
          const bool useX = std::abs(a.y - b.y) < std::abs(a.x - b.x);
          const auto uvOf = [&](const V3 &p) {
            return useX ? V2{p.x, 1 - p.z} : V2{p.y, 1 - p.z};
          };
          for (auto [p, uv] :
              {std::pair{a, uvOf(a)}, {b, uvOf(b)}, {d, uvOf(d)},
                std::pair{b, uvOf(b)}, {c, uvOf(c)}, {d, uvOf(d)}})
            s.add(p, {}, uv.x, uv.y);
        }
      }
      offset += n;
    };
    sidewalls(contour);
    for (const auto &hole : holes)
      sidewalls(hole);
    s.group(sideStart, s.count());
    const std::vector<double> fp(s.position.begin() + 3 * first,
                                 s.position.end());
    normals(fp.data(), fp.size() / 3, nullptr, fp.size() / 3,
           s.normal.data() + 3 * first);
  }
}
#pragma clang fp reassociate(on)
#pragma clang fp contract(on)
// Fills outlines. Each comes as a count of contours, itself first and then its
// holes, and each contour as a count of points followed by x and y pairs.
// `reverse` matches three's own addShape (ShapeGeometry/ExtrudeGeometry):
// it reverses the outer contour if it isn't clockwise, and any hole that
// is, before triangulating. Three's own ShapeUtils.triangulateShape never
// does that reversal -- only addShape does, before calling it -- so the
// standalone triangulateShape binding below passes reverse=false, and must
// index the points exactly as given, not as ShapeGeometry would reorder
// them.
// The winding-area sum below must round the same way on every platform, or
// a near-zero area (an almost-straight contour) can flip sign on one
// compiler and not another, reversing a contour there and not here -- see
// earcut.hpp's own fp pragmas for the same reasoning.
#pragma clang fp contract(off)
#pragma clang fp reassociate(off)
inline void flat(Shape &s, const double *v, const double *end,
                 bool reverse = true) {
  while (v < end) {
    const unsigned first = s.count(), start = s.index.size();
    std::vector<double> points;
    std::vector<unsigned> ends;
    for (unsigned left = *v++; left--;) {
      const unsigned length = *v++;
      const size_t from = points.size();
      points.insert(points.end(), v, v + 2 * length);
      if (reverse) {
        // The closing-point trim below runs on the now-reversed array
        // (the same object, in three) and so can end up trimming the
        // opposite end from where the untouched order would have -- the
        // reversal above must happen first.
        double area = 0;
        for (size_t i = from, n = points.size(); i < n; i += 2) {
          const size_t j = i + 2 < n ? i + 2 : from;
          area += points[i] * points[j + 1] - points[j] * points[i + 1];
        }
        if (ends.empty() ? area >= 0 : area < 0)
          for (size_t i = from, j = points.size() - 2; i < j; i += 2, j -= 2) {
            std::swap(points[i], points[j]);
            std::swap(points[i + 1], points[j + 1]);
          }
      }
      // Three's own triangulateShape drops a contour's closing point when
      // it repeats its first (removeDupEndPts) -- and the shortened array
      // is what it then also uses for the vertex/uv buffers, not just the
      // triangulation -- so every contour (the outer shape and each hole)
      // needs the same trim, independently of the others.
      if (length > 2 && points[points.size() - 2] == points[from] &&
          points[points.size() - 1] == points[from + 1])
        points.resize(points.size() - 2);
      ends.push_back(points.size() / 2);
      v += 2 * length;
    }
    for (size_t i = 0; i < points.size(); i += 2)
      s.add({points[i], points[i + 1], 0}, {0, 0, 1}, points[i], points[i + 1]);
    Earcut(s.index).cut(points.data(), ends);
    for (size_t i = start; i < s.index.size(); ++i)
      s.index[i] += first;
    if (reverse) s.group(start, s.index.size());
  }
}
#pragma clang fp reassociate(on)
#pragma clang fp contract(on)
// Follows a path given as a point and a direction for each ring.
// Each ring carries the point three's own computeFrenetFrames already gave
// JS (curves.js), as position + normal + binormal; three builds the tube's
// cross-section from those directly, rather than deriving a frame here.
inline void tube(Shape &s, double radius, unsigned sides,
                 const double *rings, unsigned ringCount) {
  for (unsigned i = 0; i < ringCount; ++i, rings += 9) {
    const V3 p{rings[0], rings[1], rings[2]}, n{rings[3], rings[4], rings[5]},
        b{rings[6], rings[7], rings[8]};
    for (unsigned j = 0; j <= sides; ++j) {
      const double v = double(j) / sides * tau, sine = std::sin(v),
                   cosine = -std::cos(v);
      const V3 normal = unit(n * cosine + b * sine);
      s.add(p + normal * radius, normal, double(i) / (ringCount - 1),
            double(j) / sides);
    }
  }
  for (unsigned j = 1; j < ringCount; ++j)
    for (unsigned i = 1; i <= sides; ++i) {
      const unsigned a = (sides + 1) * (j - 1) + (i - 1),
                     b2 = (sides + 1) * j + (i - 1),
                     c = (sides + 1) * j + i, d = (sides + 1) * (j - 1) + i;
      s.face(a, b2, d);
      s.face(b2, c, d);
    }
}
inline Shape shape;
// Builds a shape from its numbers and keeps it for `takeShape`. Reports how
// many vertices, indices and groups it has.
inline void makeShape(Kind kind, const double *v, unsigned count,
                      unsigned *sizes) {
  auto &s = shape = {};
  switch (kind) {
  case Kind::Plane:
    plane(s, v[0], v[1], whole(v[2]), whole(v[3]));
    break;
  case Kind::Box:
    box(s, v, v + 3);
    break;
  case Kind::Rounded:
    rounded(s, v, v[3], whole(v[4]));
    break;
  case Kind::Cylinder:
    cylinder(s, v[0], v[1], v[2], whole(v[3]), whole(v[4]), v[5], v[6], v[7]);
    break;
  case Kind::Lathe:
    lathe(s, whole(v[0]), v[1], v[2], v + 3, (count - 3) / 2);
    break;
  case Kind::Capsule:
    capsule(s, v[0], v[1], whole(v[2]), whole(v[3]), whole(v[4]));
    break;
  case Kind::Sphere:
    sphere(s, v[0], whole(v[1]), whole(v[2]), v[3], v[4], v[5], v[6]);
    break;
  case Kind::Torus:
    torus(s, v[0], v[1], whole(v[2]), whole(v[3]), v[4], v[5], v[6]);
    break;
  case Kind::Knot:
    knot(s, v[0], v[1], whole(v[2]), whole(v[3]), v[4], v[5]);
    break;
  case Kind::Circle:
    circle(s, v[0], whole(v[1]), v[2], v[3]);
    break;
  case Kind::Ring:
    ring(s, v[0], v[1], whole(v[2]), whole(v[3]), v[4], v[5]);
    break;
  case Kind::Solid:
    solid(s, v[0], v[1], whole(v[2]));
    break;
  case Kind::Extrude: {
    const unsigned pathRings = whole(v[7]);
    const double *path = v + 8;
    extrude(s, v[0], v[1], v[2] != 0, v[3], v[4], v[5], v[6],
           pathRings ? path : nullptr, pathRings, path + 9 * pathRings,
           v + count);
    break;
  }
  case Kind::Tube:
    tube(s, v[0], whole(v[1]), v + 2, (count - 2) / 9);
    break;
  case Kind::Flat:
    flat(s, v, v + count);
    break;
  case Kind::Triangulate:
    flat(s, v, v + count, false);
  }
  sizes[0] = s.count();
  sizes[1] = s.index.size();
  sizes[2] = s.groups.size() / 2;
}
// Keeps the lines where faces meet at an angle, or where only one face ends,
// for `takeShape`. Returns how many points they have.
inline unsigned edges(const double *p, unsigned n, const unsigned *index,
                      unsigned count, double threshold) {
  struct Pending {
    unsigned a, b;
    V3 normal;
  };
  std::vector<Pending> pending;
  std::vector<std::string> order;
  std::unordered_map<std::string, long> edgeData;
  std::vector<float> out;
  const auto hashOf = [](V3 v) {
    const auto r = [](double x) { return std::llround(x * 1e4); };
    return std::to_string(r(v.x)) + "," + std::to_string(r(v.y)) + "," +
           std::to_string(r(v.z));
  };
  for (unsigned i = 0; i + 2 < count; i += 3) {
    unsigned idx[3];
    V3 at[3];
    bool inside = true;
    for (unsigned j = 0; j < 3; ++j) {
      const unsigned k = index ? index[i + j] : i + j;
      idx[j] = k;
      if ((inside &= k < n))
        at[j] = {p[3 * k], p[3 * k + 1], p[3 * k + 2]};
    }
    if (!inside)
      continue;
    const V3 normal = unit(cross(at[1] - at[0], at[2] - at[0]));
    const std::string h0 = hashOf(at[0]), h1 = hashOf(at[1]),
                      h2 = hashOf(at[2]);
    if (h0 == h1 || h1 == h2 || h2 == h0)
      continue;
    const std::string hashes[3] = {h0, h1, h2};
    for (unsigned j = 0; j < 3; ++j) {
      const unsigned jn = (j + 1) % 3;
      const std::string hash = hashes[j] + "_" + hashes[jn],
                        reverseHash = hashes[jn] + "_" + hashes[j];
      const auto sibling = edgeData.find(reverseHash);
      if (sibling != edgeData.end() && sibling->second >= 0) {
        const auto &pe = pending[(size_t)sibling->second];
        if (dot(normal, pe.normal) <= threshold)
          for (V3 v : {at[j], at[jn]})
            for (double x : {v.x, v.y, v.z})
              out.push_back(float(x));
        edgeData[reverseHash] = -1;
      } else if (edgeData.find(hash) == edgeData.end()) {
        edgeData[hash] = long(pending.size());
        pending.push_back({idx[j], idx[jn], normal});
        order.push_back(hash);
      }
    }
  }
  shape = {};
  for (const auto &h : order) {
    const long v = edgeData[h];
    if (v < 0)
      continue;
    const auto &pe = pending[(size_t)v];
    for (unsigned vert : {pe.a, pe.b})
      for (double x : {p[3 * vert], p[3 * vert + 1], p[3 * vert + 2]})
        out.push_back(float(x));
  }
  shape.position = out;
  return shape.count();
}
inline void takeShape(float *position, float *normal, float *uv,
                      unsigned *index, unsigned *groups) {
  std::copy(shape.position.begin(), shape.position.end(), position);
  std::copy(shape.normal.begin(), shape.normal.end(), normal);
  std::copy(shape.uv.begin(), shape.uv.end(), uv);
  std::copy(shape.index.begin(), shape.index.end(), index);
  std::copy(shape.groups.begin(), shape.groups.end(), groups);
  shape = {};
}
} // namespace cpp3

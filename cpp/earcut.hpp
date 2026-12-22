#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <deque>
#include <vector>
// Divides an outline with holes into triangles. A port of Mapbox's earcut
// 3.2.5, see earcut.LICENSE. It must choose the same triangles, so keep every
// test and the order of every sum as they are there.
namespace cpp3 {
// Whether points are in line depends on both products rounding alike.
#pragma clang fp contract(off)
class Earcut {
  struct Node {
    unsigned i;
    double x, y;
    Node *prev = nullptr, *next = nullptr;
    int32_t z = 0; // Its place on the curve, or its block while merging holes.
    Node *prevZ = nullptr, *nextZ = nullptr;
    bool alone = false; // A hole of one point, which must be kept.
  };
  // The box around a run of edges, so that a search can pass over all of them.
  struct Block {
    double minX, minY, maxX, maxY;
    Node *head, *stop;
  };
  static constexpr double none = INFINITY;
  std::deque<Node> nodes;
  std::vector<Node *> halves;
  std::vector<Block> blocks;
  std::vector<unsigned> &out;
  bool filtered = false, merging = false;
  double minX = 0, minY = 0, scale = 0;

  static double area(const Node *p, const Node *q, const Node *r) {
    return (q->y - p->y) * (r->x - q->x) - (q->x - p->x) * (r->y - q->y);
  }
  static bool equals(const Node *a, const Node *b) {
    return a->x == b->x && a->y == b->y;
  }
  static bool inTriangle(double ax, double ay, double bx, double by, double cx,
                         double cy, double px, double py) {
    return (cx - px) * (ay - py) >= (ax - px) * (cy - py) &&
           (ax - px) * (by - py) >= (bx - px) * (ay - py) &&
           (bx - px) * (cy - py) >= (cx - px) * (by - py);
  }
  static bool onSegment(const Node *p, const Node *q, const Node *r) {
    return q->x <= std::max(p->x, r->x) && q->x >= std::min(p->x, r->x) &&
           q->y <= std::max(p->y, r->y) && q->y >= std::min(p->y, r->y);
  }
  static bool intersects(const Node *p1, const Node *q1, const Node *p2,
                         const Node *q2, bool touching = true) {
    const double o1 = area(p1, q1, p2), o2 = area(p1, q1, q2),
                 o3 = area(p2, q2, p1), o4 = area(p2, q2, q1);
    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
        ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0)))
      return true;
    return touching && ((o1 == 0 && onSegment(p1, p2, q1)) ||
                        (o2 == 0 && onSegment(p1, q2, q1)) ||
                        (o3 == 0 && onSegment(p2, p1, q2)) ||
                        (o4 == 0 && onSegment(p2, q1, q2)));
  }
  static bool locallyInside(const Node *a, const Node *b) {
    return area(a->prev, a, a->next) < 0
               ? area(a, b, a->next) >= 0 && area(a, a->prev, b) >= 0
               : area(a, b, a->prev) < 0 || area(a, a->next, b) < 0;
  }
  static bool middleInside(const Node *a, const Node *b) {
    const double px = (a->x + b->x) / 2, py = (a->y + b->y) / 2;
    bool inside = false;
    const Node *p = a;
    do {
      const Node *n = p->next;
      if ((p->y > py) != (n->y > py) &&
          px < (n->x - p->x) * (py - p->y) / (n->y - p->y) + p->x)
        inside = !inside;
      p = n;
    } while (p != a);
    return inside;
  }
  static bool crossesPolygon(const Node *a, const Node *b) {
    const double left = std::min(a->x, b->x), right = std::max(a->x, b->x),
                 low = std::min(a->y, b->y), high = std::max(a->y, b->y);
    const Node *p = a;
    do {
      const Node *n = p->next;
      if (!((p->x > right && n->x > right) || (p->x < left && n->x < left) ||
            (p->y > high && n->y > high) || (p->y < low && n->y < low)) &&
          p->i != a->i && n->i != a->i && p->i != b->i && n->i != b->i &&
          intersects(p, n, a, b))
        return true;
      p = n;
    } while (p != a);
    return false;
  }
  static bool validDiagonal(const Node *a, const Node *b) {
    const bool zeroLength = equals(a, b) && area(a->prev, a, a->next) > 0 &&
                            area(b->prev, b, b->next) > 0;
    return a->next->i != b->i &&
           (zeroLength || (locallyInside(a, b) && locallyInside(b, a) &&
                           (area(a->prev, a, b->prev) != 0 ||
                            area(a, b->prev, b) != 0))) &&
           !crossesPolygon(a, b) && (zeroLength || middleInside(a, b));
  }
  static bool sectorContains(const Node *m, const Node *p) {
    return area(m->prev, m, p->prev) < 0 && area(p->next, m, m->next) < 0;
  }

  Node *create(const Node &like) {
    return &nodes.emplace_back(Node{like.i, like.x, like.y});
  }
  void remove(Node *p) {
    p->next->prev = p->prev;
    p->prev->next = p->next;
    if (p->prevZ)
      p->prevZ->nextZ = p->nextZ;
    if (p->nextZ)
      p->nextZ->prevZ = p->prevZ;
    // The edge this leaves may reach outside its block's box.
    if (merging) {
      auto &b = blocks[p->prev->z];
      include(b, p->next);
    }
  }
  static void include(Block &b, const Node *p) {
    if (p->x < b.minX)
      b.minX = p->x;
    if (p->y < b.minY)
      b.minY = p->y;
    if (p->x > b.maxX)
      b.maxX = p->x;
    if (p->y > b.maxY)
      b.maxY = p->y;
  }
  // Makes a ring of the points from start to end, in the order asked for.
  Node *link(const double *p, unsigned start, unsigned end, bool clockwise) {
    double sum = 0;
    for (unsigned i = start, j = end - 1; i < end; j = i++)
      sum += (p[2 * j] - p[2 * i]) * (p[2 * i + 1] + p[2 * j + 1]);
    Node *last = nullptr;
    for (unsigned k = start; k < end; ++k) {
      const unsigned i = clockwise == (sum > 0) ? k : end - 1 - (k - start);
      Node *made = create({i, p[2 * i], p[2 * i + 1]});
      made->prev = last ? last : made;
      made->next = last ? last->next : made;
      made->next->prev = made;
      made->prev->next = made;
      last = made;
    }
    if (last && equals(last, last->next)) {
      remove(last);
      last = last->next;
    }
    return last;
  }
  // Removes points that are in line or repeated, all the way round or up to
  // `end`.
  Node *filter(Node *start, Node *end = nullptr) {
    if (!end)
      end = start;
    const bool full = end == start;
    Node *p = start;
    bool again;
    do {
      again = false;
      if (p != p->next && !p->alone &&
          (equals(p, p->next) || area(p->prev, p, p->next) == 0)) {
        if (full || p == end)
          end = p->prev;
        filtered = true;
        remove(p);
        p = p->prev;
        again = true;
      } else if (full || p != end) {
        p = p->next;
        again = !full;
      }
    } while (again || p != end);
    return end;
  }
  // Cuts from a to b. Within one ring that makes two; between two it joins them.
  Node *split(Node *a, Node *b) {
    Node *a2 = create(*a), *b2 = create(*b), *an = a->next, *bp = b->prev;
    a->next = b;
    b->prev = a;
    a2->next = an;
    an->prev = a2;
    b2->next = a2;
    a2->prev = b2;
    bp->next = b2;
    b2->prev = bp;
    return b2;
  }

  // A number as JavaScript's `| 0` makes it, wrapping rather than failing.
  static uint32_t wrap(double x) {
    return std::isfinite(x)
               ? uint32_t(int64_t(std::fmod(std::trunc(x), 4294967296.)))
               : 0;
  }
  static uint32_t spread(uint32_t x) {
    x = (x | x << 8) & 0x00ff00ff;
    x = (x | x << 4) & 0x0f0f0f0f;
    x = (x | x << 2) & 0x33333333;
    return (x | x << 1) & 0x55555555;
  }
  int32_t curve(double x, double y) const {
    return int32_t(spread(wrap((x - minX) * scale)) |
                   spread(wrap((y - minY) * scale)) << 1);
  }
  // Links the points in the order they lie on a curve that keeps near ones
  // together.
  void indexCurve(Node *start) {
    std::vector<Node *> all;
    Node *p = start;
    do {
      p->z = curve(p->x, p->y);
      all.push_back(p);
      p = p->next;
    } while (p != start);
    // The original sorts longer lists by their bits, without a sign.
    if (all.size() <= 32)
      std::stable_sort(all.begin(), all.end(),
                       [](Node *a, Node *b) { return a->z < b->z; });
    else
      std::stable_sort(all.begin(), all.end(), [](Node *a, Node *b) {
        return uint32_t(a->z) < uint32_t(b->z);
      });
    Node *prev = nullptr;
    for (Node *node : all) {
      node->prevZ = prev;
      if (prev)
        prev->nextZ = node;
      prev = node;
    }
    prev->nextZ = nullptr;
  }

  // Whether no other point lies in the triangle that would be cut off.
  bool isEar(const Node *ear) const {
    const Node *a = ear->prev, *b = ear, *c = ear->next;
    const double x0 = std::min({a->x, b->x, c->x}),
                 y0 = std::min({a->y, b->y, c->y}),
                 x1 = std::max({a->x, b->x, c->x}),
                 y1 = std::max({a->y, b->y, c->y});
    const auto blocks = [&](const Node *p) {
      return p->x >= x0 && p->x <= x1 && p->y >= y0 && p->y <= y1 &&
             !equals(a, p) &&
             inTriangle(a->x, a->y, b->x, b->y, c->x, c->y, p->x, p->y) &&
             area(p->prev, p, p->next) >= 0;
    };
    if (!scale) {
      for (const Node *p = c->next; p != a; p = p->next)
        if (blocks(p))
          return false;
      return true;
    }
    const int32_t low = curve(x0, y0), high = curve(x1, y1);
    for (const Node *p = ear->prevZ; p && p->z >= low; p = p->prevZ)
      if (p != c && blocks(p))
        return false;
    for (const Node *p = ear->nextZ; p && p->z <= high; p = p->nextZ)
      if (p != c && blocks(p))
        return false;
    return true;
  }
  static bool isConvex(const Node *start) {
    const Node *p = start;
    do {
      if (area(p->prev, p, p->next) >= 0)
        return false;
      p = p->next;
    } while (p != start);
    return true;
  }
  void triangle(const Node *a, const Node *b, const Node *c) {
    out.insert(out.end(), {a->i, b->i, c->i});
  }
  Node *cureCrossings(Node *start) {
    Node *p = start;
    bool cured = false;
    do {
      Node *a = p->prev, *b = p->next->next;
      if (intersects(a, p, p->next, b, false) && locallyInside(a, b) &&
          locallyInside(b, a)) {
        triangle(a, p, b);
        remove(p);
        remove(p->next);
        p = start = b;
        cured = true;
      }
      p = p->next;
    } while (p != start);
    return cured ? filter(p) : p;
  }
  void splitInTwo(Node *start) {
    Node *a = start;
    do {
      for (Node *b = a->next->next; b != a->prev; b = b->next)
        if (a->i != b->i && validDiagonal(a, b)) {
          Node *c = split(a, b);
          a = filter(a, a->next);
          c = filter(c, c->next);
          halves.push_back(c);
          halves.push_back(a);
          return;
        }
      a = a->next;
    } while (a != start);
  }
  void clip(Node *ear) {
    if (scale)
      indexCurve(ear);
    Node *stop = ear;
    // Nothing can be in the way while every corner points outwards.
    bool cured = false, convex = scale && isConvex(ear);
    while (ear->prev != ear->next) {
      Node *prev = ear->prev, *next = ear->next;
      if (area(prev, ear, next) < 0 && (convex || isEar(ear))) {
        triangle(prev, ear, next);
        remove(ear);
        ear = stop = next;
        continue;
      }
      convex = false;
      ear = next;
      if (ear != stop)
        continue;
      filtered = false;
      ear = filter(ear);
      if (!filtered) {
        if (cured) {
          splitInTwo(ear);
          return;
        }
        ear = cureCrossings(ear);
        cured = true;
      }
      stop = ear;
    }
  }

  static constexpr int edgesInBlock = 16;
  void indexEdges(Node *head, Node *stop) {
    Node *p = head;
    do {
      Block b{p->x, p->y, p->x, p->y, p, nullptr};
      int k = 0;
      do {
        p->z = blocks.size();
        include(b, p->next);
        p = p->next;
      } while (++k < edgesInBlock && p != stop);
      b.stop = p;
      blocks.push_back(b);
    } while (p != stop);
  }
  // The points at a block's ends may have been removed since.
  static Node *live(Node *&p) {
    while (p->prev->next != p)
      p = p->next;
    return p;
  }
  // David Eberly's way to join a hole to the outline around it.
  Node *findBridge(Node *hole, Node *outer) {
    const double hx = hole->x, hy = hole->y;
    double qx = -none;
    Node *m = nullptr;
    if (equals(hole, outer))
      return outer;
    for (auto &b : blocks) {
      if (hy < b.minY || hy > b.maxY || b.minX > hx || b.maxX <= qx)
        continue;
      Node *stop = live(b.stop), *p = live(b.head);
      do {
        if (equals(hole, p->next))
          return p->next;
        if (hy <= p->y && hy >= p->next->y && p->next->y != p->y) {
          const double x = p->x + (hy - p->y) * (p->next->x - p->x) /
                                      (p->next->y - p->y);
          if (x <= hx && x > qx) {
            qx = x;
            m = p->x < p->next->x ? p : p->next;
            if (x == hx)
              return m;
          }
        }
        p = p->next;
      } while (p != stop);
    }
    if (!m)
      return nullptr;
    const double mx = m->x, my = m->y, low = std::min(hy, my),
                 high = std::max(hy, my);
    double least = none;
    for (auto &b : blocks) {
      if (b.maxX < mx || b.minX > hx || b.maxY < low || b.minY > high)
        continue;
      Node *stop = live(b.stop), *p = live(b.head);
      do {
        if (hx >= p->x && p->x >= mx && hx != p->x &&
            inTriangle(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy,
                       p->x, p->y)) {
          const double slope = std::abs(hy - p->y) / (hx - p->x);
          if ((locallyInside(p, hole) ||
               (p->y == hy && p->next->y == hy && p->next->x > hx)) &&
              (slope < least ||
               (slope == least &&
                (p->x > m->x || (p->x == m->x && sectorContains(m, p)))))) {
            m = p;
            least = slope;
          }
        }
        p = p->next;
      } while (p != stop);
    }
    return m;
  }
  Node *mergeHole(Node *hole, Node *outer) {
    Node *bridge = findBridge(hole, outer);
    if (!bridge)
      return outer;
    Node *back = split(bridge, hole);
    indexEdges(bridge, back->next->next);
    filter(back->prev, back);
    const Node *a = bridge->prev;
    if (area(a, bridge, hole) == 0 &&
        (a->x - bridge->x) * (hole->x - bridge->x) +
                (a->y - bridge->y) * (hole->y - bridge->y) <
            0)
      return bridge;
    return filter(bridge, bridge->next);
  }
  static Node *leftmost(Node *start) {
    Node *p = start, *found = start;
    do {
      if (p->x < found->x || (p->x == found->x && p->y < found->y))
        found = p;
      p = p->next;
    } while (p != start);
    return found;
  }
  static bool before(const Node *a, const Node *b) {
    if (a->x != b->x)
      return a->x < b->x;
    if (a->y != b->y)
      return a->y < b->y;
    return (a->next->y - a->y) / (a->next->x - a->x) -
               (b->next->y - b->y) / (b->next->x - b->x) <
           0;
  }

public:
  explicit Earcut(std::vector<unsigned> &out) : out(out) {}
  // Takes x and y pairs. Each of `ends` is where a contour stops, and the first
  // contour is the outline.
  void cut(const double *p, const std::vector<unsigned> &ends) {
    const unsigned outline = ends[0];
    Node *outer = link(p, 0, outline, true);
    if (!outer || outer->next == outer->prev)
      return;
    if (ends.size() > 1) {
      std::vector<Node *> holes;
      for (size_t i = 1; i < ends.size(); ++i)
        if (Node *hole = link(p, ends[i - 1], ends[i], false)) {
          hole->alone = hole == hole->next;
          holes.push_back(leftmost(hole));
        }
      std::stable_sort(holes.begin(), holes.end(), before);
      indexEdges(outer, outer);
      merging = true;
      for (Node *hole : holes)
        outer = mergeHole(hole, outer);
      merging = false;
      outer = filter(outer);
    }
    if (ends.back() > 80) {
      double maxX = minX = p[0], maxY = minY = p[1];
      for (unsigned i = 1; i < outline; ++i) {
        minX = std::min(minX, p[2 * i]);
        minY = std::min(minY, p[2 * i + 1]);
        maxX = std::max(maxX, p[2 * i]);
        maxY = std::max(maxY, p[2 * i + 1]);
      }
      const double size = std::max(maxX - minX, maxY - minY);
      scale = size != 0 ? 32767 / size : 0;
    }
    halves.push_back(outer);
    while (!halves.empty()) {
      Node *next = halves.back();
      halves.pop_back();
      clip(next);
    }
  }
};
#pragma clang fp contract(on)
} // namespace cpp3

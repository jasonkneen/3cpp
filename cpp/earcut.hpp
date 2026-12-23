#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <deque>
#include <limits>
#include <vector>
// Divides an outline with holes into triangles. A port of Mapbox's earcut
// 3.0.2, the version three.js itself bundles (src/extras/lib/earcut.js, not
// the current npm package, which cuts ears in a different order), see
// earcut.LICENSE. It must choose the same triangles in the same order, so
// keep every test and the order of every sum as they are there.
namespace cpp3 {
// Whether points are in line depends on both products rounding alike, and on
// every sum here happening in the written order -- an optimizer is free to
// fuse a*b+c into one rounding (contract) or reorder a chain of +/- into a
// different one (reassociate) otherwise, and either can flip a near-zero
// area's sign (so a different ear, or a different hole bridge) on one
// platform's compiler and not another's, even from the same source.
#pragma clang fp contract(off)
#pragma clang fp reassociate(off)
class Earcut {
  struct Node {
    unsigned i;
    double x, y;
    Node *prev = nullptr, *next = nullptr;
    int32_t z = 0;
    Node *prevZ = nullptr, *nextZ = nullptr;
    bool steiner = false;
  };
  std::deque<Node> nodes;
  std::vector<unsigned> &out;
  double minX = 0, minY = 0, invSize = 0;

  Node *create(unsigned i, double x, double y) {
    nodes.push_back({i, x, y});
    return &nodes.back();
  }
  Node *insert(unsigned i, double x, double y, Node *last) {
    Node *p = create(i, x, y);
    if (!last) {
      p->prev = p;
      p->next = p;
    } else {
      p->next = last->next;
      p->prev = last;
      last->next->prev = p;
      last->next = p;
    }
    return p;
  }
  static void removeNode(Node *p) {
    p->next->prev = p->prev;
    p->prev->next = p->next;
    if (p->prevZ)
      p->prevZ->nextZ = p->nextZ;
    if (p->nextZ)
      p->nextZ->prevZ = p->prevZ;
  }
  static double area(const Node *p, const Node *q, const Node *r) {
    return (q->y - p->y) * (r->x - q->x) - (q->x - p->x) * (r->y - q->y);
  }
  static bool equals(const Node *a, const Node *b) {
    return a->x == b->x && a->y == b->y;
  }
  static int sign(double n) { return n > 0 ? 1 : n < 0 ? -1 : 0; }
  static bool onSegment(const Node *p, const Node *q, const Node *r) {
    return q->x <= std::max(p->x, r->x) && q->x >= std::min(p->x, r->x) &&
           q->y <= std::max(p->y, r->y) && q->y >= std::min(p->y, r->y);
  }
  static bool intersects(const Node *p1, const Node *q1, const Node *p2,
                         const Node *q2) {
    const int o1 = sign(area(p1, q1, p2)), o2 = sign(area(p1, q1, q2)),
              o3 = sign(area(p2, q2, p1)), o4 = sign(area(p2, q2, q1));
    if (o1 != o2 && o3 != o4)
      return true;
    if (o1 == 0 && onSegment(p1, p2, q1))
      return true;
    if (o2 == 0 && onSegment(p1, q2, q1))
      return true;
    if (o3 == 0 && onSegment(p2, p1, q2))
      return true;
    if (o4 == 0 && onSegment(p2, q1, q2))
      return true;
    return false;
  }
  static bool intersectsPolygon(const Node *a, const Node *b) {
    const Node *p = a;
    do {
      if (p->i != a->i && p->next->i != a->i && p->i != b->i &&
          p->next->i != b->i && intersects(p, p->next, a, b))
        return true;
      p = p->next;
    } while (p != a);
    return false;
  }
  static bool locallyInside(const Node *a, const Node *b) {
    return area(a->prev, a, a->next) < 0
               ? area(a, b, a->next) >= 0 && area(a, a->prev, b) >= 0
               : area(a, b, a->prev) < 0 || area(a, a->next, b) < 0;
  }
  static bool middleInside(const Node *a, const Node *b) {
    const Node *p = a;
    bool inside = false;
    const double px = (a->x + b->x) / 2, py = (a->y + b->y) / 2;
    do {
      if (((p->y > py) != (p->next->y > py)) && p->next->y != p->y &&
          (px < (p->next->x - p->x) * (py - p->y) / (p->next->y - p->y) + p->x))
        inside = !inside;
      p = p->next;
    } while (p != a);
    return inside;
  }
  static bool isValidDiagonal(const Node *a, const Node *b) {
    return a->next->i != b->i && a->prev->i != b->i &&
           !intersectsPolygon(a, b) &&
           ((locallyInside(a, b) && locallyInside(b, a) && middleInside(a, b) &&
             (area(a->prev, a, b->prev) || area(a, b->prev, b))) ||
            (equals(a, b) && area(a->prev, a, a->next) > 0 &&
             area(b->prev, b, b->next) > 0));
  }
  Node *splitPolygon(Node *a, Node *b) {
    Node *a2 = create(a->i, a->x, a->y), *b2 = create(b->i, b->x, b->y);
    Node *an = a->next, *bp = b->prev;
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
  // Removes collinear or duplicate points. Repeats a local sweep near the
  // last removal before moving on, since a removal can expose a new one.
  static Node *filterPoints(Node *start, Node *end = nullptr) {
    if (!start)
      return start;
    if (!end)
      end = start;
    Node *p = start;
    bool again;
    do {
      again = false;
      if (!p->steiner &&
          (equals(p, p->next) || area(p->prev, p, p->next) == 0)) {
        removeNode(p);
        p = end = p->prev;
        if (p == p->next)
          break;
        again = true;
      } else {
        p = p->next;
      }
    } while (again || p != end);
    return end;
  }
  static bool pointInTriangle(double ax, double ay, double bx, double by,
                              double cx, double cy, double px, double py) {
    return (cx - px) * (ay - py) >= (ax - px) * (cy - py) &&
           (ax - px) * (by - py) >= (bx - px) * (ay - py) &&
           (bx - px) * (cy - py) >= (cx - px) * (by - py);
  }
  static bool pointInTriangleExceptFirst(double ax, double ay, double bx,
                                         double by, double cx, double cy,
                                         double px, double py) {
    return !(ax == px && ay == py) &&
           pointInTriangle(ax, ay, bx, by, cx, cy, px, py);
  }
  static bool isEar(const Node *ear) {
    const Node *a = ear->prev, *b = ear, *c = ear->next;
    if (area(a, b, c) >= 0)
      return false;
    const double ax = a->x, bx = b->x, cx = c->x, ay = a->y, by = b->y,
                 cy = c->y;
    const double x0 = std::min({ax, bx, cx}), y0 = std::min({ay, by, cy}),
                 x1 = std::max({ax, bx, cx}), y1 = std::max({ay, by, cy});
    for (const Node *p = c->next; p != a; p = p->next)
      if (p->x >= x0 && p->x <= x1 && p->y >= y0 && p->y <= y1 &&
          pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, p->x, p->y) &&
          area(p->prev, p, p->next) >= 0)
        return false;
    return true;
  }
  static int32_t zOrder(double x, double y, double minX, double minY,
                        double invSize) {
    int32_t xi = int32_t((x - minX) * invSize),
            yi = int32_t((y - minY) * invSize);
    xi = (xi | (xi << 8)) & 0x00FF00FF;
    xi = (xi | (xi << 4)) & 0x0F0F0F0F;
    xi = (xi | (xi << 2)) & 0x33333333;
    xi = (xi | (xi << 1)) & 0x55555555;
    yi = (yi | (yi << 8)) & 0x00FF00FF;
    yi = (yi | (yi << 4)) & 0x0F0F0F0F;
    yi = (yi | (yi << 2)) & 0x33333333;
    yi = (yi | (yi << 1)) & 0x55555555;
    return xi | (yi << 1);
  }
  bool isEarHashed(const Node *ear) const {
    const Node *a = ear->prev, *b = ear, *c = ear->next;
    if (area(a, b, c) >= 0)
      return false;
    const double ax = a->x, bx = b->x, cx = c->x, ay = a->y, by = b->y,
                 cy = c->y;
    const double x0 = std::min({ax, bx, cx}), y0 = std::min({ay, by, cy}),
                 x1 = std::max({ax, bx, cx}), y1 = std::max({ay, by, cy});
    const int32_t minZ = zOrder(x0, y0, minX, minY, invSize),
                  maxZ = zOrder(x1, y1, minX, minY, invSize);
    const auto blocks = [&](const Node *p) {
      return p->x >= x0 && p->x <= x1 && p->y >= y0 && p->y <= y1 && p != a &&
             p != c &&
             pointInTriangleExceptFirst(ax, ay, bx, by, cx, cy, p->x, p->y) &&
             area(p->prev, p, p->next) >= 0;
    };
    const Node *p = ear->prevZ, *n = ear->nextZ;
    while (p && p->z >= minZ && n && n->z <= maxZ) {
      if (blocks(p))
        return false;
      p = p->prevZ;
      if (blocks(n))
        return false;
      n = n->nextZ;
    }
    while (p && p->z >= minZ) {
      if (blocks(p))
        return false;
      p = p->prevZ;
    }
    while (n && n->z <= maxZ) {
      if (blocks(n))
        return false;
      n = n->nextZ;
    }
    return true;
  }
  // Simon Tatham's linked-list merge sort.
  static Node *sortLinked(Node *list) {
    unsigned numMerges, inSize = 1;
    do {
      Node *p = list, *tail = nullptr, *e = nullptr;
      list = nullptr;
      numMerges = 0;
      while (p) {
        ++numMerges;
        Node *q = p;
        unsigned pSize = 0;
        for (unsigned i = 0; i < inSize; ++i) {
          ++pSize;
          q = q->nextZ;
          if (!q)
            break;
        }
        unsigned qSize = inSize;
        while (pSize > 0 || (qSize > 0 && q)) {
          if (pSize != 0 && (qSize == 0 || !q || p->z <= q->z)) {
            e = p;
            p = p->nextZ;
            --pSize;
          } else {
            e = q;
            q = q->nextZ;
            --qSize;
          }
          if (tail)
            tail->nextZ = e;
          else
            list = e;
          e->prevZ = tail;
          tail = e;
        }
        p = q;
      }
      tail->nextZ = nullptr;
      inSize *= 2;
    } while (numMerges > 1);
    return list;
  }
  void indexCurve(Node *start) {
    Node *p = start;
    do {
      if (p->z == 0)
        p->z = zOrder(p->x, p->y, minX, minY, invSize);
      p->prevZ = p->prev;
      p->nextZ = p->next;
      p = p->next;
    } while (p != start);
    p->prevZ->nextZ = nullptr;
    p->prevZ = nullptr;
    sortLinked(p);
  }
  void triangle(const Node *a, const Node *b, const Node *c) {
    out.insert(out.end(), {a->i, b->i, c->i});
  }
  // Cures small local self-intersections throughout the polygon.
  Node *cureLocalIntersections(Node *start) {
    Node *p = start;
    do {
      Node *a = p->prev, *b = p->next->next;
      if (!equals(a, b) && intersects(a, p, p->next, b) &&
          locallyInside(a, b) && locallyInside(b, a)) {
        triangle(a, p, b);
        removeNode(p);
        removeNode(p->next);
        p = start = b;
      }
      p = p->next;
    } while (p != start);
    return filterPoints(p);
  }
  // A last resort: find a diagonal that splits the polygon in two, and
  // triangulate each half independently.
  void splitEarcut(Node *start) {
    Node *a = start;
    do {
      Node *b = a->next->next;
      while (b != a->prev) {
        if (a->i != b->i && isValidDiagonal(a, b)) {
          Node *c = splitPolygon(a, b);
          a = filterPoints(a, a->next);
          c = filterPoints(c, c->next);
          earcutLinked(a, 0);
          earcutLinked(c, 0);
          return;
        }
        b = b->next;
      }
      a = a->next;
    } while (a != start);
  }
  // The main ear-slicing loop. `pass` escalates through filtering, then
  // curing local self-intersections, then splitting, each only once.
  void earcutLinked(Node *ear, int pass) {
    if (!ear)
      return;
    if (!pass && invSize)
      indexCurve(ear);
    Node *stop = ear;
    while (ear->prev != ear->next) {
      Node *prev = ear->prev, *next = ear->next;
      if (invSize ? isEarHashed(ear) : isEar(ear)) {
        triangle(prev, ear, next);
        removeNode(ear);
        // Skipping the vertex after the one just cut off leads to fewer
        // sliver triangles.
        ear = stop = next->next;
        continue;
      }
      ear = next;
      if (ear == stop) {
        if (!pass) {
          earcutLinked(filterPoints(ear), 1);
        } else if (pass == 1) {
          ear = cureLocalIntersections(filterPoints(ear));
          earcutLinked(ear, 2);
        } else if (pass == 2) {
          splitEarcut(ear);
        }
        break;
      }
    }
  }
  static bool compareXYSlope(const Node *a, const Node *b) {
    if (a->x != b->x)
      return a->x < b->x;
    if (a->y != b->y)
      return a->y < b->y;
    const double aSlope = (a->next->y - a->y) / (a->next->x - a->x),
                 bSlope = (b->next->y - b->y) / (b->next->x - b->x);
    return aSlope < bSlope;
  }
  static bool sectorContainsSector(const Node *m, const Node *p) {
    return area(m->prev, m, p->prev) < 0 && area(p->next, m, m->next) < 0;
  }
  // David Eberly's algorithm for a bridge between a hole and the outer ring.
  static Node *findHoleBridge(Node *hole, Node *outerNode) {
    Node *p = outerNode;
    const double hx = hole->x, hy = hole->y;
    double qx = -std::numeric_limits<double>::infinity();
    Node *m = nullptr;
    if (equals(hole, p))
      return p;
    do {
      if (equals(hole, p->next))
        return p->next;
      else if (hy <= p->y && hy >= p->next->y && p->next->y != p->y) {
        const double x =
            p->x + (hy - p->y) * (p->next->x - p->x) / (p->next->y - p->y);
        if (x <= hx && x > qx) {
          qx = x;
          m = p->x < p->next->x ? p : p->next;
          if (x == hx)
            return m;
        }
      }
      p = p->next;
    } while (p != outerNode);
    if (!m)
      return nullptr;
    const Node *stop = m;
    // mx/my fix the triangle to the candidate found above; m itself keeps
    // moving as a closer point is found, but the triangle it was found in
    // must not.
    const double mx = m->x, my = m->y;
    double tanMin = std::numeric_limits<double>::infinity();
    p = m;
    do {
      if (hx >= p->x && p->x >= mx && hx != p->x &&
          pointInTriangle(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy,
                          p->x, p->y)) {
        const double tan = std::abs(hy - p->y) / (hx - p->x);
        if (locallyInside(p, hole) &&
            (tan < tanMin ||
             (tan == tanMin &&
              (p->x > m->x || (p->x == m->x && sectorContainsSector(m, p)))))) {
          m = p;
          tanMin = tan;
        }
      }
      p = p->next;
    } while (p != stop);
    return m;
  }
  Node *eliminateHole(Node *hole, Node *outerNode) {
    Node *bridge = findHoleBridge(hole, outerNode);
    if (!bridge)
      return outerNode;
    Node *bridgeReverse = splitPolygon(bridge, hole);
    filterPoints(bridgeReverse, bridgeReverse->next);
    return filterPoints(bridge, bridge->next);
  }
  static Node *getLeftmost(Node *start) {
    Node *p = start, *leftmost = start;
    do {
      if (p->x < leftmost->x || (p->x == leftmost->x && p->y < leftmost->y))
        leftmost = p;
      p = p->next;
    } while (p != start);
    return leftmost;
  }
  // Links every hole into the outer loop, leftmost first, producing one
  // ring with no holes left to triangulate.
  Node *eliminateHoles(const double *p, const std::vector<unsigned> &ends,
                       Node *outerNode) {
    std::vector<Node *> queue;
    for (size_t i = 1; i < ends.size(); ++i) {
      // A hole with no points left (three.js samples a single-point path to
      // an empty contour) links to nothing; three's own code never meets one
      // since it only reaches here from a shape that does have a sampled
      // hole, so skip it rather than dereference a null list.
      if (ends[i - 1] == ends[i])
        continue;
      Node *list = link(p, ends[i - 1], ends[i], false);
      if (list == list->next)
        list->steiner = true;
      queue.push_back(getLeftmost(list));
    }
    std::stable_sort(queue.begin(), queue.end(), compareXYSlope);
    for (Node *hole : queue)
      outerNode = eliminateHole(hole, outerNode);
    return outerNode;
  }
  static double signedArea(const double *p, unsigned start, unsigned end) {
    double sum = 0;
    for (unsigned i = start, j = end - 1; i < end; j = i++)
      sum += (p[2 * j] - p[2 * i]) * (p[2 * i + 1] + p[2 * j + 1]);
    return sum;
  }
  // Builds a circular doubly linked list from the points, in the requested
  // winding order.
  Node *link(const double *p, unsigned start, unsigned end, bool clockwise) {
    Node *last = nullptr;
    if (clockwise == (signedArea(p, start, end) > 0))
      for (unsigned i = start; i < end; ++i)
        last = insert(i, p[2 * i], p[2 * i + 1], last);
    else
      for (unsigned i = end; i-- > start;)
        last = insert(i, p[2 * i], p[2 * i + 1], last);
    if (last && equals(last, last->next)) {
      removeNode(last);
      last = last->next;
    }
    return last;
  }

public:
  explicit Earcut(std::vector<unsigned> &out) : out(out) {}
  // Takes x and y pairs. Each of `ends` is where a contour stops, and the
  // first contour is the outline.
  void cut(const double *p, const std::vector<unsigned> &ends) {
    const unsigned outerLen = ends[0];
    Node *outer = link(p, 0, outerLen, true);
    if (!outer || outer->next == outer->prev)
      return;
    if (ends.size() > 1)
      outer = eliminateHoles(p, ends, outer);
    const unsigned total = ends.back();
    if (total > 80) {
      double maxX, maxY;
      minX = maxX = p[0];
      minY = maxY = p[1];
      for (unsigned i = 1; i < outerLen; ++i) {
        const double x = p[2 * i], y = p[2 * i + 1];
        minX = std::min(minX, x);
        minY = std::min(minY, y);
        maxX = std::max(maxX, x);
        maxY = std::max(maxY, y);
      }
      const double size = std::max(maxX - minX, maxY - minY);
      invSize = size != 0 ? 32767 / size : 0;
    } else {
      invSize = 0;
    }
    earcutLinked(outer, 0);
  }
};
#pragma clang fp reassociate(on)
#pragma clang fp contract(on)
} // namespace cpp3

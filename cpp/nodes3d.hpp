// Transform nodes as fixed blocks of memory that never move while a
// JavaScript handle points at them. JS calls alloc/free/attach/detach as
// Object3D is built and reparented; add() and remove() in src/core.js mirror
// a scene's `children` array into these links as they happen, so C++ walks
// its own tree and no per-object JavaScript loop has to run the frame.
//
// A record's bytes must live where the embedding already shares memory with
// JavaScript (wasm linear memory on the web; the Mac's shared::memory arena;
// whatever the Windows and Linux hosts use) -- not plain process memory, or
// no ArrayBuffer can ever see it. heapAlloc/heapFree below are that one seam:
// every target but Emscripten (where `new` already lands in shared memory)
// must define them before including this header, typically by forwarding to
// the pointer-is-an-offset arena it already has for everything else.
#pragma once
#include "scene.hpp"
#include "world.hpp"
#include <cmath>
#include <memory>
#include <vector>
using namespace cpp3;

namespace nodes3d {
#ifndef NODES3D_HEAP
#define NODES3D_HEAP
inline void *heapAlloc(size_t n) { return ::operator new(n); }
inline void heapFree(void *p) { ::operator delete(p); }
// What nodeAddress() below subtracts to turn a chunk's real pointer into
// the byte offset JS's own view of this same memory needs. Emscripten's
// pointers already are such offsets (base 0, the default here); a target
// whose heapAlloc hands out real addresses into a shared arena -- the
// Mac's shared::memory(), and anything else built on cpp/arena.hpp -- must
// override this to that arena's own base, the same one heapFree already
// subtracts before calling shared::release().
inline void *heapBase() { return nullptr; }
#endif

constexpr unsigned chunkRecords = 4096;
// Chunks are allocated once and kept forever: an id's address never changes,
// so a JS handle can cache it across any number of other allocations.
struct Pool {
  std::vector<Node *> chunks;
  std::vector<Id> free;
  unsigned count = 0;
  Node &at(Id id) {
    return chunks[(id - 1) / chunkRecords][(id - 1) % chunkRecords];
  }
};
inline Pool pool;

inline void reset(Node &n) {
  n = Node{};
  n.quaternion[3] = 1;
  n.scale[0] = n.scale[1] = n.scale[2] = 1;
  n.matrix[0] = n.matrix[5] = n.matrix[10] = n.matrix[15] = 1;
  n.world[0] = n.world[5] = n.world[10] = n.world[15] = 1;
  // Matches Object3D's own defaults: visible, composing its own matrix and
  // world each frame, but casting and receiving no shadow until asked.
  n.flags = Shown | OwnMatrix | WorldUpdates;
  n.layers = 1;
}
// Id zero is never given out, so a default-constructed handle means none.
inline Id alloc() {
  if (!pool.free.empty()) {
    const Id id = pool.free.back();
    pool.free.pop_back();
    reset(pool.at(id));
    return id;
  }
  const Id id = ++pool.count;
  if ((id - 1) % chunkRecords == 0)
    pool.chunks.push_back(
        static_cast<Node *>(heapAlloc(sizeof(Node) * chunkRecords)));
  reset(pool.at(id));
  return id;
}
// Leaves a node's own fields and children alone: the caller frees both.
inline void detach(Id id) {
  Node &n = pool.at(id);
  if (!n.parent)
    return;
  if (n.before)
    pool.at(n.before).after = n.after;
  else
    pool.at(n.parent).first = n.after;
  if (n.after)
    pool.at(n.after).before = n.before;
  else
    pool.at(n.parent).last = n.before;
  n.parent = n.before = n.after = 0;
}
// Appends to the end of parent's children, the order Object3D.add keeps.
inline void attach(Id parent, Id id) {
  detach(id);
  Node &p = pool.at(parent), &n = pool.at(id);
  n.parent = parent;
  n.before = p.last;
  n.after = 0;
  if (p.last)
    pool.at(p.last).after = id;
  else
    p.first = id;
  p.last = id;
}
// A freed slot can be handed straight back out by the next alloc(), so any
// child still pointing at it as a parent would end up attached to whatever
// that slot becomes next. Orphan them instead of freeing them: a dropped
// subtree is usually unreachable together, but the handles collect in an
// unspecified order, so each one must be safe to free on its own, whichever
// of parent or child goes first.
inline void free(Id id) {
  detach(id);
  Node &n = pool.at(id);
  for (Id c = n.first, next; c; c = next) {
    next = pool.at(c).after;
    pool.at(c).parent = pool.at(c).before = pool.at(c).after = 0;
  }
  n.first = n.last = 0;
  pool.free.push_back(id);
}
// a*b, Hamilton product, matching gl-matrix's quat.multiply (and so
// Quaternion.multiplyQuaternions): the convention math.js's setFromEuler
// already relies on.
inline void quatMultiply(double *out, const double *a, const double *b) {
  const double ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const double bx = b[0], by = b[1], bz = b[2], bw = b[3];
  out[0] = ax * bw + aw * bx + ay * bz - az * by;
  out[1] = ay * bw + aw * by + az * bx - ax * bz;
  out[2] = az * bw + aw * bz + ax * by - ay * bx;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
}
// position.euler/order -> quaternion, run once per order axis exactly as
// Quaternion.setFromEuler's loop does (identity, then one axis-quaternion
// multiplied in per letter of the order) -- same algorithm as math.js,
// just where rotation.x/y/z's own writes already left euler and order, so
// nothing needs to leave JS to get a fresh quaternion out of them.
inline void resolveQuaternion(Node &n) {
  if (!(n.flags & QuatStale))
    return;
  static const int kOrders[6][3] = {{0, 1, 2}, {0, 2, 1}, {1, 0, 2},
                                    {1, 2, 0}, {2, 0, 1}, {2, 1, 0}};
  const int *axes = kOrders[n.order];
  double q[4] = {0, 0, 0, 1};
  for (int k = 0; k < 3; k++) {
    const int axis = axes[k];
    const double angle = n.euler[axis] / 2;
    double step[4] = {0, 0, 0, std::cos(angle)};
    step[axis] = std::sin(angle);
    double next[4];
    quatMultiply(next, q, step);
    std::copy_n(next, 4, q);
  }
  std::copy_n(q, 4, n.quaternion);
  n.flags &= ~QuatStale;
}
// position, quaternion, scale -> matrix, matching Matrix4.compose.
inline void compose(Node &n) {
  resolveQuaternion(n);
  const double *p = n.position, *q = n.quaternion, *s = n.scale;
  const double x = q[0], y = q[1], z = q[2], w = q[3];
  const double x2 = x + x, y2 = y + y, z2 = z + z;
  const double xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2,
               zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  double *m = n.matrix;
  m[0] = (1 - (yy + zz)) * s[0];
  m[1] = (xy + wz) * s[0];
  m[2] = (xz - wy) * s[0];
  m[3] = 0;
  m[4] = (xy - wz) * s[1];
  m[5] = (1 - (xx + zz)) * s[1];
  m[6] = (yz + wx) * s[1];
  m[7] = 0;
  m[8] = (xz + wy) * s[2];
  m[9] = (yz - wx) * s[2];
  m[10] = (1 - (xx + yy)) * s[2];
  m[11] = 0;
  m[12] = p[0];
  m[13] = p[1];
  m[14] = p[2];
  m[15] = 1;
}
// Composes this node (if it owns its matrix) and places it under its already
// current parent link -- the one-node step Object3D.updateWorldMatrix(up,
// false) takes for each ancestor it climbs.
inline void place(Id id) {
  Node &n = pool.at(id);
  if ((n.flags & OwnMatrix) && !(n.flags & HookCompose))
    compose(n);
  if (n.parent)
    multiply(n.world, pool.at(n.parent).world, n.matrix);
  else
    std::copy_n(n.matrix, 16, n.world);
}
// place(), then every child the same way -- the down pass, over the whole
// subtree, in one call. A node with its own script (HookMatrix) is left
// untouched along with its subtree: the caller must drive both from
// JavaScript instead, the way an overridden updateWorldMatrix does today.
inline void updateSubtree(Id id) {
  place(id);
  for (Id c = pool.at(id).first; c; c = pool.at(c).after)
    if (!(pool.at(c).flags & HookMatrix))
      updateSubtree(c);
}

API unsigned nodeAlloc() { return alloc(); }
API void nodeFree(unsigned id) { free(id); }
API void nodeAttach(unsigned parent, unsigned id) { attach(parent, id); }
API void nodeDetach(unsigned id) { detach(id); }
// The byte offset of node `id` into whatever buffer JS's own view of this
// memory is based at -- heapBase() above (see NODES3D_HEAP) is that base,
// zero by default since Emscripten's pointers already are such offsets.
API uintptr_t nodeAddress(unsigned id) {
  return reinterpret_cast<uintptr_t>(&pool.at(id)) -
         reinterpret_cast<uintptr_t>(heapBase());
}
API void nodePlace(unsigned id) { place(id); }
// Just position/quaternion/scale -> matrix, for Object3D.updateMatrix()'s
// own default: unlike place(), this never touches world or the parent link.
API void nodeCompose(unsigned id) { compose(pool.at(id)); }
// Checked before any quaternion read or write touches the record: a no-op
// unless rotation.x/y/z wrote euler/order more recently, in which case
// this is the one call that catches it up.
API void nodeResolveQuaternion(unsigned id) { resolveQuaternion(pool.at(id)); }
API void worldUpdate(unsigned root) { updateSubtree(root); }
// Byte offsets JS needs to address each field of its own record, so src/core.js
// never hardcodes world.hpp's layout. out[0] is sizeof(Node).
API void nodeLayout(unsigned *out) {
  out[0] = sizeof(Node);
  out[1] = offsetof(Node, position);
  out[2] = offsetof(Node, quaternion);
  out[3] = offsetof(Node, scale);
  out[4] = offsetof(Node, matrix);
  out[5] = offsetof(Node, world);
  out[6] = offsetof(Node, renderOrder);
  out[7] = offsetof(Node, kind);
  out[8] = offsetof(Node, flags);
  out[9] = offsetof(Node, layers);
  out[10] = offsetof(Node, parent);
  out[11] = offsetof(Node, geometry);
  out[12] = offsetof(Node, materials);
  out[13] = offsetof(Node, detail);
  out[14] = offsetof(Node, first);
  out[15] = offsetof(Node, after);
  out[16] = offsetof(Node, euler);
  out[17] = offsetof(Node, order);
}
} // namespace nodes3d

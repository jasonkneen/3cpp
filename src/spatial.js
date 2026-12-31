import { bounds, engine, indices, values } from "./engine.js";
import { Vector3 as V, Matrix4 } from "./math.js";
const axes = ["x", "y", "z"];
// Object3D's default raycast() (matches three: a no-op, left for Mesh/
// Points/Line to override). Exported so core.js's Object3D can hold this
// exact reference and Raycaster below can detect a real override with a
// plain `!==`, without importing Object3D and creating a cycle.
export function baseRaycast(/* raycaster, intersects */) {}
// Mesh's own real picking, so Mesh.prototype.raycast = meshRaycast below is
// something a subclass's `super.raycast(raycaster, intersects)` can
// actually call into (matches three: Mesh.prototype.raycast does the real
// ray/geometry test, not a no-op left for the renderer alone to consult).
// Used as a method, so `this` is the mesh; also called directly by
// Raycaster.intersectObjects below for an object that never overrode
// raycast at all.
export function meshRaycast(raycaster, out) {
  const o = this;
  const g = o.geometry,
    { position } = g.attributes;
  if (!position) return;
  if (!g.boundingBox) g.computeBoundingBox();
  const target = new Float64Array(30);
  raycaster.ray.origin.toArray(target);
  raycaster.ray.direction.toArray(target, 3);
  target[6] = raycaster.near;
  target[7] = raycaster.far;
  target.set(o.matrixWorld.elements, 8);
  g.boundingBox.min.toArray(target, 24);
  g.boundingBox.max.toArray(target, 27);
  const near = [
    target,
    o.isInstancedMesh ? Float64Array.from(o.instanceMatrix.array) : null,
    o.isInstancedMesh ? o.count : 1,
  ];
  if (!engine.reach(...near)) return;
  const index = indices(g),
    { start, count } = g.drawRange;
  const n = engine.strike(
    ...near,
    values(position, 3, Float64Array),
    position.count,
    index,
    start,
    Math.min(index?.length ?? position.count, start + count),
    o.material.side ?? 0,
  );
  const hits = new Float64Array(12 * n);
  if (n) engine.struck(hits);
  for (let i = 0; i < hits.length; i += 12) {
    const [a, b, c, faceIndex, copy] = hits.subarray(i + 7, i + 12);
    out.push({
      distance: hits[i],
      point: new V().fromArray(hits, i + 1),
      object: o,
      faceIndex,
      face: { normal: new V().fromArray(hits, i + 4), a, b, c },
      instanceId: o.isInstancedMesh ? copy : undefined,
    });
  }
}
export class Vector4 {
  isVector4 = true;
  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.set(x, y, z, w);
  }
  set(x, y, z, w) {
    Object.assign(this, { x, y, z, w });
    return this;
  }
  get width() {
    return this.z;
  }
  set width(v) {
    this.z = v;
  }
  get height() {
    return this.w;
  }
  set height(v) {
    this.w = v;
  }
  clone() {
    return new Vector4().copy(this);
  }
  copy(v) {
    return this.set(v.x, v.y, v.z, v.w);
  }
  equals(v) {
    return this.x === v.x && this.y === v.y && this.z === v.z && this.w === v.w;
  }
  multiplyScalar(n) {
    return this.set(this.x * n, this.y * n, this.z * n, this.w * n);
  }
  floor() {
    return this.set(...this.toArray().map(Math.floor));
  }
  fromArray(a, i = 0) {
    return this.set(a[i], a[i + 1], a[i + 2], a[i + 3]);
  }
  toArray(a = [], i = 0) {
    for (const k of ["x", "y", "z", "w"]) a[i++] = this[k];
    return a;
  }
  // The four small helpers below exist for SkinnedMesh.applyBoneTransform's
  // sake (src/skeleton.js) - matching Vector3's own shape for the same ops.
  setScalar(s) {
    return this.set(s, s, s, s);
  }
  getComponent(i) {
    return this[axes[i] ?? "w"];
  }
  addScaledVector(v, s) {
    return this.set(
      this.x + v.x * s,
      this.y + v.y * s,
      this.z + v.z * s,
      this.w + v.w * s,
    );
  }
  fromBufferAttribute(a, i) {
    return this.set(...[0, 1, 2, 3].map((k) => a.getComponent(i, k)));
  }
  applyMatrix4(m) {
    const e = m.elements;
    return this.set(
      ...[0, 1, 2, 3].map(
        (i) =>
          this.x * e[i] +
          this.y * e[i + 4] +
          this.z * e[i + 8] +
          this.w * e[i + 12],
      ),
    );
  }
}
export class Spherical {
  constructor(r = 1, phi = 0, theta = 0) {
    this.set(r, phi, theta);
  }
  set(radius, phi, theta) {
    Object.assign(this, { radius, phi, theta });
    return this;
  }
  makeSafe() {
    this.phi = Math.max(1e-6, Math.min(Math.PI - 1e-6, this.phi));
    return this;
  }
  setFromVector3(v) {
    return this.setFromCartesianCoords(v.x, v.y, v.z);
  }
  setFromCartesianCoords(x, y, z) {
    const r = Math.hypot(x, y, z);
    return this.set(r, r ? Math.acos(y / r) : 0, r ? Math.atan2(x, z) : 0);
  }
}
export class Box3 {
  isBox3 = true;
  toJSON() { return {min:this.min.toArray(),max:this.max.toArray()}; }
  fromJSON(data) {
    this.min.fromArray(data.min);
    this.max.fromArray(data.max);
    return this;
  }
  setFromArray(a) {
    this.makeEmpty();
    const v = new V();
    for (let i = 0; i + 2 < a.length; i += 3)
      this.expandByPoint(v.fromArray(a, i));
    return this;
  }
  constructor(
    min = new V().setScalar(Infinity),
    max = new V().setScalar(-Infinity),
  ) {
    this.min = min;
    this.max = max;
  }
  set(a, b) {
    this.min.copy(a);
    this.max.copy(b);
    return this;
  }
  copy(b) {
    return this.set(b.min, b.max);
  }
  clone() {
    return new Box3().copy(this);
  }
  makeEmpty() {
    this.min.setScalar(Infinity);
    this.max.setScalar(-Infinity);
    return this;
  }
  isEmpty() {
    return axes.some((k) => this.max[k] < this.min[k]);
  }
  expandByPoint(v) {
    for (const k of axes) {
      this.min[k] = Math.min(this.min[k], v[k]);
      this.max[k] = Math.max(this.max[k], v[k]);
    }
    return this;
  }
  expandByScalar(s) {
    for (const k of axes) {
      this.min[k] -= s;
      this.max[k] += s;
    }
    return this;
  }
  setFromPoints(ps) {
    this.makeEmpty();
    for (const p of ps) this.expandByPoint(p);
    return this;
  }
  setFromBufferAttribute(a) {
    const b = bounds(a);
    this.min.fromArray(b);
    this.max.fromArray(b, 3);
    return this;
  }
  setFromCenterAndSize(c, s) {
    return this.set(c, c).expandByVector(s.clone().multiplyScalar(0.5));
  }
  expandByVector(v) {
    this.min.sub(v);
    this.max.add(v);
    return this;
  }
  union(b) {
    for (const k of axes) {
      this.min[k] = Math.min(this.min[k], b.min[k]);
      this.max[k] = Math.max(this.max[k], b.max[k]);
    }
    return this;
  }
  translate(v) {
    this.min.add(v);
    this.max.add(v);
    return this;
  }
  applyMatrix4(m) {
    if (this.isEmpty()) return this;
    const b = this.clone();
    this.makeEmpty();
    for (let i = 0; i < 8; i++) {
      const v = new V();
      axes.forEach((k, j) => (v[k] = (i & (1 << j) ? b.max : b.min)[k]));
      this.expandByPoint(v.applyMatrix4(m));
    }
    return this;
  }
  setFromObject(o, precise = false) {
    return this.makeEmpty().expandByObject(o, precise);
  }
  // Each object places itself on the parent matrix as it stands, like Three.
  expandByObject(o, precise = false) {
    o.updateWorldMatrix(false, false);
    const g = o.geometry;
    if (g) {
      const p = g.attributes.position;
      if (precise && p && !o.isInstancedMesh && !o.isBatchedMesh) {
        const v = new V();
        for (let i = 0; i < p.count; i++) {
          if (o.isMesh) o.getVertexPosition(i, v);
          else v.fromBufferAttribute(p, i);
          this.expandByPoint(v.applyMatrix4(o.matrixWorld));
        }
      } else {
        // A skinned, instanced or batched mesh keeps a box of its own, which
        // covers its bones or copies. Its geometry only knows the bind pose.
        const owner = o.boundingBox === undefined ? g : o;
        if (!owner.boundingBox) owner.computeBoundingBox();
        this.union(new Box3().copy(owner.boundingBox).applyMatrix4(o.matrixWorld));
      }
    }
    for (const child of o.children) this.expandByObject(child, precise);
    return this;
  }
  getCenter(out) {
    return this.isEmpty()
      ? out.setScalar(0)
      : out.copy(this.min).add(this.max).multiplyScalar(0.5);
  }
  getSize(out) {
    return this.isEmpty()
      ? out.setScalar(0)
      : out.subVectors(this.max, this.min);
  }
  getBoundingSphere(out) {
    if (this.isEmpty()) return out.makeEmpty();
    this.getCenter(out.center);
    out.radius = this.getSize(new V()).length() / 2;
    return out;
  }
  containsPoint(p) {
    return axes.every((k) => p[k] >= this.min[k] && p[k] <= this.max[k]);
  }
  intersectsBox(b) {
    return axes.every(
      (k) => b.max[k] >= this.min[k] && b.min[k] <= this.max[k],
    );
  }
  clampPoint(p, out) {
    for (const k of axes)
      out[k] = Math.max(this.min[k], Math.min(this.max[k], p[k]));
    return out;
  }
  distanceToPoint(p) {
    return this.clampPoint(p, new V()).distanceTo(p);
  }
  intersectsSphere(s) {
    return this.distanceToPoint(s.center) <= s.radius;
  }
}
export class Sphere {
  isSphere = true;
  toJSON() { return {radius:this.radius,center:this.center.toArray()}; }
  fromJSON(data) {
    this.center.fromArray(data.center);
    this.radius = data.radius;
    return this;
  }
  constructor(center = new V(), radius = -1) {
    Object.assign(this, { center, radius });
  }
  set(c, r) {
    this.center.copy(c);
    this.radius = r;
    return this;
  }
  clone() {
    return new Sphere().copy(this);
  }
  copy(s) {
    return this.set(s.center, s.radius);
  }
  makeEmpty() {
    this.center.setScalar(0);
    this.radius = -1;
    return this;
  }
  isEmpty() {
    return this.radius < 0;
  }
  distanceToPoint(point) {
    return this.center.distanceTo(point) - this.radius;
  }
  clampPoint(point, out) {
    out.copy(point);
    if (point.distanceToSquared(this.center) > this.radius * this.radius)
      out
        .sub(this.center)
        .normalize()
        .multiplyScalar(this.radius)
        .add(this.center);
    return out;
  }
  setFromPoints(points, center) {
    if (center) this.center.copy(center);
    else new Box3().setFromPoints(points).getCenter(this.center);
    this.radius = 0;
    for (const p of points)
      this.radius = Math.max(this.radius, p.distanceTo(this.center));
    return this;
  }
  applyMatrix4(m) {
    const e = m.elements;
    this.center.applyMatrix4(m);
    this.radius *= Math.max(
      ...[0, 4, 8].map((i) => Math.hypot(e[i], e[i + 1], e[i + 2])),
    );
    return this;
  }
  containsPoint(p) {
    return this.center.distanceTo(p) <= this.radius;
  }
  intersectsSphere(s) {
    return this.center.distanceTo(s.center) <= this.radius + s.radius;
  }
  union(s) {
    if (s.radius < 0) return this;
    if (this.isEmpty()) return this.copy(s);
    const dist = this.center.distanceTo(s.center);
    if (dist + s.radius <= this.radius) return this;
    if (dist + this.radius <= s.radius) return this.copy(s);
    const next = (this.radius + dist + s.radius) / 2;
    this.center.addScaledVector(
      s.center.clone().sub(this.center),
      (next - this.radius) / dist,
    );
    this.radius = next;
    return this;
  }
  expandByPoint(p) {
    return this.union(new Sphere(p, 0));
  }
}
export { Plane } from "./math.js";
export class Triangle {
  constructor(a = new V(), b = new V(), c = new V()) {
    Object.assign(this, { a, b, c });
  }
  set(a, b, c) {
    this.a.copy(a);
    this.b.copy(b);
    this.c.copy(c);
    return this;
  }
  setFromPointsAndIndices(points,a,b,c) {
    return this.set(points[a],points[b],points[c]);
  }
  setFromAttributeAndIndices(attr,a,b,c) {
    this.a.fromBufferAttribute(attr,a);
    this.b.fromBufferAttribute(attr,b);
    this.c.fromBufferAttribute(attr,c);
    return this;
  }
  static getNormal(a, b, c, out) {
    return out.subVectors(b, a).cross(c.clone().sub(a)).normalize();
  }
  getNormal(out) {
    return Triangle.getNormal(this.a, this.b, this.c, out);
  }
  closestPointToPoint(p, out) {
    const { a, b, c } = this,
      ab = b.clone().sub(a),
      ac = c.clone().sub(a),
      ap = p.clone().sub(a);
    const u = ab.dot(ab),
      v = ac.dot(ac),
      w = ab.dot(ac),
      det = u * v - w * w;
    const s = (v * ab.dot(ap) - w * ac.dot(ap)) / det,
      t = (u * ac.dot(ap) - w * ab.dot(ap)) / det;
    if (s >= 0 && t >= 0 && s + t <= 1)
      return out.copy(a).addScaledVector(ab, s).addScaledVector(ac, t);
    let best = Infinity;
    for (const [x, y] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const d = y.clone().sub(x),
        f = Math.max(
          0,
          Math.min(1, p.clone().sub(x).dot(d) / (d.lengthSq() || 1)),
        ),
        q = x.clone().addScaledVector(d, f),
        dist = q.distanceTo(p);
      if (dist < best) {
        best = dist;
        out.copy(q);
      }
    }
    return out;
  }
}
export class Ray {
  constructor(origin = new V(), direction = new V(0, 0, -1)) {
    Object.assign(this, { origin, direction });
  }
  set(o, d) {
    this.origin.copy(o);
    this.direction.copy(d);
    return this;
  }
  copy(r) {
    return this.set(r.origin, r.direction);
  }
  clone() {
    return new Ray().copy(this);
  }
  at(t, out) {
    return out.copy(this.origin).addScaledVector(this.direction, t);
  }
  applyMatrix4(m) {
    this.origin.applyMatrix4(m);
    this.direction.transformDirection(m);
    return this;
  }
  intersectPlane(p, out) {
    const dot = p.normal.dot(this.direction),
      dist = p.distanceToPoint(this.origin);
    if (!dot) return !dist ? out.copy(this.origin) : null;
    return -dist / dot >= 0 ? this.at(-dist / dot, out) : null;
  }
  intersectSphere(s, out) {
    const delta = s.center.clone().sub(this.origin),
      t = delta.dot(this.direction),
      d = s.radius * s.radius - delta.lengthSq() + t * t;
    if (d < 0) return null;
    const root = Math.sqrt(d);
    return t + root < 0
      ? null
      : this.at(t - root >= 0 ? t - root : t + root, out);
  }
  intersectBox(b, out) {
    let lo = -Infinity,
      hi = Infinity;
    for (const k of axes) {
      const d = this.direction[k],
        o = this.origin[k];
      if (!d) {
        if (o < b.min[k] || o > b.max[k]) return null;
        continue;
      }
      const a = (b.min[k] - o) / d,
        z = (b.max[k] - o) / d;
      lo = Math.max(lo, Math.min(a, z));
      hi = Math.min(hi, Math.max(a, z));
    }
    return hi < Math.max(0, lo) ? null : this.at(lo < 0 ? hi : lo, out);
  }
  intersectTriangle(a, b, c, cull, out) {
    const e = b.clone().sub(a),
      f = c.clone().sub(a),
      p = this.direction.clone().cross(f),
      det = e.dot(p);
    if (cull ? det <= 0 : !det) return null;
    const s = this.origin.clone().sub(a),
      u = s.dot(p) / det;
    if (u < 0 || u > 1) return null;
    const q = s.cross(e),
      v = this.direction.dot(q) / det;
    if (v < 0 || u + v > 1) return null;
    const t = f.dot(q) / det;
    return t < 0 ? null : this.at(t, out);
  }
}
export class Layers {
  mask = 1;
  set(i) {
    this.mask = 1 << i;
  }
  enable(i) {
    this.mask |= 1 << i;
  }
  disable(i) {
    this.mask &= ~(1 << i);
  }
  enableAll() {
    this.mask = -1;
  }
  disableAll() {
    this.mask = 0;
  }
  toggle(i) {
    this.mask ^= 1 << i;
  }
  isEnabled(i) {
    return !!(this.mask & (1 << i));
  }
  test(other) {
    return !!(this.mask & other.mask);
  }
}
export class Raycaster {
  constructor(o, d, near = 0, far = Infinity) {
    this.ray = new Ray(o, d);
    this.params={Mesh:{},Line:{threshold:1},LOD:{},Points:{threshold:1},Sprite:{}};
    Object.assign(this, { near, far });
    this.layers = new Layers();
  }
  set(o, d) {
    this.ray.set(o, d);
  }
  setFromXRController(controller) {
    this.ray.origin.setFromMatrixPosition(controller.matrixWorld);
    this.ray.direction.set(0,0,-1).transformDirection(controller.matrixWorld);
    return this;
  }
  setFromCamera(p, c) {
    c.updateWorldMatrix(true, false);
    const unproject = (z) =>
      new V(p.x, p.y, z)
        .applyMatrix4(c.projectionMatrix.clone().invert())
        .applyMatrix4(c.matrixWorld);
    const o = c.isOrthographicCamera
      ? unproject((c.near + c.far) / (c.near - c.far))
      : c.getWorldPosition(new V());
    this.set(o, unproject(0.5).sub(o).normalize());
    this.camera = c;
  }
  intersectObject(o, recursive = true, out = []) {
    return this.intersectObjects([o], recursive, out);
  }
  intersectObjects(objects, recursive = true, out = []) {
    const visit = (o) => {
      if (o.layers.mask & this.layers.mask) {
        // Mesh.prototype.raycast is meshRaycast (the real ray/geometry
        // test), so this always reaches real picking for a Mesh, whether
        // it's the shared default or a subclass's own override calling
        // super.raycast(). Only a bare Object3D used purely as a group
        // (isMesh/isPoints/isLine false, no raycast at all) has nothing to
        // call here.
        if (o.raycast) o.raycast(this, out);
      }
      if (recursive) for (const c of o.children) visit(c);
    };
    for (const o of objects) visit(o);
    return out.sort((a, b) => a.distance - b.distance);
  }
}

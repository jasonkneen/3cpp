import { Box3, Sphere } from "./spatial.js";
import earcut from "earcut";
import { bounds, engine, indices, values } from "./engine.js";
import { Vector2, Vector3, Matrix4 } from "./math.js";
const tau = 2 * Math.PI;
export class Events {
  #listeners = new Map();
  addEventListener(k, f) {
    if (!this.#listeners.has(k)) this.#listeners.set(k, new Set());
    this.#listeners.get(k).add(f);
  }
  removeEventListener(k, f) {
    this.#listeners.get(k)?.delete(f);
  }
  dispatchEvent(e) {
    for (const f of [...(this.#listeners.get(e.type) ?? [])])
      f.call(this, { ...e, target: this });
  }
  dispose() {
    this.dispatchEvent({ type: "dispose" });
  }
}
export class BufferAttribute {
  isBufferAttribute = true;
  version = 0;
  updateRanges = [];
  addUpdateRange(start, count) {
    this.updateRanges.push({ start, count });
  }
  clearUpdateRanges() {
    this.updateRanges.length = 0;
  }
  constructor(array, itemSize, normalized = false) {
    Object.assign(this, {
      array,
      itemSize,
      normalized,
      count: array.length / itemSize,
    });
  }
  onUpload(fn) {
    this.onUploadCallback = fn;
    return this;
  }
  setUsage(u) {
    this.usage = u;
    return this;
  }
  set needsUpdate(v) {
    if (v) this.version++;
  }
  getComponent(i, j) {
    const value = this.array[i * this.itemSize + j];
    if (
      !this.normalized ||
      this.array instanceof Float32Array ||
      this.array instanceof Float64Array
    )
      return value;
    const signed =
      this.array instanceof Int8Array ||
      this.array instanceof Int16Array ||
      this.array instanceof Int32Array;
    return Math.max(
      -1,
      value / (2 ** (8 * this.array.BYTES_PER_ELEMENT - Number(signed)) - 1),
    );
  }
  getX(i) {
    return this.getComponent(i, 0);
  }
  getY(i) {
    return this.getComponent(i, 1);
  }
  getZ(i) {
    return this.getComponent(i, 2);
  }
  getW(i) {
    return this.getComponent(i, 3);
  }
  setX(i, x) {
    this.array[i * this.itemSize] = x;
    return this;
  }
  setZ(i, z) {
    this.array[i * this.itemSize + 2] = z;
    return this;
  }
  setY(i, y) {
    this.array[i * this.itemSize + 1] = y;
    return this;
  }
  setXY(i, x, y) {
    this.array.set([x, y], i * this.itemSize);
    return this;
  }
  setXYZ(i, x, y, z) {
    this.array.set([x, y, z], i * this.itemSize);
    return this;
  }
  clone() {
    return new this.constructor(
      this.array.slice(),
      this.itemSize,
      this.normalized,
    );
  }
}
export class Float32BufferAttribute extends BufferAttribute {
  constructor(a, n, b) {
    super(new Float32Array(a), n, b);
  }
}
export class InstancedBufferAttribute extends BufferAttribute {
  isInstancedBufferAttribute = true;
}
export class BufferGeometry extends Events {
  morphAttributes = {};
  applyQuaternion(q) {
    return this.applyMatrix4(
      new Matrix4().compose(new Vector3(), q, new Vector3(1, 1, 1)),
    );
  }
  clearGroups() {
    this.groups.length = 0;
  }
  isBufferGeometry = true;
  attributes = {};
  index = null;
  groups = [];
  drawRange = { start: 0, count: Infinity };
  userData = {};
  boundingSphere = null;
  boundingBox = null;
  setFromPoints(points) {
    return this.setAttribute(
      "position",
      new Float32BufferAttribute(
        points.flatMap((v) => [v.x, v.y, v.z ?? 0]),
        3,
      ),
    );
  }
  setAttribute(k, v) {
    this.attributes[k] = v;
    return this;
  }
  deleteAttribute(k) {
    delete this.attributes[k];
    return this;
  }
  getAttribute(k) {
    return this.attributes[k];
  }
  setIndex(ix) {
    this.index = Array.isArray(ix)
      ? new BufferAttribute(Uint32Array.from(ix), 1)
      : ix;
    return this;
  }
  addGroup(start, count, materialIndex = 0) {
    this.groups.push({ start, count, materialIndex });
  }
  setDrawRange(start, count) {
    this.drawRange = { start, count };
  }
  copy(source) {
    const g = this;
    g.attributes = {};
    for (const [k, v] of Object.entries(source.attributes))
      g.setAttribute(k, v.clone());
    g.index = source.index?.clone() ?? null;
    g.groups = source.groups.map((x) => ({ ...x }));
    g.drawRange = { ...source.drawRange };
    g.boundingBox = source.boundingBox?.clone() ?? null;
    g.boundingSphere = source.boundingSphere?.clone() ?? null;
    return g;
  }
  clone() {
    return new BufferGeometry().copy(this);
  }
  toNonIndexed() {
    if (!this.index) return this;
    const g = new BufferGeometry();
    for (const [k, a] of Object.entries(this.attributes)) {
      const n = a.itemSize,
        values = new a.array.constructor(this.index.count * n);
      this.index.array.forEach((i, j) =>
        values.set(a.array.subarray(i * n, i * n + n), j * n),
      );
      g.setAttribute(k, new BufferAttribute(values, n, a.normalized));
    }
    g.groups = this.groups.map((x) => ({ ...x }));
    return g;
  }
  rotateX(angle) {
    return this.applyMatrix4(new Matrix4().makeRotationX(angle));
  }
  rotateY(angle) {
    return this.applyMatrix4(new Matrix4().makeRotationY(angle));
  }
  rotateZ(angle) {
    return this.applyMatrix4(new Matrix4().makeRotationZ(angle));
  }
  scale(x, y, z) {
    return this.applyMatrix4(new Matrix4().makeScale(x, y, z));
  }
  center() {
    this.computeBoundingBox();
    const c = this.boundingBox.getCenter(new Vector3());
    this.translate(-c.x, -c.y, -c.z);
    this.computeBoundingBox();
    return this;
  }
  translate(x, y, z) {
    return this._move(new Matrix4().makeTranslation(x, y, z), null);
  }
  applyMatrix4(m) {
    return this._move(m, this.attributes.normal);
  }
  _move(m, normal) {
    const { position } = this.attributes,
      n = position.count,
      from = [position, normal].map((a) => a && values(a, 3, Float64Array)),
      to = from.map((a) => a && new Float64Array(a.length));
    engine.transform(...from, n, Float64Array.from(m.elements), ...to);
    [position, normal].forEach((a, k) => {
      if (!a) return;
      if (!a.data && a.itemSize === 3) a.array.set(to[k]);
      else
        for (let i = 0; i < n; i++)
          a.setXYZ(i, ...to[k].subarray(3 * i, 3 * i + 3));
      a.needsUpdate = true;
    });
    this.boundingSphere = this.boundingBox = null;
    return this;
  }
  computeBoundingBox() {
    this._measure();
  }
  computeBoundingSphere() {
    const b = this._measure();
    this.boundingSphere = new Sphere(new Vector3().fromArray(b, 6), b[9]);
  }
  _measure() {
    const b = bounds(this.attributes.position);
    this.boundingBox = new Box3(
      new Vector3().fromArray(b),
      new Vector3().fromArray(b, 3),
    );
    return b;
  }
  computeVertexNormals() {
    const { position } = this.attributes,
      index = indices(this),
      n = position.count,
      normals = new Float32Array(3 * n);
    if (
      !engine.normals(
        values(position, 3, Float64Array),
        n,
        index,
        index?.length ?? n,
        normals,
      )
    )
      throw RangeError("Index outside vertex array");
    this.setAttribute("normal", new BufferAttribute(normals, 3));
  }
  // Has the engine build a shape: Kind in cpp/shapes.hpp, by position.
  _shape(kind, numbers) {
    const sizes = new Uint32Array(3);
    engine.makeShape(kind, Float64Array.from(numbers), numbers.length, sizes);
    const [n, count, parts] = sizes,
      position = new Float32Array(3 * n),
      normal = new Float32Array(3 * n),
      uv = new Float32Array(2 * n),
      index = new Uint32Array(count),
      groups = new Uint32Array(2 * parts);
    engine.takeShape(position, normal, uv, index, groups);
    this.setAttribute("position", new Float32BufferAttribute(position, 3));
    this.setAttribute("normal", new Float32BufferAttribute(normal, 3));
    this.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    if (count) this.setIndex(new BufferAttribute(index, 1));
    for (let i = 0; i < parts; i++)
      if (groups[2 * i + 1]) this.addGroup(groups[2 * i], groups[2 * i + 1], i);
  }
  build(p, n, uv, idx) {
    this.setAttribute("position", new Float32BufferAttribute(p, 3));
    if (n) this.setAttribute("normal", new Float32BufferAttribute(n, 3));
    this.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    if (idx) this.setIndex(idx);
    return this;
  }
}
export function mergeGeometries(gs, useGroups = false) {
  const g = new BufferGeometry();
  for (const k of Object.keys(gs[0].attributes)) {
    const a = gs[0].attributes[k],
      data = new a.array.constructor(
        gs.reduce((n, x) => n + x.attributes[k].array.length, 0),
      );
    let offset = 0;
    for (const x of gs) {
      const arr = x.attributes[k].array;
      data.set(arr, offset);
      offset += arr.length;
    }
    g.setAttribute(k, new BufferAttribute(data, a.itemSize, a.normalized));
  }
  let base = 0,
    start = 0;
  const ix = [];
  gs.forEach((x, i) => {
    const count = x.index?.count ?? x.attributes.position.count;
    if (useGroups) g.addGroup(start, count, i);
    if (x.index) for (const j of x.index.array) ix.push(j + base);
    base += x.attributes.position.count;
    start += count;
  });
  if (ix.length) g.setIndex(ix);
  return g;
}
export class PlaneGeometry extends BufferGeometry {
  type = "PlaneGeometry";
  constructor(w = 1, h = 1, widthSegments = 1, heightSegments = 1) {
    super();
    this.parameters = { width: w, height: h, widthSegments, heightSegments };
    const steps = [widthSegments, heightSegments].map((n) =>
      Math.max(1, Math.floor(n)),
    );
    this._shape(0, [w, h, ...steps]);
  }
}
export class BoxGeometry extends BufferGeometry {
  type = "BoxGeometry";
  constructor(w = 1, h = 1, d = 1, ws = 1, hs = 1, ds = 1) {
    super();
    [ws, hs, ds] = [ws, hs, ds].map(Math.floor);
    this.parameters = {
      width: w,
      height: h,
      depth: d,
      widthSegments: ws,
      heightSegments: hs,
      depthSegments: ds,
    };
    this._shape(1, [w, h, d, ws, hs, ds]);
  }
}
export class RoundedBoxGeometry extends BoxGeometry {
  constructor(w, h, d, steps = 1, r = 0.1) {
    super(w, h, d);
    this.groups = [];
    this._shape(2, [w, h, d, Math.min(w / 2, h / 2, d / 2, r), 2 * steps + 1]);
    this.attributes = this.toNonIndexed().attributes;
    this.index = null;
  }
}
export class CylinderGeometry extends BufferGeometry {
  type = "CylinderGeometry";
  constructor(
    top = 1,
    bottom = 1,
    h = 1,
    segments = 32,
    rows = 1,
    open = false,
  ) {
    super();
    this.parameters = {
      height: h,
      radiusTop: top,
      radiusBottom: bottom,
      radialSegments: segments,
      heightSegments: rows,
      openEnded: open,
      thetaStart: 0,
      thetaLength: tau,
    };
    this._shape(3, [top, bottom, h, segments, rows, open]);
  }
}
export class ConeGeometry extends CylinderGeometry {
  constructor(r, h, ...args) {
    super(0, r, h, ...args);
  }
}
export class LatheGeometry extends BufferGeometry {
  constructor(profile, segments = 12) {
    super();
    this._shape(4, [segments, ...profile.flatMap(({ x, y }) => [x, y])]);
  }
}
export class CapsuleGeometry extends BufferGeometry {
  constructor(r = 1, h = 1, cap = 4, segments = 8) {
    super();
    this._shape(5, [r, h, cap, segments]);
  }
}
export class SphereGeometry extends BufferGeometry {
  type = "SphereGeometry";
  constructor(r = 1, w = 32, h = 16) {
    super();
    this.parameters = { radius: r, widthSegments: w, heightSegments: h };
    this._shape(6, [r, w, h]);
  }
}
export class TorusGeometry extends BufferGeometry {
  type = "TorusGeometry";
  constructor(r = 1, t = 0.4, rows = 12, cols = 48, arc = tau) {
    super();
    this._shape(7, [r, t, rows, cols, arc]);
  }
}
export class TorusKnotGeometry extends BufferGeometry {
  constructor(r = 1, t = 0.4, cols = 64, rows = 8, p = 2, q = 3) {
    super();
    this._shape(8, [r, t, cols, rows, p, q]);
  }
}
export class Path {
  constructor(points = []) {
    this.points = points.map((p) => [p.x, p.y]);
  }
  getPoints() {
    return this.points.map(([x, y]) => new Vector2(x, y));
  }
  absarc(x, y, r, start, end, clockwise = false) {
    for (const v of new EllipseCurve(
      x,
      y,
      r,
      r,
      start,
      end,
      clockwise,
    ).getPoints(24))
      this.lineTo(v.x, v.y);
    return this;
  }
  quadraticCurveTo(a, b, x, y) {
    const [u, v] = this.points.at(-1);
    for (let i = 1; i <= 12; i++) {
      const t = i / 12,
        s = 1 - t;
      this.lineTo(
        s * s * u + 2 * s * t * a + t * t * x,
        s * s * v + 2 * s * t * b + t * t * y,
      );
    }
    return this;
  }
  bezierCurveTo(a, b, c, d, x, y) {
    const [u, v] = this.points.at(-1);
    for (let i = 1; i <= 12; i++) {
      const t = i / 12,
        s = 1 - t;
      this.lineTo(
        s ** 3 * u + 3 * t * s * s * a + 3 * t * t * s * c + t ** 3 * x,
        s ** 3 * v + 3 * t * s * s * b + 3 * t * t * s * d + t ** 3 * y,
      );
    }
    return this;
  }
  points = [];
  moveTo(x, y) {
    this.points = [[x, y]];
    return this;
  }
  lineTo(x, y) {
    this.points.push([x, y]);
    return this;
  }
  closePath() {
    const p = this.points;
    if (p.at(-1).every((v, i) => v === p[0][i])) p.pop();
  }
}
export class Shape extends Path {
  holes = [];
}
export class ExtrudeGeometry extends BufferGeometry {
  constructor(
    shape,
    { depth = 1, bevelEnabled = false, bevelSize = 0, bevelThickness = 0 } = {},
  ) {
    super();
    const poly = shape.points.slice(),
      len = poly.length;
    const area = poly.reduce(
      (a, [x, y], i) =>
        a + x * poly[(i + 1) % len][1] - y * poly[(i + 1) % len][0],
      0,
    );
    if (area > 0) poly.reverse();
    const outline = poly.flat(),
      bevel = [bevelEnabled, bevelSize, bevelThickness];
    this._shape(12, [depth, ...bevel, len, ...outline, ...earcut(outline)]);
  }
}
export class InterleavedBuffer extends BufferAttribute {
  isInterleavedBuffer = true;
  constructor(data, stride) {
    super(data, stride);
    this.stride = stride;
  }
}
export class InterleavedBufferAttribute {
  isInterleavedBufferAttribute = true;
  constructor(data, itemSize, offset, normalized = false) {
    Object.assign(this, { data, itemSize, offset, normalized });
  }
  get count() {
    return this.data.count;
  }
  get array() {
    return this.data.array;
  }
  set needsUpdate(v) {
    this.data.needsUpdate = v;
  }
  getComponent(i, j) {
    return this.array[i * this.data.stride + this.offset + j];
  }
  getX(i) {
    return this.getComponent(i, 0);
  }
  getY(i) {
    return this.getComponent(i, 1);
  }
  getZ(i) {
    return this.getComponent(i, 2);
  }
  getW(i) {
    return this.getComponent(i, 3);
  }
  setXYZ(i, x, y, z) {
    this.array.set([x, y, z], this.data.stride * i + this.offset);
    return this;
  }
  setXY(i, x, y) {
    this.array.set([x, y], this.data.stride * i + this.offset);
    return this;
  }
  clone() {
    const a = new this.array.constructor(this.count * this.itemSize);
    for (let i = 0; i < this.count; i++)
      for (let j = 0; j < this.itemSize; j++)
        a[i * this.itemSize + j] = this.getComponent(i, j);
    return new BufferAttribute(a, this.itemSize, this.normalized);
  }
}
export class InstancedBufferGeometry extends BufferGeometry {
  isInstancedBufferGeometry = true;
  instanceCount = Infinity;
  copy(source) {
    Object.assign(this, source.clone());
    this.instanceCount = source.instanceCount ?? Infinity;
    return this;
  }
}
export class EllipseCurve {
  constructor(
    x = 0,
    y = 0,
    rx = 1,
    ry = 1,
    start = 0,
    end = tau,
    clockwise = false,
    rotation = 0,
  ) {
    let sweep = end - start;
    if (Math.abs(sweep) >= tau) sweep = tau;
    else if (sweep < 0) sweep += tau;
    if (clockwise && sweep) sweep = sweep === tau ? -tau : sweep - tau;
    Object.assign(this, { x, y, rx, ry, start, sweep, rotation });
  }
  getPoint(t, out = new Vector2()) {
    const a = this.start + t * this.sweep,
      c = Math.cos(this.rotation),
      s = Math.sin(this.rotation),
      u = this.rx * Math.cos(a),
      v = this.ry * Math.sin(a);
    return out.set(this.x + c * u - s * v, this.y + s * u + c * v);
  }
  getPoints(n = 5) {
    return Array.from({ length: n + 1 }, (_, i) => this.getPoint(i / n));
  }
}
export class ShapeGeometry extends BufferGeometry {
  constructor(shapes, segments = 12) {
    super();
    const p = [],
      n = [],
      uv = [],
      idx = [];
    for (const [i, shape] of (Array.isArray(shapes)
      ? shapes
      : [shapes]
    ).entries()) {
      const base = p.length / 3,
        start = idx.length,
        flat = [],
        holes = [];
      for (const contour of [shape, ...shape.holes]) {
        if (contour !== shape) holes.push(flat.length / 2);
        for (const { x, y } of contour.getPoints(segments)) {
          flat.push(x, y);
          uv.push(x, y);
          p.push(x, y, 0);
          n.push(0, 0, 1);
        }
      }
      for (const k of earcut(flat, holes)) idx.push(base + k);
      this.addGroup(start, idx.length - start, i);
    }
    this.build(p, n, uv, idx);
  }
}
export class CircleGeometry extends BufferGeometry {
  constructor(r = 1, segments = 32, start = 0, span = tau) {
    super();
    this._shape(9, [r, Math.max(3, Math.floor(segments)), start, span]);
  }
}
export class RingGeometry extends BufferGeometry {
  constructor(
    inner = 0.5,
    outer = 1,
    segments = 32,
    rows = 1,
    start = 0,
    span = tau,
  ) {
    super();
    this._shape(10, [inner, outer, segments, rows, start, span]);
  }
}
export class EdgesGeometry extends BufferGeometry {
  constructor(g, angle = 1) {
    super();
    const { position } = g.attributes,
      index = indices(g);
    const n = engine.edges(
      values(position, 3, Float64Array),
      position.count,
      index,
      index?.length ?? position.count,
      Math.cos((angle * Math.PI) / 180),
    );
    const lines = new Float32Array(3 * n),
      none = () => new Float32Array(0);
    engine.takeShape(
      lines,
      none(),
      none(),
      new Uint32Array(0),
      new Uint32Array(0),
    );
    this.setAttribute("position", new Float32BufferAttribute(lines, 3));
  }
}

export class OctahedronGeometry extends BufferGeometry {
  constructor(r = 1, detail = 0) {
    super();
    this._shape(11, [8, r, detail]);
  }
}
export class IcosahedronGeometry extends BufferGeometry {
  constructor(r = 1, detail = 0) {
    super();
    this._shape(11, [20, r, detail]);
  }
}
export class DodecahedronGeometry extends BufferGeometry {
  constructor(r = 1, detail = 0) {
    super();
    this._shape(11, [12, r, detail]);
  }
}
export class TetrahedronGeometry extends BufferGeometry {
  constructor(r = 1, detail = 0) {
    super();
    this._shape(11, [4, r, detail]);
  }
}

export class CatmullRomCurve3 {
  constructor(
    points = [],
    closed = false,
    curveType = "centripetal",
    tension = 0.5,
  ) {
    Object.assign(this, { points, closed, curveType, tension });
  }
  getPoint(t, out = new Vector3()) {
    const ps = this.points,
      n = ps.length;
    if (n < 2) throw Error("A curve requires two points");
    const u = Math.max(0, Math.min(1, t)) * (this.closed ? n : n - 1),
      i = Math.min(Math.floor(u), this.closed ? n - 1 : n - 2),
      s = u - i;
    const at = (k) => (this.closed ? ps[(k + n) % n] : ps[k]);
    const b = at(i),
      c = at(i + 1),
      a = at(i - 1) ?? b.clone().multiplyScalar(2).sub(c),
      d = at(i + 2) ?? c.clone().multiplyScalar(2).sub(b);
    const gap = (x, y) =>
      Math.max(
        1e-5,
        x.distanceTo(y) ** (this.curveType === "chordal" ? 1 : 0.5),
      );
    const h = gap(a, b),
      j = gap(b, c),
      k = gap(c, d);
    for (const axis of ["x", "y", "z"]) {
      const A = a[axis],
        B = b[axis],
        C = c[axis],
        D = d[axis],
        uniform = this.curveType === "catmullrom";
      const m = uniform
        ? this.tension * (C - A)
        : j * ((B - A) / h + (C - B) / j - (C - A) / (h + j));
      const q = uniform
        ? this.tension * (D - B)
        : j * ((C - B) / j + (D - C) / k - (D - B) / (k + j));
      out[axis] =
        B + s * (m + s * (3 * (C - B) - 2 * m - q + s * (2 * (B - C) + m + q)));
    }
    return out;
  }
  getPoints(n = 5) {
    return Array.from({ length: n + 1 }, (_, i) => this.getPoint(i / n));
  }
  getTangent(t, out = new Vector3()) {
    return out
      .subVectors(this.getPoint(t + 0.0001), this.getPoint(t - 0.0001))
      .normalize();
  }
  getLengths(n = this.arcLengthDivisions ?? 200) {
    if (!this.needsUpdate && this._lengths?.length === n + 1)
      return this._lengths;
    const points = this.getPoints(n),
      lengths = [0];
    for (let i = 1; i <= n; i++)
      lengths.push(lengths[i - 1] + points[i].distanceTo(points[i - 1]));
    this.needsUpdate = false;
    return (this._lengths = lengths);
  }
  updateArcLengths() {
    this.needsUpdate = true;
    this.getLengths();
  }
  getLength() {
    return this.getLengths().at(-1);
  }
  getUtoTmapping(u, distance) {
    const a = this.getLengths(),
      d = distance ?? u * a.at(-1);
    if (d <= 0) return 0;
    if (d >= a.at(-1)) return 1;
    let lo = 0,
      hi = a.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (a[mid] <= d) lo = mid;
      else hi = mid;
    }
    return (lo + (d - a[lo]) / (a[hi] - a[lo])) / (a.length - 1);
  }
  getPointAt(u, out) {
    return this.getPoint(this.getUtoTmapping(u), out);
  }
  getTangentAt(u, out) {
    return this.getTangent(this.getUtoTmapping(u), out);
  }
}
export class TubeGeometry extends BufferGeometry {
  constructor(path, segments = 64, radius = 1, sides = 8, closed = false) {
    super();
    const rings = [];
    for (let i = 0; i <= segments; i++) {
      const t = closed && i === segments ? 0 : i / segments;
      rings.push(
        ...path.getPoint(t).toArray(),
        ...path.getTangent(t).toArray(),
      );
    }
    this._shape(13, [radius, sides, closed, ...rings]);
  }
}

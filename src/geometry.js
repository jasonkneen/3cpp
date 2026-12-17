import earcut from "earcut";
import { Vector3, Matrix3 } from "./math.js";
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
  setUsage(u) {
    this.usage = u;
    return this;
  }
  set needsUpdate(v) {
    if (v) this.version++;
  }
  getComponent(i, j) {
    return this.array[i * this.itemSize + j];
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
  isBufferGeometry = true;
  attributes = {};
  index = null;
  groups = [];
  drawRange = { start: 0, count: Infinity };
  userData = {};
  boundingSphere = null;
  boundingBox = null;
  setAttribute(k, v) {
    this.attributes[k] = v;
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
  clone() {
    const g = new BufferGeometry();
    for (const [k, v] of Object.entries(this.attributes))
      g.setAttribute(k, v.clone());
    g.index = this.index?.clone() ?? null;
    g.groups = this.groups.map((x) => ({ ...x }));
    g.drawRange = { ...this.drawRange };
    return g;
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
  translate(x, y, z) {
    const a = this.attributes.position;
    for (let i = 0; i < a.count; i++)
      a.setXYZ(i, a.getX(i) + x, a.getY(i) + y, a.getZ(i) + z);
    a.needsUpdate = true;
    this.boundingSphere = this.boundingBox = null;
    return this;
  }
  applyMatrix4(m) {
    const { position: p, normal: n } = this.attributes;
    const nm = new Matrix3().getNormalMatrix(m),
      v = new Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i)
        .applyMatrix4(m)
        .toArray(p.array, i * 3);
      if (n)
        v.fromBufferAttribute(n, i)
          .applyMatrix3(nm)
          .normalize()
          .toArray(n.array, i * 3);
    }
    p.needsUpdate = true;
    if (n) n.needsUpdate = true;
    this.boundingSphere = this.boundingBox = null;
    return this;
  }
  computeBoundingBox() {
    let min = new Vector3().setScalar(Infinity),
      max = new Vector3().setScalar(-Infinity);
    const p = this.attributes.position;
    for (let i = 0; i < p.count; i++)
      for (const [j, k] of ["x", "y", "z"].entries()) {
        const v = p.getComponent(i, j);
        min[k] = Math.min(min[k], v);
        max[k] = Math.max(max[k], v);
      }
    this.boundingBox = { min, max };
  }
  computeBoundingSphere() {
    this.computeBoundingBox();
    const { min, max } = this.boundingBox,
      center = min.clone().add(max).multiplyScalar(0.5);
    let radius = 0;
    const p = this.attributes.position,
      v = new Vector3();
    for (let i = 0; i < p.count; i++)
      radius = Math.max(radius, v.fromBufferAttribute(p, i).distanceTo(center));
    this.boundingSphere = { center, radius };
  }
  computeVertexNormals() {
    const p = this.attributes.position,
      ix = this.index?.array ?? Array.from({ length: p.count }, (_, i) => i),
      n = new Float32Array(p.count * 3);
    const v = (i) => new Vector3().fromBufferAttribute(p, i);
    for (let i = 0; i < ix.length; i += 3) {
      const a = v(ix[i]),
        normal = v(ix[i + 1])
          .sub(a)
          .cross(v(ix[i + 2]).sub(a));
      for (let j = i; j < i + 3; j++) {
        let k = ix[j] * 3;
        n[k] += normal.x;
        n[k + 1] += normal.y;
        n[k + 2] += normal.z;
      }
    }
    for (let i = 0; i < n.length; i += 3)
      new Vector3().fromArray(n, i).normalize().toArray(n, i);
    this.setAttribute("normal", new BufferAttribute(n, 3));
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
  constructor(w = 1, h = 1) {
    super();
    this.build(
      [-w / 2, h / 2, 0, w / 2, h / 2, 0, -w / 2, -h / 2, 0, w / 2, -h / 2, 0],
      [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      [0, 1, 1, 1, 0, 0, 1, 0],
      [0, 2, 1, 2, 3, 1],
    );
  }
}
export class BoxGeometry extends BufferGeometry {
  constructor(w = 1, h = 1, d = 1) {
    super();
    this.box([w, h, d], 0, 1);
  }
  box(dim, r, steps) {
    const p = [],
      n = [],
      uv = [],
      ix = [];
    for (let axis = 0; axis < 3; axis++)
      for (const sign of [1, -1]) {
        const start = ix.length;
        for (let y = 0; y <= steps; y++)
          for (let x = 0; x <= steps; x++) {
            const u = x / steps,
              v = y / steps,
              base = p.length / 3;
            const normal = [0, 0, 0];
            normal[axis] = sign;
            const row = (axis + 1) % 3,
              col = (axis + 2) % 3;
            normal[row] = sign * (2 * u - 1);
            normal[col] = 2 * v - 1;
            const unit = normal.map(
              (t) => Math.sign(t) * Math.max(0, Math.abs(t) - 1 / steps),
            );
            const size = Math.hypot(...unit) || 1;
            for (let j = 0; j < 3; j++) {
              const f = unit[j] / size;
              p.push(
                r
                  ? Math.sign(normal[j]) * (dim[j] / 2 - r) + r * f
                  : (normal[j] * dim[j]) / 2,
              );
              n.push(r ? f : j === axis ? sign : 0);
            }
            uv.push(u, v);
            if (x < steps && y < steps)
              ix.push(
                base,
                base + 1,
                base + steps + 1,
                base + 1,
                base + steps + 2,
                base + steps + 1,
              );
          }
        this.addGroup(start, ix.length - start, this.groups.length);
      }
    this.build(p, n, uv, ix);
  }
}
export class RoundedBoxGeometry extends BoxGeometry {
  constructor(w, h, d, steps = 1, r = 0.1) {
    super(w, h, d);
    this.groups = [];
    this.box([w, h, d], Math.min(w / 2, h / 2, d / 2, r), 2 * steps + 1);
    this.attributes = this.toNonIndexed().attributes;
    this.index = null;
  }
}
export class CylinderGeometry extends BufferGeometry {
  constructor(
    top = 1,
    bottom = 1,
    h = 1,
    segments = 32,
    rows = 1,
    open = false,
  ) {
    super();
    const p = [],
      n = [],
      uv = [],
      ix = [];
    for (let y = 0; y <= rows; y++)
      for (let x = 0; x <= segments; x++) {
        const u = x / segments,
          v = y / rows,
          s = Math.sin(u * tau),
          c = Math.cos(u * tau),
          r = top + (bottom - top) * v,
          i = p.length / 3,
          j = i + segments + 1;
        p.push(r * s, (0.5 - v) * h, r * c);
        n.push(...new Vector3(s, (bottom - top) / h, c).normalize().toArray());
        uv.push(u, 1 - v);
        if (y < rows && x < segments) {
          if (top || y) ix.push(i, j, i + 1);
          if (bottom || y < rows - 1) ix.push(j, j + 1, i + 1);
        }
      }
    this.addGroup(0, ix.length, 0);
    if (!open)
      for (const sign of [1, -1]) {
        const r = sign > 0 ? top : bottom;
        if (!r) continue;
        const start = ix.length,
          center = p.length / 3;
        p.push(0, (sign * h) / 2, 0);
        n.push(0, sign, 0);
        uv.push(0.5, 0.5);
        for (let i = 0; i <= segments; i++) {
          const t = (i * tau) / segments,
            s = Math.sin(t),
            c = Math.cos(t);
          p.push(r * s, (sign * h) / 2, r * c);
          n.push(0, sign, 0);
          uv.push(0.5 + 0.5 * c, 0.5 + 0.5 * sign * s);
          if (i) {
            let a = center + i;
            ix.push(center, sign > 0 ? a : a + 1, sign > 0 ? a + 1 : a);
          }
        }
        this.addGroup(start, ix.length - start, sign > 0 ? 1 : 2);
      }
    this.build(p, n, uv, ix);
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
    const p = [],
      n = [],
      uv = [],
      ix = [],
      len = profile.length;
    const slopes = profile
      .slice(1)
      .map((b, i) => new Vector3(b.y - profile[i].y, profile[i].x - b.x, 0));
    for (let i = 0; i <= segments; i++)
      for (let j = 0; j < len; j++) {
        const u = i / segments,
          s = Math.sin(u * tau),
          c = Math.cos(u * tau),
          { x, y } = profile[j],
          m = new Vector3();
        if (j) m.add(slopes[j - 1]);
        if (j < len - 1) m.add(slopes[j]);
        m.normalize();
        p.push(s * x, y, c * x);
        n.push(s * m.x, m.y, c * m.x);
        uv.push(u, j / (len - 1));
        const k = i * len + j;
        if (i < segments && j < len - 1)
          ix.push(k, k + len, k + 1, k + len, k + len + 1, k + 1);
      }
    this.build(p, n, uv, ix);
  }
}
export class CapsuleGeometry extends LatheGeometry {
  constructor(r = 1, h = 1, cap = 4, segments = 8) {
    const points = [];
    for (const sign of [-1, 1])
      for (let i = 0; i <= cap; i++) {
        const a = ((i / cap + (sign < 0 ? -1 : 0)) * Math.PI) / 2;
        points.push({
          x: a === -Math.PI / 2 ? 0 : r * Math.cos(a),
          y: (sign * h) / 2 + r * Math.sin(a),
        });
      }
    super(points, segments);
    for (const name of ["position", "normal"]) {
      const a = this.attributes[name];
      for (let i = 0; i < a.count; i++)
        a.setXYZ(i, -a.getZ(i), a.getY(i), a.getX(i));
    }
  }
}
export class SphereGeometry extends BufferGeometry {
  constructor(r = 1, w = 32, h = 16) {
    super();
    const p = [],
      n = [],
      uv = [],
      ix = [];
    for (let y = 0; y <= h; y++)
      for (let x = 0; x <= w; x++) {
        const u = x / w,
          v = y / h,
          s = Math.sin(v * Math.PI),
          d = [
            -s * Math.cos(u * tau),
            Math.cos(v * Math.PI),
            s * Math.sin(u * tau),
          ];
        n.push(...d);
        p.push(...d.map((t) => r * t));
        uv.push(u, 1 - v);
        const i = y * (w + 1) + x,
          j = i + w + 1;
        if (x < w && y < h) {
          if (y) ix.push(i + 1, i, j + 1);
          if (y < h - 1) ix.push(i, j, j + 1);
        }
      }
    this.build(p, n, uv, ix);
  }
}
export class TorusGeometry extends BufferGeometry {
  constructor(r = 1, t = 0.4, rows = 12, cols = 48, arc = tau) {
    super();
    const p = [],
      n = [],
      uv = [],
      ix = [];
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const u = i / cols,
          v = j / rows,
          a = arc * u,
          b = tau * v,
          s = Math.sin(a),
          c = Math.cos(a),
          k = j * (cols + 1) + i;
        n.push(c * Math.cos(b), s * Math.cos(b), Math.sin(b));
        p.push(
          c * (r + t * Math.cos(b)),
          s * (r + t * Math.cos(b)),
          t * Math.sin(b),
        );
        uv.push(u, v);
        if (i < cols && j < rows)
          ix.push(k, k + 1, k + cols + 1, k + 1, k + cols + 2, k + cols + 1);
      }
    this.build(p, n, uv, ix);
  }
}
export class TorusKnotGeometry extends BufferGeometry {
  constructor(r = 1, t = 0.4, cols = 64, rows = 8, p = 2, q = 3) {
    super();
    const pos = [],
      n = [],
      uv = [],
      ix = [];
    function path(a) {
      const b = (q * a) / p,
        h = r * (1 + 0.5 * Math.cos(b));
      return new Vector3(
        h * Math.cos(a),
        h * Math.sin(a),
        0.5 * r * Math.sin(b),
      );
    }
    for (let i = 0; i <= cols; i++) {
      const a = (tau * p * i) / cols,
        center = path(a),
        next = path(a + 0.01),
        tangent = next.clone().sub(center),
        binormal = tangent.clone().cross(next.add(center)).normalize(),
        normal = binormal.clone().cross(tangent).normalize();
      for (let j = 0; j <= rows; j++) {
        const b = (tau * j) / rows,
          unit = normal
            .clone()
            .multiplyScalar(-Math.cos(b))
            .addScaledVector(binormal, Math.sin(b)),
          k = i * (rows + 1) + j;
        n.push(...unit.toArray());
        pos.push(...center.clone().addScaledVector(unit, t).toArray());
        uv.push(i / cols, j / rows);
        if (i < cols && j < rows)
          ix.push(k, k + rows + 1, k + 1, k + rows + 1, k + rows + 2, k + 1);
      }
    }
    this.build(pos, n, uv, ix);
  }
}
export class Shape {
  points = [];
  moveTo(x, y) {
    this.points = [[x, y]];
  }
  lineTo(x, y) {
    this.points.push([x, y]);
  }
  closePath() {
    const p = this.points;
    if (p.at(-1).every((v, i) => v === p[0][i])) p.pop();
  }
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
    const cap = earcut(poly.flat());
    const p = [],
      uv = [];
    const emit = ([x, y, z], side = false) => {
      p.push(x, y, z);
      uv.push(x, side ? 1 - z : y);
    };
    const edgeNormals = poly.map(([x, y], i) => {
      const [a, b] = poly[(i + 1) % len],
        d = Math.hypot(a - x, b - y);
      return [(y - b) / d, (a - x) / d];
    });
    const ring = (z, size) =>
      poly.map(([x, y], i) => {
        const a = edgeNormals[(i + len - 1) % len],
          b = edgeNormals[i],
          dx = a[0] + b[0],
          dy = a[1] + b[1],
          d = Math.hypot(dx, dy);
        const f = d ? (size * Math.min(Math.SQRT2, 2 / d)) / d : 0;
        return [x + f * dx, y + f * dy, z];
      });
    const rings = bevelEnabled
      ? [
          ring(-bevelThickness, 0),
          ring(0, bevelSize),
          ring(depth, bevelSize),
          ring(depth + bevelThickness, 0),
        ]
      : [ring(0, 0), ring(depth, 0)];
    for (const i of cap.slice().reverse()) emit(rings[0][i]);
    for (const i of cap) emit(rings.at(-1)[i]);
    this.addGroup(0, p.length / 3, 0);
    for (let i = 0; i < len; i++) {
      const j = (i + 1) % len;
      for (let k = 1; k < rings.length; k++) {
        const a = rings[k - 1],
          b = rings[k];
        for (const pt of [a[j], a[i], b[j], a[i], b[i], b[j]]) emit(pt, true);
      }
    }
    this.addGroup(cap.length * 2, p.length / 3 - cap.length * 2, 1);
    this.build(p, null, uv);
    this.computeVertexNormals();
  }
}
export class OctahedronGeometry extends BufferGeometry {
  constructor(r = 1, detail = 0) {
    super();
    if (detail) throw Error("Octahedron subdivision unavailable");
    const p = [],
      uv = [];
    for (const y of [1, -1])
      for (let i = 0; i < 4; i++) {
        const start = (i * tau) / 4,
          end = start - (y * tau) / 4;
        p.push(
          0,
          r * y,
          0,
          r * Math.cos(start),
          0,
          r * Math.sin(start),
          r * Math.cos(end),
          0,
          r * Math.sin(end),
        );
        uv.push(0.5, 1, 0, 0, 1, 0);
      }
    this.build(p, null, uv);
    this.computeVertexNormals();
  }
}

import { Box3, Sphere } from "./spatial.js";
import earcut from "earcut";
import { Vector2, Vector3, Matrix3, Matrix4 } from "./math.js";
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
    this.boundingBox = new Box3(min, max);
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
    this.boundingSphere = new Sphere(center, radius);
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
  type = "PlaneGeometry";
  constructor(w = 1, h = 1, widthSegments = 1, heightSegments = 1) {
    super();
    this.parameters = { width: w, height: h, widthSegments, heightSegments };
    const cols = Math.max(1, Math.floor(widthSegments)),
      rows = Math.max(1, Math.floor(heightSegments));
    const positions = [],
      normals = [],
      uv = [],
      indices = [];
    for (let y = 0; y <= rows; y++)
      for (let x = 0; x <= cols; x++) {
        const u = x / cols,
          v = y / rows;
        positions.push(w * (u - 0.5), h * (0.5 - v), 0);
        normals.push(0, 0, 1);
        uv.push(u, 1 - v);
        if (x < cols && y < rows) {
          const a = y * (cols + 1) + x,
            b = a + cols + 1;
          indices.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
    this.build(positions, normals, uv, indices);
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
    const p = [],
      n = [],
      uv = [],
      ix = [];
    // Face order, axes and UV directions follow Three so textures and
    // tangent-dependent shading land the same way on every side.
    const plane = (u, v, axis, udir, vdir, width, height, depth, gx, gy) => {
      const first = p.length / 3,
        start = ix.length,
        point = [0, 0, 0];
      for (let iy = 0; iy <= gy; iy++)
        for (let jx = 0; jx <= gx; jx++) {
          point[u] = (jx / gx - 0.5) * width * udir;
          point[v] = (iy / gy - 0.5) * height * vdir;
          point[axis] = depth / 2;
          p.push(...point);
          point[u] = point[v] = 0;
          point[axis] = depth > 0 ? 1 : -1;
          n.push(...point);
          uv.push(jx / gx, 1 - iy / gy);
        }
      for (let iy = 0; iy < gy; iy++)
        for (let jx = 0; jx < gx; jx++) {
          const a = first + jx + (gx + 1) * iy,
            b = first + jx + (gx + 1) * (iy + 1);
          ix.push(a, b, a + 1, b, b + 1, a + 1);
        }
      this.addGroup(start, ix.length - start, this.groups.length);
    };
    plane(2, 1, 0, -1, -1, d, h, w, ds, hs);
    plane(2, 1, 0, 1, -1, d, h, -w, ds, hs);
    plane(0, 2, 1, 1, 1, w, d, h, ws, ds);
    plane(0, 2, 1, 1, -1, w, d, -h, ws, ds);
    plane(0, 1, 2, 1, -1, w, h, d, ws, hs);
    plane(0, 1, 2, -1, -1, w, h, -d, ws, hs);
    this.build(p, n, uv, ix);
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
  type = "SphereGeometry";
  constructor(r = 1, w = 32, h = 16) {
    super();
    this.parameters = { radius: r, widthSegments: w, heightSegments: h };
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
  type = "TorusGeometry";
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
    const p = [0, 0, 0],
      n = [0, 0, 1],
      uv = [0.5, 0.5],
      ix = [];
    segments = Math.max(3, Math.floor(segments));
    for (let i = 0; i <= segments; i++) {
      const t = start + (span * i) / segments,
        x = Math.cos(t),
        y = Math.sin(t);
      p.push(r * x, r * y, 0);
      n.push(0, 0, 1);
      uv.push(0.5 + x / 2, 0.5 + y / 2);
      if (i) ix.push(0, i, i + 1);
    }
    this.build(p, n, uv, ix);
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
    const p = [],
      n = [],
      uv = [],
      ix = [];
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= segments; i++) {
        const r = inner + ((outer - inner) * j) / rows,
          t = start + (span * i) / segments,
          x = r * Math.cos(t),
          y = r * Math.sin(t),
          k = p.length / 3,
          b = k + segments + 1;
        p.push(x, y, 0);
        n.push(0, 0, 1);
        uv.push(0.5 + x / (outer * 2), 0.5 + y / (outer * 2));
        if (i < segments && j < rows) ix.push(k, b, k + 1, b, b + 1, k + 1);
      }
    this.build(p, n, uv, ix);
  }
}
export class EdgesGeometry extends BufferGeometry {
  constructor(g, angle = 1) {
    super();
    const threshold = Math.cos((angle * Math.PI) / 180),
      edges = new Map(),
      p = g.attributes.position,
      ix = g.index?.array;
    const v = (i) => new Vector3().fromBufferAttribute(p, ix?.[i] ?? i),
      key = (v) =>
        v
          .toArray()
          .map((x) => Math.round(x * 1e4))
          .join(",");
    for (let i = 0; i + 2 < (ix?.length ?? p.count); i += 3) {
      const a = v(i),
        b = v(i + 1),
        c = v(i + 2),
        normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      if (!normal.lengthSq()) continue;
      for (const [u, w] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const k = [key(u), key(w)].sort().join("|"),
          other = edges.get(k);
        if (!other) edges.set(k, { u, w, normal, keep: true });
        else other.keep = other.normal.dot(normal) <= threshold;
      }
    }
    const lines = [];
    for (const { u, w, keep } of edges.values())
      if (keep) lines.push(...u.toArray(), ...w.toArray());
    this.setAttribute("position", new Float32BufferAttribute(lines, 3));
  }
}

// Generate faces of the small regular solids from supporting planes.
// Tessellate each face before radially projecting its vertices.
class Solid extends BufferGeometry {
  constructor(vertices, r, detail) {
    super();
    const sides = new Map(),
      p = [],
      n = [],
      uv = [],
      steps = detail + 1;
    const emit = (v) => {
      const u = v.clone().normalize();
      p.push(...u.clone().multiplyScalar(r).toArray());
      n.push(...u.toArray());
      uv.push(
        0.5 + Math.atan2(u.z, -u.x) / tau,
        0.5 + Math.asin(u.y) / Math.PI,
      );
    };
    for (let i = 0; i < vertices.length; i++)
      for (let j = 0; j < i; j++)
        for (let k = 0; k < j; k++) {
          const a = vertices[i],
            normal = vertices[j]
              .clone()
              .sub(a)
              .cross(vertices[k].clone().sub(a))
              .normalize();
          if (!normal.lengthSq()) continue;
          if (normal.dot(a) < 0) normal.multiplyScalar(-1);
          const distances = vertices.map((v) => normal.dot(v) - normal.dot(a));
          if (distances.some((d) => d > 1e-6)) continue;
          const ids = distances.flatMap((d, l) =>
            Math.abs(d) < 1e-6 ? [l] : [],
          );
          sides.set(ids.join(","), { normal, vs: ids.map((l) => vertices[l]) });
        }
    for (const { normal, vs } of sides.values()) {
      const center = vs
          .reduce((v, p) => v.add(p), new Vector3())
          .divideScalar(vs.length),
        u = vs[0].clone().sub(center),
        v = normal.clone().cross(u);
      const angle = (x) => Math.atan2(x.dot(v), x.dot(u));
      vs.sort((a, b) => angle(a) - angle(b));
      for (let i = 2; i < vs.length; i++) {
        const a = vs[0],
          ab = vs[i - 1].clone().sub(a),
          ac = vs[i].clone().sub(a);
        const point = (s, t) =>
          a
            .clone()
            .addScaledVector(ab, s / steps)
            .addScaledVector(ac, t / steps);
        for (let s = 0; s < steps; s++)
          for (let t = 0; t < steps - s; t++) {
            emit(point(s, t));
            emit(point(s + 1, t));
            emit(point(s, t + 1));
            if (s + t < steps - 1) {
              emit(point(s + 1, t));
              emit(point(s + 1, t + 1));
              emit(point(s, t + 1));
            }
          }
      }
    }
    this.build(p, n, uv);
    if (!detail) this.computeVertexNormals();
  }
}
function verticesOf(order) {
  const vs = [],
    phi = (1 + Math.sqrt(5)) / 2;
  for (const x of [-1, 1])
    for (const y of [-1, 1]) {
      if (order === 4) vs.push(new Vector3(x, y, x * y));
      else {
        const a = order === 20 ? x : x / phi,
          b = y * phi;
        vs.push(
          new Vector3(0, a, b),
          new Vector3(b, 0, a),
          new Vector3(a, b, 0),
        );
        if (order === 12)
          for (const z of [-1, 1]) vs.push(new Vector3(x, y, z));
      }
    }
  return vs;
}
export class OctahedronGeometry extends Solid {
  constructor(r = 1, d = 0) {
    super(
      [1, -1].flatMap((x) => [
        new Vector3(x, 0, 0),
        new Vector3(0, x, 0),
        new Vector3(0, 0, x),
      ]),
      r,
      d,
    );
  }
}
export class IcosahedronGeometry extends Solid {
  constructor(r = 1, d = 0) {
    super(verticesOf(20), r, d);
  }
}
export class DodecahedronGeometry extends Solid {
  constructor(r = 1, d = 0) {
    super(verticesOf(12), r, d);
  }
}
export class TetrahedronGeometry extends Solid {
  constructor(r = 1, d = 0) {
    super(verticesOf(4), r, d);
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
    const p = [],
      n = [],
      uv = [],
      ix = [];
    let axis, first;
    for (let i = 0; i <= segments; i++) {
      const u = i / segments,
        t = closed && i === segments ? 0 : u,
        pos = path.getPoint(t),
        dir = path.getTangent(t);
      axis ??=
        Math.abs(dir.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
      axis.addScaledVector(dir, -axis.dot(dir)).normalize();
      first ??= axis.clone();
      if (i === segments && closed) axis = first;
      const cross = dir.clone().cross(axis);
      for (let j = 0; j <= sides; j++) {
        const angle = (j * tau) / sides,
          v = axis
            .clone()
            .multiplyScalar(Math.cos(angle))
            .addScaledVector(cross, Math.sin(angle));
        const a = p.length / 3,
          b = a + sides + 1;
        n.push(...v.toArray());
        p.push(...pos.clone().addScaledVector(v, radius).toArray());
        uv.push(u, j / sides);
        if (j < sides && i < segments) ix.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
    this.build(p, n, uv, ix);
  }
}

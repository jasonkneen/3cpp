import { Box3, Sphere } from "./spatial.js";
import { bounds, engine, indices, values } from "./engine.js";
import { Vector2, Vector3, Matrix4, MathUtils } from "./math.js";
import { Shape } from "./curves.js";
import { StaticDrawUsage, FloatType } from "./constants.js";
export * from "./curves.js";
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
  hasEventListener(k, f) {
    return this.#listeners.get(k)?.has(f) ?? false;
  }
  dispatchEvent(e) {
    for (const f of [...(this.#listeners.get(e.type) ?? [])])
      f.call(this, { ...e, target: this });
  }
  dispose() {
    this.dispatchEvent({ type: "dispose" });
  }
}
// Three ships this under its own name; projects extend it directly
// ("class Car extends THREE.EventDispatcher"), so it has to be the same
// class real code attaches methods/fields onto, not a lookalike.
export { Events as EventDispatcher };
let bufferAttributeId = 0;
// Vertex loops go in C++: this reuses the same cpp/maths.hpp transform()
// entrypoint BufferGeometry.applyMatrix4's own _move() already calls,
// rather than looping per vertex in JS, for any itemSize-3 attribute
// (BufferAttribute or InterleavedBufferAttribute, both of which `values()`
// already knows how to read generically).
function transformAttribute(a, m) {
  const n = a.count;
  const from = values(a, 3, Float64Array);
  const to = new Float64Array(from.length);
  engine.transform(from, null, n, Float64Array.from(m.elements), to, null);
  for (let i = 0; i < n; i++) a.setXYZ(i, to[3 * i], to[3 * i + 1], to[3 * i + 2]);
  return a;
}
// Matches three: extends EventDispatcher (Events here), so dispose() and a
// project's own addEventListener('dispose', ...) actually work, not just
// named-but-inert.
export class BufferAttribute extends Events {
  isBufferAttribute = true;
  version = 0;
  updateRanges = [];
  name = "";
  usage = StaticDrawUsage;
  gpuType = FloatType;
  addUpdateRange(start, count) {
    this.updateRanges.push({ start, count });
  }
  clearUpdateRanges() {
    this.updateRanges.length = 0;
  }
  // Matches three: array is allowed to be undefined (count 0 then), not
  // just the common array+itemSize call shape -- a subclass like
  // InstancedInterleavedBuffer that forwards `super(array, stride)` must
  // not crash just because a caller (or this project's own introspection
  // tooling) constructs one with no args at all.
  constructor(array, itemSize, normalized = false) {
    super();
    Object.defineProperty(this, "id", { value: bufferAttributeId++ });
    Object.assign(this, {
      array,
      itemSize,
      normalized,
      count: array !== undefined ? array.length / itemSize : 0,
    });
  }
  // Real three defines this as a plain overridable method, not a setter --
  // onUpload(fn) below is 3cpp's existing shorthand for assigning it.
  onUploadCallback() {}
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
  copy(source) {
    this.name = source.name;
    this.array = new source.array.constructor(source.array);
    this.itemSize = source.itemSize;
    this.count = source.count;
    this.normalized = source.normalized;
    this.usage = source.usage;
    this.gpuType = source.gpuType;
    return this;
  }
  copyAt(index1, attribute, index2) {
    index1 *= this.itemSize;
    index2 *= attribute.itemSize;
    for (let i = 0; i < this.itemSize; i++)
      this.array[index1 + i] = attribute.array[index2 + i];
    return this;
  }
  copyArray(array) {
    this.array.set(array);
    return this;
  }
  // No matching C++ entrypoint for a plain 3x3 transform yet (unlike
  // applyMatrix4/applyNormalMatrix below, which reuse transform() from
  // cpp/maths.hpp): stays a JS loop. Rarer in practice (UV/2D warps) than
  // the 4x4 position/normal transforms above.
  applyMatrix3(m) {
    if (this.itemSize === 2) {
      const v = new Vector2();
      for (let i = 0; i < this.count; i++) {
        v.fromBufferAttribute(this, i).applyMatrix3(m);
        this.setXY(i, v.x, v.y);
      }
    } else if (this.itemSize === 3) {
      const v = new Vector3();
      for (let i = 0; i < this.count; i++) {
        v.fromBufferAttribute(this, i).applyMatrix3(m);
        this.setXYZ(i, v.x, v.y, v.z);
      }
    }
    return this;
  }
  // transform() in cpp/maths.hpp (the same entrypoint _move() already uses
  // for BufferGeometry.applyMatrix4) expects the real 4x4 model matrix and
  // derives its own inverse-transpose normal matrix *from* it. That matches
  // applyMatrix4(m)'s own contract (m is that same 4x4), but not
  // applyNormalMatrix(m)'s: m there is already the computed Matrix3 normal
  // matrix, not a 4x4 to derive one from, so only applyMatrix4 below can
  // reuse it; applyNormalMatrix and transformDirection stay JS loops.
  applyMatrix4(m) {
    return transformAttribute(this, m);
  }
  applyNormalMatrix(m) {
    const v = new Vector3();
    for (let i = 0; i < this.count; i++) {
      v.fromBufferAttribute(this, i).applyNormalMatrix(m);
      this.setXYZ(i, v.x, v.y, v.z);
    }
    return this;
  }
  transformDirection(m) {
    const v = new Vector3();
    for (let i = 0; i < this.count; i++) {
      v.fromBufferAttribute(this, i).transformDirection(m);
      this.setXYZ(i, v.x, v.y, v.z);
    }
    return this;
  }
  set(value, offset = 0) {
    this.array.set(value, offset);
    return this;
  }
  // The scale a normalized integer attribute's values are divided/multiplied
  // by to map to/from the GLSL [0,1]/[-1,1] float range. undefined for
  // float arrays (and anything else), which aren't scaled at all.
  _scale() {
    switch (this.array.constructor) {
      case Uint32Array:
        return 4294967295;
      case Uint16Array:
        return 65535;
      case Uint8Array:
      case Uint8ClampedArray:
        return 255;
      case Int32Array:
        return 2147483647;
      case Int16Array:
        return 32767;
      case Int8Array:
        return 127;
      default:
        return undefined;
    }
  }
  _denormalize(value) {
    const scale = this._scale();
    return scale === undefined ? value : Math.max(value / scale, -1);
  }
  _normalize(value) {
    const scale = this._scale();
    return scale === undefined ? value : Math.round(value * scale);
  }
  getComponent(i, j) {
    const value = this.array[i * this.itemSize + j];
    return this.normalized ? this._denormalize(value) : value;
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
  setComponent(i, j, value) {
    this.array[i * this.itemSize + j] = this.normalized
      ? this._normalize(value)
      : value;
    return this;
  }
  setX(i, x) {
    this.array[i * this.itemSize] = this.normalized ? this._normalize(x) : x;
    return this;
  }
  setZ(i, z) {
    this.array[i * this.itemSize + 2] = this.normalized
      ? this._normalize(z)
      : z;
    return this;
  }
  setY(i, y) {
    this.array[i * this.itemSize + 1] = this.normalized
      ? this._normalize(y)
      : y;
    return this;
  }
  setXY(i, x, y) {
    if (this.normalized) {
      x = this._normalize(x);
      y = this._normalize(y);
    }
    this.array.set([x, y], i * this.itemSize);
    return this;
  }
  setXYZ(i, x, y, z) {
    if (this.normalized) {
      x = this._normalize(x);
      y = this._normalize(y);
      z = this._normalize(z);
    }
    this.array.set([x, y, z], i * this.itemSize);
    return this;
  }
  setXYZW(i, x, y, z, w) {
    if (this.normalized) {
      x = this._normalize(x);
      y = this._normalize(y);
      z = this._normalize(z);
      w = this._normalize(w);
    }
    this.array.set([x, y, z, w], i * this.itemSize);
    return this;
  }
  setW(i, w) {
    this.array[i * this.itemSize + 3] = this.normalized
      ? this._normalize(w)
      : w;
    return this;
  }
  clone() {
    // this.constructor(array, itemSize, normalized) covers the common case;
    // copy() on top carries name/usage/gpuType (and meshPerAttribute, for
    // InstancedBufferAttribute, via its own copy()) the same way three's own
    // `new this.constructor().copy(this)` does.
    const c = new this.constructor(
      this.array.slice(),
      this.itemSize,
      this.normalized,
    );
    return c.copy(this);
  }
  toJSON() {
    const data = {
      itemSize: this.itemSize,
      type: this.array.constructor.name,
      array: Array.from(this.array),
      normalized: this.normalized,
      name: this.name,
      usage: this.usage,
      gpuType: this.gpuType,
    };
    return data;
  }
}
export class Float32BufferAttribute extends BufferAttribute {
  constructor(a, n, b) {
    super(new Float32Array(a), n, b);
  }
}
// One thin subclass per typed array, each just fixing the array type the
// base BufferAttribute is built with.
function typedAttribute(Type) {
  return class extends BufferAttribute {
    constructor(a, n, b) {
      super(new Type(a), n, b);
    }
  };
}
export const Int8BufferAttribute = typedAttribute(Int8Array);
export const Uint8BufferAttribute = typedAttribute(Uint8Array);
export const Uint8ClampedBufferAttribute = typedAttribute(Uint8ClampedArray);
export const Int16BufferAttribute = typedAttribute(Int16Array);
export const Uint16BufferAttribute = typedAttribute(Uint16Array);
export const Int32BufferAttribute = typedAttribute(Int32Array);
export const Uint32BufferAttribute = typedAttribute(Uint32Array);
// Half-float values, stored as the raw bits three.js keeps them as.
export class Float16BufferAttribute extends BufferAttribute {
  isFloat16BufferAttribute = true;
  constructor(a, n, b) {
    super(new Uint16Array(a), n, b);
  }
}
export class InstancedBufferAttribute extends BufferAttribute {
  isInstancedBufferAttribute = true;
  constructor(array, itemSize, normalized, meshPerAttribute = 1) {
    super(array, itemSize, normalized);
    this.meshPerAttribute = meshPerAttribute;
  }
  copy(source) {
    super.copy(source);
    this.meshPerAttribute = source.meshPerAttribute;
    return this;
  }
}
// A vertex attribute whose buffer the GPU is told to read directly, for
// custom pipelines that hand the renderer their own GL/WebGPU buffer object.
export class GLBufferAttribute {
  isGLBufferAttribute = true;
  constructor(buffer, type, itemSize, elementSize, count, normalized = false) {
    Object.assign(this, {
      buffer,
      type,
      itemSize,
      elementSize,
      count,
      normalized,
      version: 0,
    });
  }
  setBuffer(buffer) {
    this.buffer = buffer;
    return this;
  }
  setType(type, elementSize) {
    this.type = type;
    this.elementSize = elementSize;
    return this;
  }
  setItemSize(itemSize) {
    this.itemSize = itemSize;
    return this;
  }
  setCount(count) {
    this.count = count;
    return this;
  }
  set needsUpdate(v) {
    if (v) this.version++;
  }
}
let bufferGeometryId = 0;
export class BufferGeometry extends Events {
  morphAttributes = {};
  morphTargetsRelative = false;
  name = "";
  type = "BufferGeometry";
  indirect = null;
  indirectOffset = 0;
  constructor() {
    super();
    Object.defineProperty(this, "id", { value: bufferGeometryId++ });
  }
  get uuid() {
    return (this._uuid ??= MathUtils.generateUUID());
  }
  set uuid(v) {
    this._uuid = v;
  }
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
  getIndex() {
    return this.index;
  }
  hasAttribute(k) {
    return this.attributes[k] !== undefined;
  }
  setIndirect(indirect, indirectOffset = 0) {
    this.indirect = indirect;
    this.indirectOffset = indirectOffset;
    return this;
  }
  getIndirect() {
    return this.indirect;
  }
  normalizeNormals() {
    const normals = this.attributes.normal,
      v = new Vector3();
    for (let i = 0; i < normals.count; i++) {
      v.fromBufferAttribute(normals, i).normalize();
      normals.setXYZ(i, v.x, v.y, v.z);
    }
  }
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
    g.name = source.name;
    g.attributes = {};
    for (const [k, v] of Object.entries(source.attributes))
      g.setAttribute(k, v.clone());
    g.morphAttributes = {};
    for (const [k, arr] of Object.entries(source.morphAttributes))
      g.morphAttributes[k] = arr.map((a) => a.clone());
    g.morphTargetsRelative = source.morphTargetsRelative;
    g.index = source.index?.clone() ?? null;
    g.indirect = source.indirect?.clone() ?? null;
    g.indirectOffset = source.indirectOffset;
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
  // Rotates the geometry so +Z would face `vector`, as if an Object3D at the
  // origin had called lookAt, without needing that class here.
  lookAt(vector) {
    return this.applyMatrix4(
      new Matrix4().lookAt(vector, new Vector3(), new Vector3(0, 1, 0)),
    );
  }
  // Per-vertex tangents from the position/normal/uv triangles, averaged at
  // shared vertices and orthogonalized against the normal (Lengyel's method).
  computeTangents() {
    const index = this.index,
      { position, normal, uv } = this.attributes;
    if (!index || !position || !normal || !uv)
      throw new Error(
        "computeTangents() failed. Missing required attributes (index, position, normal or uv)",
      );
    const n = position.count,
      tan1 = new Float64Array(3 * n),
      tan2 = new Float64Array(3 * n);
    const vA = new Vector3(),
      vB = new Vector3(),
      vC = new Vector3(),
      uvA = new Vector2(),
      uvB = new Vector2(),
      uvC = new Vector2(),
      sdir = new Vector3(),
      tdir = new Vector3();
    const handleTriangle = (a, b, c) => {
      vA.fromBufferAttribute(position, a);
      vB.fromBufferAttribute(position, b);
      vC.fromBufferAttribute(position, c);
      uvA.fromBufferAttribute(uv, a);
      uvB.fromBufferAttribute(uv, b);
      uvC.fromBufferAttribute(uv, c);
      vB.sub(vA);
      vC.sub(vA);
      const u1 = uvB.x - uvA.x,
        v1 = uvB.y - uvA.y,
        u2 = uvC.x - uvA.x,
        v2 = uvC.y - uvA.y,
        r = 1 / (u1 * v2 - u2 * v1);
      if (!isFinite(r)) return;
      sdir
        .copy(vB)
        .multiplyScalar(v2)
        .addScaledVector(vC, -v1)
        .multiplyScalar(r);
      tdir
        .copy(vC)
        .multiplyScalar(u1)
        .addScaledVector(vB, -u2)
        .multiplyScalar(r);
      for (const i of [a, b, c]) {
        tan1[3 * i] += sdir.x;
        tan1[3 * i + 1] += sdir.y;
        tan1[3 * i + 2] += sdir.z;
        tan2[3 * i] += tdir.x;
        tan2[3 * i + 1] += tdir.y;
        tan2[3 * i + 2] += tdir.z;
      }
    };
    let groups = this.groups;
    if (!groups.length) groups = [{ start: 0, count: index.count }];
    for (const group of groups)
      for (let i = group.start, il = group.start + group.count; i < il; i += 3)
        handleTriangle(index.getX(i), index.getX(i + 1), index.getX(i + 2));
    const tmp = new Vector3(),
      tmp2 = new Vector3(),
      n2 = new Vector3(),
      n3 = new Vector3();
    const handleVertex = (v) => {
      n2.fromBufferAttribute(normal, v);
      n3.copy(n2);
      tmp.set(tan1[3 * v], tan1[3 * v + 1], tan1[3 * v + 2]);
      tmp2.copy(tmp);
      n3.multiplyScalar(n2.dot(tmp));
      tmp.sub(n3).normalize();
      tmp2.crossVectors(n2, tmp);
      const test = tmp2.dot(
          new Vector3(tan2[3 * v], tan2[3 * v + 1], tan2[3 * v + 2]),
        ),
        w = test < 0 ? -1 : 1;
      this.attributes.tangent.setXYZW(v, tmp.x, tmp.y, tmp.z, w);
    };
    if (!this.attributes.tangent)
      this.setAttribute(
        "tangent",
        new BufferAttribute(new Float32Array(4 * n), 4),
      );
    for (const group of groups)
      for (let i = group.start, il = group.start + group.count; i < il; i += 3)
        for (const v of [index.getX(i), index.getX(i + 1), index.getX(i + 2)])
          handleVertex(v);
  }
  toJSON() {
    const data = {
      metadata: {
        version: 4.6,
        type: "BufferGeometry",
        generator: "BufferGeometry.toJSON",
      },
    };
    data.uuid = this.uuid;
    data.type = this.type ?? "BufferGeometry";
    if (this.name) data.name = this.name;
    if (Object.keys(this.userData).length) data.userData = this.userData;
    // A geometry built by one of this file's named constructors reduces to
    // its constructor arguments, exactly as three.js does for its own
    // parametric geometries. _transformed opts a geometry back out of this
    // (three's own escape hatch), e.g. when a parameter can't be safely
    // reduced to JSON yet (see TubeGeometry below).
    if (this.parameters && !this._transformed)
      return Object.assign(data, this.parameters);
    const d = (data.data = { attributes: {} });
    if (this.morphTargetsRelative) d.morphTargetsRelative = true;
    if (this.index)
      d.index = {
        type: this.index.array.constructor.name,
        array: Array.from(this.index.array),
      };
    for (const [name, a] of Object.entries(this.attributes))
      d.attributes[name] = {
        itemSize: a.itemSize,
        type: a.array.constructor.name,
        array: Array.from(a.array),
        normalized: a.normalized,
      };
    if (this.groups.length) d.groups = JSON.parse(JSON.stringify(this.groups));
    if (this.boundingSphere) {
      const s = this.boundingSphere;
      d.boundingSphere = { center: s.center.toArray(), radius: s.radius };
    }
    return data;
  }
}
// Every edge of every triangle, undeduplicated by angle: the plain line
// drawing of a mesh's wireframe, as opposed to EdgesGeometry's silhouette.
export class WireframeGeometry extends BufferGeometry {
  type = "WireframeGeometry";
  constructor(geometry) {
    super();
    const edges = new Set(),
      position = [];
    const index = geometry.index ? geometry.index.array : null,
      p = geometry.attributes.position,
      count = index ? index.length : p.count;
    const at = (i) => (index ? index[i] : i);
    const key = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
    for (let i = 0; i < count; i += 3) {
      const a = at(i),
        b = at(i + 1),
        c = at(i + 2);
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const k = key(x, y);
        if (edges.has(k)) continue;
        edges.add(k);
        position.push(
          p.getX(x),
          p.getY(x),
          p.getZ(x),
          p.getX(y),
          p.getY(y),
          p.getZ(y),
        );
      }
    }
    this.setAttribute("position", new Float32BufferAttribute(position, 3));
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
  static fromJSON(data) {
    return new PlaneGeometry(data.width, data.height, data.widthSegments, data.heightSegments);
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
  static fromJSON(data) {
    return new BoxGeometry(data.width, data.height, data.depth, data.widthSegments, data.heightSegments, data.depthSegments);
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
  static fromJSON(data) {
    return new CylinderGeometry(data.radiusTop, data.radiusBottom, data.height, data.radialSegments, data.heightSegments, data.openEnded);
  }
}
export class ConeGeometry extends CylinderGeometry {
  type = "ConeGeometry";
  constructor(r, h, ...args) {
    super(0, r, h, ...args);
    // Overrides CylinderGeometry's parameters (radiusTop/radiusBottom) with
    // a Cone's own simpler shape, matching three's ConeGeometry exactly.
    const { radiusBottom, height, radialSegments, heightSegments, openEnded, thetaStart, thetaLength } = this.parameters;
    this.parameters = { radius: radiusBottom, height, radialSegments, heightSegments, openEnded, thetaStart, thetaLength };
  }
  static fromJSON(data) {
    return new ConeGeometry(data.radius, data.height, data.radialSegments, data.heightSegments, data.openEnded, data.thetaStart, data.thetaLength);
  }
}
export class LatheGeometry extends BufferGeometry {
  type = "LatheGeometry";
  constructor(profile, segments = 12) {
    super();
    // phiStart/phiLength aren't supported yet (a full lathe revolution is
    // always drawn); recorded only as what was actually used, like three's
    // own parameters bag, not a claim of support.
    this.parameters = { points: profile, segments };
    this._shape(4, [segments, ...profile.flatMap(({ x, y }) => [x, y])]);
  }
}
export class CapsuleGeometry extends BufferGeometry {
  type = "CapsuleGeometry";
  constructor(r = 1, h = 1, cap = 4, segments = 8) {
    super();
    // heightSegments isn't a separate parameter here yet.
    this.parameters = { radius: r, height: h, capSegments: cap, radialSegments: segments };
    this._shape(5, [r, h, cap, segments]);
  }
  static fromJSON(data) {
    return new CapsuleGeometry(data.radius, data.height, data.capSegments, data.radialSegments);
  }
}
export class SphereGeometry extends BufferGeometry {
  type = "SphereGeometry";
  constructor(r = 1, w = 32, h = 16) {
    super();
    this.parameters = { radius: r, widthSegments: w, heightSegments: h };
    this._shape(6, [r, w, h]);
  }
  static fromJSON(data) {
    return new SphereGeometry(data.radius, data.widthSegments, data.heightSegments);
  }
}
export class TorusGeometry extends BufferGeometry {
  type = "TorusGeometry";
  constructor(r = 1, t = 0.4, rows = 12, cols = 48, arc = tau) {
    super();
    this.parameters = { radius: r, tube: t, radialSegments: rows, tubularSegments: cols, arc };
    this._shape(7, [r, t, rows, cols, arc]);
  }
  static fromJSON(data) {
    return new TorusGeometry(data.radius, data.tube, data.radialSegments, data.tubularSegments, data.arc);
  }
}
export class TorusKnotGeometry extends BufferGeometry {
  type = "TorusKnotGeometry";
  constructor(r = 1, t = 0.4, cols = 64, rows = 8, p = 2, q = 3) {
    super();
    this.parameters = { radius: r, tube: t, tubularSegments: cols, radialSegments: rows, p, q };
    this._shape(8, [r, t, cols, rows, p, q]);
  }
  static fromJSON(data) {
    return new TorusKnotGeometry(data.radius, data.tube, data.tubularSegments, data.radialSegments, data.p, data.q);
  }
}
export class ExtrudeGeometry extends BufferGeometry {
  type = "ExtrudeGeometry";
  constructor(
    shape,
    {
      depth = 1,
      bevelEnabled = false,
      bevelSize = 0,
      bevelThickness = 0,
      curveSegments = 12,
    } = {},
  ) {
    super();
    const bevel = [bevelEnabled, bevelSize, bevelThickness];
    this.parameters = {
      shapes: shape,
      options: { depth, bevelEnabled, bevelSize, bevelThickness, curveSegments },
    };
    this._shape(12, [
      depth,
      ...bevel,
      ...shape.getPoints(curveSegments).flatMap((p) => [p.x, p.y]),
    ]);
  }
  // fromJSON needs a resolved `shapes` dictionary, the way ObjectLoader
  // builds one (step 4): left for that step, not added here as a stub.
  // Matches three: the base toJSON()'s generic parameters shortcut would
  // otherwise put the live Shape(s) themselves into the output. Replace
  // them with uuid references, the way three's own ExtrudeGeometry.toJSON
  // does.
  toJSON() {
    const data = super.toJSON();
    const shapes = this.parameters.shapes;
    data.shapes = Array.isArray(shapes)
      ? shapes.map((s) => s.uuid)
      : shapes.uuid;
    return data;
  }
}
export class InterleavedBuffer extends BufferAttribute {
  isInterleavedBuffer = true;
  constructor(data, stride) {
    super(data, stride);
    this.stride = stride;
  }
  get uuid() {
    return (this._uuid ??= MathUtils.generateUUID());
  }
  set uuid(v) {
    this._uuid = v;
  }
  // BufferAttribute's own copy() doesn't know about stride; three's
  // InterleavedBuffer.copy() is its own simpler array/count/stride/usage
  // copy, not a call to super.copy(). itemSize is kept in sync with stride
  // since 3cpp's base BufferAttribute keys off itemSize internally.
  copy(source) {
    this.array = new source.array.constructor(source.array);
    this.count = source.count;
    this.stride = this.itemSize = source.stride;
    this.usage = source.usage;
    return this;
  }
}
// Three's own InstancedInterleavedBuffer: the same storage, but per-instance
// (meshPerAttribute controls how many instances share one set of values)
// rather than per-vertex.
export class InstancedInterleavedBuffer extends InterleavedBuffer {
  isInstancedInterleavedBuffer = true;
  constructor(array, stride, meshPerAttribute = 1) {
    super(array, stride);
    this.meshPerAttribute = meshPerAttribute;
  }
  copy(source) {
    super.copy(source);
    this.meshPerAttribute = source.meshPerAttribute;
    return this;
  }
}
export class InterleavedBufferAttribute {
  isInterleavedBufferAttribute = true;
  name = "";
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
  // Matches BufferAttribute's own setComponent/setX/Y/Z/W: not normalized on
  // write here either, same pre-existing simplification as its siblings.
  setComponent(i, j, value) {
    this.array[i * this.data.stride + this.offset + j] = value;
    return this;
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
    this.array[i * this.data.stride + this.offset] = x;
    return this;
  }
  setY(i, y) {
    this.array[i * this.data.stride + this.offset + 1] = y;
    return this;
  }
  setZ(i, z) {
    this.array[i * this.data.stride + this.offset + 2] = z;
    return this;
  }
  setW(i, w) {
    this.array[i * this.data.stride + this.offset + 3] = w;
    return this;
  }
  setXYZ(i, x, y, z) {
    this.array.set([x, y, z], this.data.stride * i + this.offset);
    return this;
  }
  setXY(i, x, y) {
    this.array.set([x, y], this.data.stride * i + this.offset);
    return this;
  }
  setXYZW(i, x, y, z, w) {
    this.array.set([x, y, z, w], this.data.stride * i + this.offset);
    return this;
  }
  // transform() in cpp/maths.hpp (the same entrypoint _move() already uses
  // for BufferGeometry.applyMatrix4) expects the real 4x4 model matrix and
  // derives its own inverse-transpose normal matrix *from* it. That matches
  // applyMatrix4(m)'s own contract (m is that same 4x4), but not
  // applyNormalMatrix(m)'s: m there is already the computed Matrix3 normal
  // matrix, not a 4x4 to derive one from, so only applyMatrix4 below can
  // reuse it; applyNormalMatrix and transformDirection stay JS loops.
  applyMatrix4(m) {
    return transformAttribute(this, m);
  }
  applyNormalMatrix(m) {
    const v = new Vector3();
    for (let i = 0; i < this.count; i++) {
      v.fromBufferAttribute(this, i).applyNormalMatrix(m);
      this.setXYZ(i, v.x, v.y, v.z);
    }
    return this;
  }
  transformDirection(m) {
    const v = new Vector3();
    for (let i = 0; i < this.count; i++) {
      v.fromBufferAttribute(this, i).transformDirection(m);
      this.setXYZ(i, v.x, v.y, v.z);
    }
    return this;
  }
  // Matches three exactly: with no `data` argument it de-interleaves into a
  // plain BufferAttribute-shaped object (and warns, like three does); with
  // one, it saves as a true interleaved reference into data.interleavedBuffers.
  toJSON(data) {
    if (data === undefined) {
      console.warn(
        "THREE.InterleavedBufferAttribute.toJSON(): Serializing an interleaved buffer attribute will de-interleave buffer data.",
      );
      const array = [];
      for (let i = 0; i < this.count; i++) {
        const index = i * this.data.stride + this.offset;
        for (let j = 0; j < this.itemSize; j++) array.push(this.data.array[index + j]);
      }
      return {
        itemSize: this.itemSize,
        type: this.array.constructor.name,
        array,
        normalized: this.normalized,
      };
    }
    data.interleavedBuffers ??= {};
    // this.data is an InterleavedBuffer, which inherits BufferAttribute's
    // toJSON() here rather than three's own stride/arrayBuffer-deduping
    // version (step 4's ObjectLoader/BufferGeometryLoader work goes deeper
    // into round-trip JSON; this stays self-consistent for now).
    data.interleavedBuffers[this.data.uuid] ??= this.data.toJSON(data);
    return {
      isInterleavedBufferAttribute: true,
      itemSize: this.itemSize,
      data: this.data.uuid,
      offset: this.offset,
      normalized: this.normalized,
    };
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
  type = "InstancedBufferGeometry";
  isInstancedBufferGeometry = true;
  instanceCount = Infinity;
  copy(source) {
    Object.assign(this, source.clone());
    this.instanceCount = source.instanceCount ?? Infinity;
    return this;
  }
}
export class ShapeGeometry extends BufferGeometry {
  type = "ShapeGeometry";
  constructor(shapes, segments = 12) {
    super();
    this.parameters = { shapes, curveSegments: segments };
    const numbers = [];
    for (const shape of [shapes].flat()) {
      numbers.push(1 + shape.holes.length);
      for (const contour of [shape, ...shape.holes]) {
        const points = contour.getPoints(segments);
        numbers.push(points.length);
        for (const { x, y } of points) numbers.push(x, y);
      }
    }
    this._shape(14, numbers);
    // Without an index an outline of no area would draw its corners.
    if (!this.index) this.setIndex([]);
  }
  // fromJSON needs a resolved `shapes` dictionary, the way ObjectLoader
  // builds one (step 4): left for that step, not added here as a stub.
  // Matches three: replace the live Shape(s) the parameters shortcut would
  // otherwise emit with uuid references (three's own ShapeGeometry.toJSON).
  toJSON() {
    const data = super.toJSON();
    const shapes = this.parameters.shapes;
    data.shapes = Array.isArray(shapes)
      ? shapes.map((s) => s.uuid)
      : shapes.uuid;
    return data;
  }
}
export class CircleGeometry extends BufferGeometry {
  type = "CircleGeometry";
  constructor(r = 1, segments = 32, start = 0, span = tau) {
    super();
    segments = Math.max(3, Math.floor(segments));
    this.parameters = { radius: r, segments, thetaStart: start, thetaLength: span };
    this._shape(9, [r, segments, start, span]);
  }
  static fromJSON(data) {
    return new CircleGeometry(data.radius, data.segments, data.thetaStart, data.thetaLength);
  }
}
export class RingGeometry extends BufferGeometry {
  type = "RingGeometry";
  constructor(
    inner = 0.5,
    outer = 1,
    segments = 32,
    rows = 1,
    start = 0,
    span = tau,
  ) {
    super();
    this.parameters = {
      innerRadius: inner,
      outerRadius: outer,
      thetaSegments: segments,
      phiSegments: rows,
      thetaStart: start,
      thetaLength: span,
    };
    this._shape(10, [inner, outer, segments, rows, start, span]);
  }
  static fromJSON(data) {
    return new RingGeometry(data.innerRadius, data.outerRadius, data.thetaSegments, data.phiSegments, data.thetaStart, data.thetaLength);
  }
}
export class EdgesGeometry extends BufferGeometry {
  type = "EdgesGeometry";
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
  type = "OctahedronGeometry";
  constructor(r = 1, detail = 0) {
    super();
    this.parameters = { radius: r, detail };
    this._shape(11, [8, r, detail]);
  }
  static fromJSON(data) {
    return new OctahedronGeometry(data.radius, data.detail);
  }
}
export class IcosahedronGeometry extends BufferGeometry {
  type = "IcosahedronGeometry";
  constructor(r = 1, detail = 0) {
    super();
    this.parameters = { radius: r, detail };
    this._shape(11, [20, r, detail]);
  }
  static fromJSON(data) {
    return new IcosahedronGeometry(data.radius, data.detail);
  }
}
export class DodecahedronGeometry extends BufferGeometry {
  type = "DodecahedronGeometry";
  constructor(r = 1, detail = 0) {
    super();
    this.parameters = { radius: r, detail };
    this._shape(11, [12, r, detail]);
  }
  static fromJSON(data) {
    return new DodecahedronGeometry(data.radius, data.detail);
  }
}
export class TetrahedronGeometry extends BufferGeometry {
  type = "TetrahedronGeometry";
  constructor(r = 1, detail = 0) {
    super();
    this.parameters = { radius: r, detail };
    this._shape(11, [4, r, detail]);
  }
  static fromJSON(data) {
    return new TetrahedronGeometry(data.radius, data.detail);
  }
}

export class TubeGeometry extends BufferGeometry {
  type = "TubeGeometry";
  constructor(path, segments = 64, radius = 1, sides = 8, closed = false) {
    super();
    this.parameters = { path, tubularSegments: segments, radius, radialSegments: sides, closed };
    // Curve has no toJSON yet (step 4/5), so `path` can't be safely reduced
    // to JSON: fall back to full attribute-data serialization rather than
    // putting the live Curve object into the output.
    this._transformed = true;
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
  // fromJSON needs a Curves-by-type registry to rebuild `path`, the way
  // three's own TubeGeometry.fromJSON does: left for step 4/5's curve work.
}

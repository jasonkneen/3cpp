import { Box3, Sphere } from "./spatial.js";
import { bounds, engine, indices, values } from "./engine.js";
import { Vector2, Vector3, Matrix4, MathUtils } from "./math.js";
import { Curve, Shape } from "./curves.js";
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
      ? (ix.some(i=>i>=65535) ? new Uint32BufferAttribute(ix,1) : new Uint16BufferAttribute(ix,1))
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
    g.userData = source.userData;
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
  // `materialIndex` maps a group's own ordinal (0, 1, 2, ...) to the
  // material index three would give it; ShapeGeometry's own groups (one
  // per shape in an array) want the ordinal itself, but ExtrudeGeometry's
  // addGroup calls are hardcoded 0 for every lid and 1 for every side, so
  // it passes `(i) => i % 2` instead.
  _shape(kind, numbers, materialIndex = (i) => i) {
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
    // 0xffff is the Uint16 primitive restart value, not a vertex.
    if (count) this.setIndex(n<=65535 || !index.some(i=>i>=65535)
      ? new Uint16BufferAttribute(index,1) : new Uint32BufferAttribute(index,1));
    for (let i = 0; i < parts; i++)
      if (groups[2 * i + 1])
        this.addGroup(groups[2 * i], groups[2 * i + 1], materialIndex(i));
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
    if (this.parameters && !this._transformed && !Object.keys(this.morphAttributes).length)
      return Object.assign(data, this.parameters);
    if (!this.isInstancedBufferGeometry) data.type = "BufferGeometry";
    const d = (data.data = { attributes: {} });
    if (this.isInstancedBufferGeometry) {
      data.isInstancedBufferGeometry = true;
      if (Number.isFinite(this.instanceCount)) data.instanceCount = this.instanceCount;
    }
    if (Number.isFinite(this.drawRange.count)) d.drawRange = {...this.drawRange};
    if (this.morphTargetsRelative) d.morphTargetsRelative = true;
    if (this.index)
      d.index = {
        type: this.index.array.constructor.name,
        array: Array.from(this.index.array),
      };
    const serialize = a => {
      const item = a.toJSON(d);
      if (a.isInstancedBufferAttribute) {
        item.isInstancedBufferAttribute = true;
        item.meshPerAttribute = a.meshPerAttribute;
      }
      if (a.name) item.name = a.name;
      return item;
    };
    for (const [name, a] of Object.entries(this.attributes)) d.attributes[name] = serialize(a);
    for (const [name, list] of Object.entries(this.morphAttributes))
      (d.morphAttributes ??= {})[name] = list.map(serialize);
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
  constructor(geometry = null) {
    super();
    this.parameters = { geometry };
    if (geometry === null) return;
    const positions = [],
      edges = new Set();
    const start = new Vector3(),
      end = new Vector3();
    const hashOf = (v) => `${v.x},${v.y},${v.z}`;
    const isUnique = (a, b) => {
      const h1 = hashOf(a) + "-" + hashOf(b),
        h2 = hashOf(b) + "-" + hashOf(a);
      if (edges.has(h1) || edges.has(h2)) return false;
      edges.add(h1);
      edges.add(h2);
      return true;
    };
    const take = (a, b) => {
      if (isUnique(a, b))
        positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    };
    if (geometry.index) {
      const position = geometry.attributes.position,
        idx = geometry.index;
      let groups = geometry.groups;
      if (!groups.length)
        groups = [{ start: 0, count: idx.count, materialIndex: 0 }];
      for (const group of groups) {
        const l = Math.min(idx.count, group.start + group.count);
        for (let i = group.start; i < l; i += 3) {
          for (let j = 0; j < 3; j++) {
            const i1 = idx.getX(i + j),
              i2 = idx.getX(i + ((j + 1) % 3));
            start.fromBufferAttribute(position, i1);
            end.fromBufferAttribute(position, i2);
            take(start.clone(), end.clone());
          }
        }
      }
    } else {
      const position = geometry.attributes.position;
      for (let i = 0, l = position.count / 3; i < l; i++) {
        for (let j = 0; j < 3; j++) {
          const i1 = 3 * i + j,
            i2 = 3 * i + ((j + 1) % 3);
          start.fromBufferAttribute(position, i1);
          end.fromBufferAttribute(position, i2);
          take(start.clone(), end.clone());
        }
      }
    }
    this.setAttribute("position", new Float32BufferAttribute(positions, 3));
  }
  copy(source) {
    super.copy(source);
    this.parameters = Object.assign({}, source.parameters);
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
// How far along one of RoundedBoxGeometry's rounded edges a point sits, as a
// fraction of that whole face's own UV space -- a straight port of the
// examples/jsm addon's own getUv, which pre-divides a face's UV strip
// between its two end arcs (each a quarter-circle) and the flat plane
// between them, in proportion to their own lengths.
function roundedBoxUv(faceDir, normal, uvAxis, projectionAxis, radius, side) {
  const totArc = (2 * Math.PI * radius) / 4,
    centerLength = Math.max(side - 2 * radius, 0),
    halfArc = Math.PI / 4,
    flat = normal.clone();
  flat[projectionAxis] = 0;
  flat.normalize();
  const arcUv = (0.5 * totArc) / (totArc + centerLength),
    arcRatio = 1 - flat.angleTo(faceDir) / halfArc;
  if (Math.sign(flat[uvAxis]) === 1) return arcRatio * arcUv;
  const lenUv = centerLength / (totArc + centerLength);
  return lenUv + arcUv + arcUv * (1 - arcRatio);
}
export class RoundedBoxGeometry extends BoxGeometry {
  type = "RoundedBoxGeometry";
  constructor(w = 1, h = 1, d = 1, segments = 2, r = 0.1) {
    const total = segments * 2 + 1;
    r = Math.min(w / 2, h / 2, d / 2, r);
    super(1, 1, 1, total, total, total);
    this.type = "RoundedBoxGeometry";
    this.parameters = { width: w, height: h, depth: d, segments, radius: r };
    if (total === 1) return;
    this.attributes = this.toNonIndexed().attributes;
    this.index = null;
    const box = new Vector3(w, h, d).divideScalar(2).subScalar(r),
      positions = this.attributes.position.array,
      normals = this.attributes.normal.array,
      uvs = this.attributes.uv.array,
      faceTris = positions.length / 6,
      half = 0.5 / total,
      position = new Vector3(),
      normal = new Vector3(),
      faceDir = new Vector3();
    const sign = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
    for (let i = 0, j = 0; i < positions.length; i += 3, j += 2) {
      position.fromArray(positions, i);
      normal.copy(position);
      normal.x -= sign(normal.x) * half;
      normal.y -= sign(normal.y) * half;
      normal.z -= sign(normal.z) * half;
      normal.normalize();
      positions[i] = box.x * sign(position.x) + normal.x * r;
      positions[i + 1] = box.y * sign(position.y) + normal.y * r;
      positions[i + 2] = box.z * sign(position.z) + normal.z * r;
      normals[i] = normal.x;
      normals[i + 1] = normal.y;
      normals[i + 2] = normal.z;
      switch (Math.floor(i / faceTris)) {
        case 0: // right
          faceDir.set(1, 0, 0);
          uvs[j] = roundedBoxUv(faceDir, normal, "z", "y", r, d);
          uvs[j + 1] = 1 - roundedBoxUv(faceDir, normal, "y", "z", r, h);
          break;
        case 1: // left
          faceDir.set(-1, 0, 0);
          uvs[j] = 1 - roundedBoxUv(faceDir, normal, "z", "y", r, d);
          uvs[j + 1] = 1 - roundedBoxUv(faceDir, normal, "y", "z", r, h);
          break;
        case 2: // top
          faceDir.set(0, 1, 0);
          uvs[j] = 1 - roundedBoxUv(faceDir, normal, "x", "z", r, w);
          uvs[j + 1] = roundedBoxUv(faceDir, normal, "z", "x", r, d);
          break;
        case 3: // bottom
          faceDir.set(0, -1, 0);
          uvs[j] = 1 - roundedBoxUv(faceDir, normal, "x", "z", r, w);
          uvs[j + 1] = 1 - roundedBoxUv(faceDir, normal, "z", "x", r, d);
          break;
        case 4: // front
          faceDir.set(0, 0, 1);
          uvs[j] = 1 - roundedBoxUv(faceDir, normal, "x", "y", r, w);
          uvs[j + 1] = 1 - roundedBoxUv(faceDir, normal, "y", "x", r, h);
          break;
        case 5: // back
          faceDir.set(0, 0, -1);
          uvs[j] = roundedBoxUv(faceDir, normal, "x", "y", r, w);
          uvs[j + 1] = 1 - roundedBoxUv(faceDir, normal, "y", "x", r, h);
          break;
      }
    }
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
    thetaStart = 0,
    thetaLength = tau,
  ) {
    super();
    this.parameters = {
      height: h,
      radiusTop: top,
      radiusBottom: bottom,
      radialSegments: segments,
      heightSegments: rows,
      openEnded: open,
      thetaStart,
      thetaLength,
    };
    this._shape(3, [
      top,
      bottom,
      h,
      Math.floor(segments),
      Math.floor(rows),
      open,
      thetaStart,
      thetaLength,
    ]);
  }
  static fromJSON(data) {
    return new CylinderGeometry(data.radiusTop, data.radiusBottom, data.height, data.radialSegments, data.heightSegments, data.openEnded, data.thetaStart, data.thetaLength);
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
  constructor(profile, segments = 12, phiStart = 0, phiLength = tau) {
    super();
    this.parameters = { points: profile, segments, phiStart, phiLength };
    segments = Math.floor(segments);
    phiLength = Math.min(Math.max(phiLength, 0), tau);
    this._shape(4, [
      segments,
      phiStart,
      phiLength,
      ...profile.flatMap(({ x, y }) => [x, y]),
    ]);
  }
}
export class CapsuleGeometry extends BufferGeometry {
  type = "CapsuleGeometry";
  constructor(r = 1, h = 1, cap = 4, segments = 8, rows = 1) {
    super();
    this.parameters = {
      radius: r,
      height: h,
      capSegments: cap,
      radialSegments: segments,
      heightSegments: rows,
    };
    h = Math.max(0, h);
    cap = Math.max(1, Math.floor(cap));
    segments = Math.max(3, Math.floor(segments));
    rows = Math.max(1, Math.floor(rows));
    this._shape(5, [r, h, cap, segments, rows]);
  }
  static fromJSON(data) {
    return new CapsuleGeometry(data.radius, data.height, data.capSegments, data.radialSegments, data.heightSegments);
  }
}
export class SphereGeometry extends BufferGeometry {
  type = "SphereGeometry";
  constructor(
    r = 1,
    w = 32,
    h = 16,
    phiStart = 0,
    phiLength = tau,
    thetaStart = 0,
    thetaLength = Math.PI,
  ) {
    super();
    this.parameters = {
      radius: r,
      widthSegments: w,
      heightSegments: h,
      phiStart,
      phiLength,
      thetaStart,
      thetaLength,
    };
    w = Math.max(3, Math.floor(w));
    h = Math.max(2, Math.floor(h));
    this._shape(6, [r, w, h, phiStart, phiLength, thetaStart, thetaLength]);
  }
  static fromJSON(data) {
    return new SphereGeometry(data.radius, data.widthSegments, data.heightSegments, data.phiStart, data.phiLength, data.thetaStart, data.thetaLength);
  }
}
export class TorusGeometry extends BufferGeometry {
  type = "TorusGeometry";
  constructor(
    r = 1,
    t = 0.4,
    rows = 12,
    cols = 48,
    arc = tau,
    thetaStart = 0,
    thetaLength = tau,
  ) {
    super();
    this.parameters = {
      radius: r,
      tube: t,
      radialSegments: rows,
      tubularSegments: cols,
      arc,
      thetaStart,
      thetaLength,
    };
    this._shape(7, [
      r,
      t,
      Math.floor(rows),
      Math.floor(cols),
      arc,
      thetaStart,
      thetaLength,
    ]);
  }
  static fromJSON(data) {
    return new TorusGeometry(data.radius, data.tube, data.radialSegments, data.tubularSegments, data.arc, data.thetaStart, data.thetaLength);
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
// three's own default UVs: whatever ended up in the world-space x/y of the
// final vertex, unwrapped flat (so a path-extruded shape's lid and sides
// read the UV of wherever the path put them, not the shape's own 0..1).
// cpp/shapes.hpp's extrude() already writes exactly this; a geometry only
// has to redo it when given its own UVGenerator instead.
export const WorldUVGenerator = {
  generateTopUV(geometry, vertices, a, b, c) {
    const at = (i) => new Vector2(vertices[3 * i], vertices[3 * i + 1]);
    return [at(a), at(b), at(c)];
  },
  generateSideWallUV(geometry, vertices, a, b, c, d) {
    const at = (i) =>
      new Vector3(vertices[3 * i], vertices[3 * i + 1], vertices[3 * i + 2]),
      p = [at(a), at(b), at(c), at(d)];
    return Math.abs(p[0].y - p[1].y) < Math.abs(p[0].x - p[1].x)
      ? p.map((v) => new Vector2(v.x, 1 - v.z))
      : p.map((v) => new Vector2(v.y, 1 - v.z));
  },
};
export class ExtrudeGeometry extends BufferGeometry {
  type = "ExtrudeGeometry";
  parameters;
  constructor(
    shapes = new Shape([
      new Vector2(0.5, 0.5),
      new Vector2(-0.5, 0.5),
      new Vector2(-0.5, -0.5),
      new Vector2(0.5, -0.5),
    ]),
    options = {},
  ) {
    super();
    this.parameters = { shapes, options };
    const {
      curveSegments = 12,
      steps = 1,
      depth = 1,
      bevelOffset = 0,
      extrudePath,
      UVGenerator = WorldUVGenerator,
    } = options;
    let { bevelEnabled = true, bevelThickness = 0.2 } = options;
    const bevelSize = options.bevelSize ?? bevelThickness - 0.1,
      bevelSegments = options.bevelSegments ?? 3;
    // Bevels aren't supported for path extrusion -- matched in C++ too,
    // but needed here already since it decides whether path data is sent.
    if (extrudePath) bevelEnabled = false;
    const header = [
      depth,
      steps,
      bevelEnabled ? 1 : 0,
      bevelThickness,
      bevelSize,
      bevelOffset,
      bevelSegments,
      extrudePath ? steps + 1 : 0,
    ];
    if (extrudePath) {
      const points = extrudePath.getSpacedPoints(steps),
        closed = extrudePath.isCatmullRomCurve3
          ? extrudePath.closed
          : false,
        { normals, binormals } = extrudePath.computeFrenetFrames(
          steps,
          closed,
        );
      for (let i = 0; i <= steps; i++)
        header.push(
          points[i].x,
          points[i].y,
          points[i].z,
          normals[i].x,
          normals[i].y,
          normals[i].z,
          binormals[i].x,
          binormals[i].y,
          binormals[i].z,
        );
    }
    const list = Array.isArray(shapes) ? shapes : [shapes],
      numbers = [...header];
    for (const shape of list) {
      const { shape: contour, holes } = shape.extractPoints(curveSegments);
      numbers.push(contour.length, ...contour.flatMap((p) => [p.x, p.y]));
      numbers.push(holes.length);
      for (const hole of holes)
        numbers.push(hole.length, ...hole.flatMap((p) => [p.x, p.y]));
    }
    this._shape(12, numbers, (i) => i % 2);
    if (UVGenerator !== WorldUVGenerator) {
      // Lid triangles need no reshuffling; a side's six vertices are two
      // triangles (a,b,d) and (b,c,d) sharing the same four corners, as
      // three's own f4 lays them out.
      const position = this.attributes.position.array,
        uv = this.attributes.uv.array,
        setUV = (i, v) => uv.set([v.x, v.y], 2 * i),
        lid = this.groups.find((g) => g.materialIndex === 0),
        side = this.groups.find((g) => g.materialIndex === 1);
      if (lid)
        for (let i = lid.start; i < lid.start + lid.count; i += 3) {
          const uvs = UVGenerator.generateTopUV(this, position, i, i + 1, i + 2);
          setUV(i, uvs[0]);
          setUV(i + 1, uvs[1]);
          setUV(i + 2, uvs[2]);
        }
      if (side)
        for (let q = side.start; q < side.start + side.count; q += 6) {
          const uvs = UVGenerator.generateSideWallUV(
            this,
            position,
            q,
            q + 3,
            q + 4,
            q + 5,
          );
          setUV(q, uvs[0]);
          setUV(q + 1, uvs[1]);
          setUV(q + 2, uvs[3]);
          setUV(q + 3, uvs[1]);
          setUV(q + 4, uvs[2]);
          setUV(q + 5, uvs[3]);
        }
    }
  }
  copy(source) {
    super.copy(source);
    this.parameters = Object.assign({}, source.parameters);
    return this;
  }
  toJSON() {
    const data = super.toJSON();
    if (!data.data) {
      data.shapes = [this.parameters.shapes].flat().map(s=>s.uuid);
      if (data.options?.extrudePath)
        data.options = {...data.options,extrudePath:data.options.extrudePath.toJSON()};
    }
    return data;
  }
  static fromJSON(data,shapes) {
    const options = {...data.options};
    if (options.extrudePath) options.extrudePath = Curve.fromJSON(options.extrudePath);
    return new ExtrudeGeometry([data.shapes].flat().map(id=>shapes[id]),options);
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
// What a whole number in a normalized attribute is divided by, so that its
// largest value reads as 1. Floats stay as they are.
function wholeOne(array) {
  if (array instanceof Float32Array || array instanceof Float64Array) return 1;
  const signed =
    array instanceof Int8Array ||
    array instanceof Int16Array ||
    array instanceof Int32Array;
  return 2 ** (8 * array.BYTES_PER_ELEMENT - Number(signed)) - 1;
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
    const { array } = this,
      value = array[i * this.data.stride + this.offset + j];
    return this.normalized ? Math.max(-1, value / wholeOne(array)) : value;
  }
  setComponent(i, j, value) {
    const { array } = this,
      one = this.normalized ? wholeOne(array) : 1;
    array[i * this.data.stride + this.offset + j] =
      one === 1 ? value : Math.round(value * one);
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
    return this.setComponent(i, 0, x);
  }
  setY(i, y) {
    return this.setComponent(i, 1, y);
  }
  setZ(i, z) {
    return this.setComponent(i, 2, z);
  }
  setW(i, w) {
    return this.setComponent(i, 3, w);
  }
  setXYZ(i, x, y, z) {
    return this.setX(i, x).setY(i, y).setZ(i, z);
  }
  setXY(i, x, y) {
    return this.setX(i, x).setY(i, y);
  }
  setXYZW(i, x, y, z, w) {
    return this.setXYZ(i, x, y, z).setW(i, w);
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
    const view = this.data;
    if (!data.interleavedBuffers[view.uuid]) {
      // Keep the shared stride and one packed buffer for all its views.
      const key = MathUtils.generateUUID();
      const bytes = new Uint8Array(view.array.buffer,view.array.byteOffset,view.array.byteLength);
      const packed = new Uint32Array(Math.ceil(bytes.length/4));
      new Uint8Array(packed.buffer).set(bytes);
      (data.arrayBuffers ??= {})[key] = Array.from(packed);
      data.interleavedBuffers[view.uuid] = {
        uuid:view.uuid,buffer:key,stride:view.stride,type:view.array.constructor.name,
        length:view.array.length,usage:view.usage,
        ...(view.isInstancedInterleavedBuffer ?
          {isInstancedInterleavedBuffer:true,meshPerAttribute:view.meshPerAttribute} : {}),
      };
    }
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
    super.copy(source);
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
    // Three groups a multi-material array of shapes by index, but never a
    // single shape -- the C++ side cannot tell the two apart, so undo its
    // one group here when there was only ever one shape.
    if (!Array.isArray(shapes)) this.groups = [];
    // Without an index an outline of no area would draw its corners.
    if (!this.index) this.setIndex([]);
  }
  toJSON() {
    const data = super.toJSON();
    if (!data.data) data.shapes = [this.parameters.shapes].flat().map(s=>s.uuid);
    return data;
  }
  static fromJSON(data,shapes) {
    return new ShapeGeometry([data.shapes].flat().map(id=>shapes[id]),data.curveSegments);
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

// Takes an arbitrary vertex/index table (unlike Octahedron/Icosahedron/
// Dodecahedron/Tetrahedron below, which pass a known table name into the
// engine's own matching tables), so it's built in JS from three's own
// subdivide/applyRadius/generateUVs algorithm instead: a one-time geometry
// build, not a per-frame cost, so there is nothing for a wasm round trip
// to make faster.
export class PolyhedronGeometry extends BufferGeometry {
  type = "PolyhedronGeometry";
  constructor(vertices = [], indices = [], radius = 1, detail = 0) {
    super();
    this.parameters = { vertices, indices, radius, detail };
    const vertexBuffer = [], uvBuffer = [];
    const getVertexByIndex = (index, v) => {
      const stride = index * 3;
      v.set(vertices[stride], vertices[stride + 1], vertices[stride + 2]);
    };
    const pushVertex = (v) => vertexBuffer.push(v.x, v.y, v.z);
    const subdivideFace = (a, b, c, detail) => {
      const cols = detail + 1, v = [];
      for (let i = 0; i <= cols; i++) {
        v[i] = [];
        const aj = a.clone().lerp(c, i / cols), bj = b.clone().lerp(c, i / cols);
        const rows = cols - i;
        for (let j = 0; j <= rows; j++)
          v[i][j] = j === 0 && i === cols ? aj : aj.clone().lerp(bj, j / rows);
      }
      for (let i = 0; i < cols; i++)
        for (let j = 0; j < 2 * (cols - i) - 1; j++) {
          const k = Math.floor(j / 2);
          if (j % 2 === 0) {
            pushVertex(v[i][k + 1]); pushVertex(v[i + 1][k]); pushVertex(v[i][k]);
          } else {
            pushVertex(v[i][k + 1]); pushVertex(v[i + 1][k + 1]); pushVertex(v[i + 1][k]);
          }
        }
    };
    const a = new Vector3(), b = new Vector3(), c = new Vector3();
    for (let i = 0; i < indices.length; i += 3) {
      getVertexByIndex(indices[i], a);
      getVertexByIndex(indices[i + 1], b);
      getVertexByIndex(indices[i + 2], c);
      subdivideFace(a, b, c, detail);
    }
    const vertex = new Vector3();
    for (let i = 0; i < vertexBuffer.length; i += 3) {
      vertex.set(vertexBuffer[i], vertexBuffer[i + 1], vertexBuffer[i + 2])
        .normalize().multiplyScalar(radius);
      vertexBuffer[i] = vertex.x; vertexBuffer[i + 1] = vertex.y; vertexBuffer[i + 2] = vertex.z;
    }
    // Angle around the Y axis, counter-clockwise when looking from above.
    const azimuth = (v) => Math.atan2(v.z, -v.x);
    // Angle above the XZ plane.
    const inclination = (v) => Math.atan2(-v.y, Math.sqrt(v.x * v.x + v.z * v.z));
    for (let i = 0; i < vertexBuffer.length; i += 3) {
      vertex.set(vertexBuffer[i], vertexBuffer[i + 1], vertexBuffer[i + 2]);
      const u = azimuth(vertex) / 2 / Math.PI + 0.5, v = inclination(vertex) / Math.PI + 0.5;
      uvBuffer.push(u, 1 - v);
    }
    const correctUV = (uv, stride, v, azi) => {
      if (azi < 0 && uv.x === 1) uvBuffer[stride] = uv.x - 1;
      if (v.x === 0 && v.z === 0) uvBuffer[stride] = azi / 2 / Math.PI + 0.5;
    };
    const centroid = new Vector3(), uvA = new Vector2(), uvB = new Vector2(), uvC = new Vector2();
    for (let i = 0, j = 0; i < vertexBuffer.length; i += 9, j += 6) {
      a.set(vertexBuffer[i], vertexBuffer[i + 1], vertexBuffer[i + 2]);
      b.set(vertexBuffer[i + 3], vertexBuffer[i + 4], vertexBuffer[i + 5]);
      c.set(vertexBuffer[i + 6], vertexBuffer[i + 7], vertexBuffer[i + 8]);
      uvA.set(uvBuffer[j], uvBuffer[j + 1]);
      uvB.set(uvBuffer[j + 2], uvBuffer[j + 3]);
      uvC.set(uvBuffer[j + 4], uvBuffer[j + 5]);
      centroid.copy(a).add(b).add(c).divideScalar(3);
      const azi = azimuth(centroid);
      correctUV(uvA, j, a, azi);
      correctUV(uvB, j + 2, b, azi);
      correctUV(uvC, j + 4, c, azi);
    }
    // Handle the case when a face straddles the seam (0.9 is somewhat arbitrary).
    for (let i = 0; i < uvBuffer.length; i += 6) {
      const x0 = uvBuffer[i], x1 = uvBuffer[i + 2], x2 = uvBuffer[i + 4];
      const max = Math.max(x0, x1, x2), min = Math.min(x0, x1, x2);
      if (max > 0.9 && min < 0.1) {
        if (x0 < 0.2) uvBuffer[i] += 1;
        if (x1 < 0.2) uvBuffer[i + 2] += 1;
        if (x2 < 0.2) uvBuffer[i + 4] += 1;
      }
    }
    this.setAttribute("position", new Float32BufferAttribute(vertexBuffer, 3));
    this.setAttribute("normal", new Float32BufferAttribute(vertexBuffer.slice(), 3));
    this.setAttribute("uv", new Float32BufferAttribute(uvBuffer, 2));
    if (detail === 0) this.computeVertexNormals();
    else this.normalizeNormals();
  }
  copy(source) {
    super.copy(source);
    this.parameters = { ...source.parameters };
    return this;
  }
  static fromJSON(data) {
    return new PolyhedronGeometry(data.vertices, data.indices, data.radius, data.detail);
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
    this.parameters = {
      path,
      tubularSegments: segments,
      radius,
      radialSegments: sides,
      closed,
    };
    const { tangents, normals, binormals } = path.computeFrenetFrames(
      segments,
      closed,
    );
    this.tangents = tangents;
    this.normals = normals;
    this.binormals = binormals;
    const rings = [];
    for (let i = 0; i <= segments; i++) {
      // Three's last ring is a regular extra one for an open tube, but for
      // a closed tube it's a duplicate of the first ring's own point/frame
      // (with its own distinct UV) rather than the point at i===segments.
      const k = closed && i === segments ? 0 : i;
      rings.push(
        ...path.getPointAt(k / segments).toArray(),
        ...normals[k].toArray(),
        ...binormals[k].toArray(),
      );
    }
    this._shape(13, [radius, sides, ...rings]);
  }
  toJSON() {
    const data = super.toJSON();
    if (!data.data) data.path = this.parameters.path.toJSON();
    return data;
  }
  static fromJSON(data) {
    return new TubeGeometry(Curve.fromJSON(data.path),data.tubularSegments,
      data.radius,data.radialSegments,data.closed);
  }
}

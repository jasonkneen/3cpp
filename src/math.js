import { mat4, mat3, quat, vec3 } from "gl-matrix";
import { NAMES } from "./color-names.js";
import { ColorManagement } from "./constants.js";
// Three's own hex lookup table for generateUUID, below.
const hex = Array.from(
  { length: 256 },
  (_, i) => (i < 16 ? "0" : "") + i.toString(16),
);
let seed = 1234567;
export const MathUtils = {
  euclideanModulo: (n, m) => ((n % m) + m) % m,
  smootherstep(x, a, b) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * t * (t * (t * 6 - 15) + 10);
  },
  lerp: (x, y, t) => x + (y - x) * t,
  smoothstep(x, min, max) {
    const t = Math.min(1, Math.max(0, (x - min) / (max - min)));
    return t * t * (3 - 2 * t);
  },
  clamp: (x, a, b) => Math.min(b, Math.max(a, x)),
  degToRad: (x) => (x * Math.PI) / 180,
  radToDeg: (x) => (x * 180) / Math.PI,
  mapLinear: (x, a1, a2, b1, b2) => b1 + ((x - a1) * (b2 - b1)) / (a2 - a1),
  inverseLerp: (x, y, value) => (x !== y ? (value - x) / (y - x) : 0),
  damp: (x, y, lambda, dt) => MathUtils.lerp(x, y, 1 - Math.exp(-lambda * dt)),
  pingpong: (x, length = 1) =>
    length - Math.abs(MathUtils.euclideanModulo(x, length * 2) - length),
  isPowerOfTwo: (value) =>
    value > 0 &&
    Number.isInteger(value) &&
    2 ** Math.round(Math.log2(value)) === value,
  ceilPowerOfTwo: (value) => 2 ** Math.ceil(Math.log2(value)),
  floorPowerOfTwo: (value) => 2 ** Math.floor(Math.log2(value)),
  randInt: (low, high) => low + Math.floor(Math.random() * (high - low + 1)),
  randFloat: (low, high) => low + Math.random() * (high - low),
  randFloatSpread: (range) => range * (0.5 - Math.random()),
  // Mulberry32, matching three.js bit for bit.
  seededRandom(s) {
    if (s !== undefined) seed = s;
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  },
  // The native apps have no crypto object, so this makes do without one --
  // but still calling Math.random() exactly four times per id, like three's
  // own generateUUID, so a scene seeded with Math.random() places objects
  // the same way on both.
  // Intrinsic proper Euler angles (first/last axis repeat, e.g. "XYX") --
  // distinct from the Tait-Bryan orders (e.g. "XYZ") Euler/Quaternion use
  // elsewhere in this file.
  setQuaternionFromProperEuler(q, a, b, c, order) {
    const cos = Math.cos,
      sin = Math.sin;
    const c2 = cos(b / 2),
      s2 = sin(b / 2);
    const c13 = cos((a + c) / 2),
      s13 = sin((a + c) / 2);
    const c1_3 = cos((a - c) / 2),
      s1_3 = sin((a - c) / 2);
    const c3_1 = cos((c - a) / 2),
      s3_1 = sin((c - a) / 2);
    switch (order) {
      case "XYX":
        q.set(c2 * s13, s2 * c1_3, s2 * s1_3, c2 * c13);
        break;
      case "YZY":
        q.set(s2 * s1_3, c2 * s13, s2 * c1_3, c2 * c13);
        break;
      case "ZXZ":
        q.set(s2 * c1_3, s2 * s1_3, c2 * s13, c2 * c13);
        break;
      case "XZX":
        q.set(c2 * s13, s2 * s3_1, s2 * c3_1, c2 * c13);
        break;
      case "YXY":
        q.set(s2 * c3_1, c2 * s13, s2 * s3_1, c2 * c13);
        break;
      case "ZYZ":
        q.set(s2 * s3_1, s2 * c3_1, c2 * s13, c2 * c13);
        break;
      default:
        throw Error(
          "MathUtils.setQuaternionFromProperEuler: unknown order " + order,
        );
    }
  },
  generateUUID: () => {
    const d0 = (Math.random() * 0xffffffff) | 0,
      d1 = (Math.random() * 0xffffffff) | 0,
      d2 = (Math.random() * 0xffffffff) | 0,
      d3 = (Math.random() * 0xffffffff) | 0;
    return (
      hex[d0 & 0xff] +
      hex[(d0 >> 8) & 0xff] +
      hex[(d0 >> 16) & 0xff] +
      hex[(d0 >> 24) & 0xff] +
      "-" +
      hex[d1 & 0xff] +
      hex[(d1 >> 8) & 0xff] +
      "-" +
      hex[((d1 >> 16) & 0x0f) | 0x40] +
      hex[(d1 >> 24) & 0xff] +
      "-" +
      hex[(d2 & 0x3f) | 0x80] +
      hex[(d2 >> 8) & 0xff] +
      "-" +
      hex[(d2 >> 16) & 0xff] +
      hex[(d2 >> 24) & 0xff] +
      hex[d3 & 0xff] +
      hex[(d3 >> 8) & 0xff] +
      hex[(d3 >> 16) & 0xff] +
      hex[(d3 >> 24) & 0xff]
    ).toLowerCase();
  },
};
export class Vector2 {
  isVector2 = true;
  distanceToSquared(v) {
    const dx = this.x - v.x,
      dy = this.y - v.y;
    return dx * dx + dy * dy;
  }
  distanceTo(v) {
    return Math.sqrt(this.distanceToSquared(v));
  }
  subVectors(a, b) {
    return this.set(a.x - b.x, a.y - b.y);
  }
  clampLength(min, max) {
    const length = this.length();
    return this.multiplyScalar(
      Math.max(min, Math.min(max, length)) / (length || 1),
    );
  }
  lerp(v, t) {
    return this.set(this.x + (v.x - this.x) * t, this.y + (v.y - this.y) * t);
  }
  divideScalar(n) {
    return this.multiplyScalar(1 / n);
  }
  addScaledVector(v, n) {
    return this.set(this.x + v.x * n, this.y + v.y * n);
  }
  equals(v) {
    return this.x === v.x && this.y === v.y;
  }
  add(v) {
    return this.set(this.x + v.x, this.y + v.y);
  }
  sub(v) {
    return this.set(this.x - v.x, this.y - v.y);
  }
  lengthSq() {
    return this.x * this.x + this.y * this.y;
  }
  dot(v) {
    return this.x * v.x + this.y * v.y;
  }
  fromArray(a, i = 0) {
    return this.set(a[i], a[i + 1]);
  }
  copy(v) {
    return this.set(v.x, v.y);
  }
  multiplyScalar(n) {
    return this.set(this.x * n, this.y * n);
  }
  setScalar(n) {
    return this.set(n, n);
  }
  length() {
    return Math.hypot(this.x, this.y);
  }
  normalize() {
    return this.multiplyScalar(1 / (this.length() || 1));
  }

  fromBufferAttribute(a, i) {
    return this.set(a.getX(i), a.getY(i));
  }
  applyMatrix3(m) {
    const e = m.elements;
    return this.set(
      e[0] * this.x + e[3] * this.y + e[6],
      e[1] * this.x + e[4] * this.y + e[7],
    );
  }
  constructor(x = 0, y = 0) {
    this.set(x, y);
  }
  set(x, y) {
    this.x = x;
    this.y = y;
    return this;
  }
  clone() {
    return new Vector2(this.x, this.y);
  }
  toArray(a = [], i = 0) {
    a[i] = this.x;
    a[i + 1] = this.y;
    return a;
  }
}
export class Vector3 {
  min(v) {
    return this.set(
      Math.min(this.x, v.x),
      Math.min(this.y, v.y),
      Math.min(this.z, v.z),
    );
  }
  max(v) {
    return this.set(
      Math.max(this.x, v.x),
      Math.max(this.y, v.y),
      Math.max(this.z, v.z),
    );
  }
  clampScalar(lo, hi) {
    return this.set(
      MathUtils.clamp(this.x, lo, hi),
      MathUtils.clamp(this.y, lo, hi),
      MathUtils.clamp(this.z, lo, hi),
    );
  }
  subScalar(n) {
    return this.addScalar(-n);
  }
  setFromColor(c) {
    return this.set(c.r, c.g, c.b);
  }
  round() {
    return this.set(Math.round(this.x), Math.round(this.y), Math.round(this.z));
  }
  setX(v) {
    this.x = v;
    return this;
  }
  setY(v) {
    this.y = v;
    return this;
  }
  setZ(v) {
    this.z = v;
    return this;
  }
  divide(v) {
    return this.set(this.x / v.x, this.y / v.y, this.z / v.z);
  }

  getComponent(i) {
    if (!Number.isInteger(i) || i < 0 || i > 2) throw RangeError("Bad axis");
    return this["xyz"[i]];
  }
  setComponent(i, v) {
    if (!Number.isInteger(i) || i < 0 || i > 2) throw RangeError("Bad axis");
    this["xyz"[i]] = v;
    return this;
  }

  applyEuler(e) {
    return this.applyQuaternion(new Quaternion().setFromEuler(e));
  }
  clampLength(min, max) {
    const length = this.length();
    return this.multiplyScalar(
      MathUtils.clamp(length, min, max) / (length || 1),
    );
  }
  setLength(n) {
    return this.normalize().multiplyScalar(n);
  }
  setFromMatrixColumn(m, i) {
    return this.fromArray(m.elements, i * 4);
  }
  addScalar(n) {
    return this.set(this.x + n, this.y + n, this.z + n);
  }
  addVectors(a, b) {
    return this.set(a.x + b.x, a.y + b.y, a.z + b.z);
  }
  multiply(v) {
    return this.set(this.x * v.x, this.y * v.y, this.z * v.z);
  }
  negate() {
    return this.multiplyScalar(-1);
  }
  project(c) {
    return this.applyMatrix4(c.matrixWorldInverse).applyMatrix4(
      c.projectionMatrix,
    );
  }
  unproject(c) {
    return this.applyMatrix4(c.projectionMatrix.clone().invert()).applyMatrix4(
      c.matrixWorld,
    );
  }
  angleTo(v) {
    const l = this.length() * v.length();
    return l
      ? Math.acos(Math.max(-1, Math.min(1, this.dot(v) / l)))
      : Math.PI / 2;
  }
  projectOnPlane(n) {
    return this.addScaledVector(n, -this.dot(n) / (n.lengthSq() || 1));
  }

  lerp(v, t) {
    return this.set(
      this.x + (v.x - this.x) * t,
      this.y + (v.y - this.y) * t,
      this.z + (v.z - this.z) * t,
    );
  }
  isVector3 = true;
  constructor(x = 0, y = 0, z = 0) {
    this.set(x, y, z);
  }
  set(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }
  setScalar(s) {
    return this.set(s, s, s);
  }
  copy(v) {
    return this.set(v.x, v.y, v.z);
  }
  clone() {
    return new Vector3().copy(this);
  }
  add(v) {
    return this.addScaledVector(v, 1);
  }
  sub(v) {
    return this.addScaledVector(v, -1);
  }
  addScaledVector(v, s) {
    return this.set(this.x + v.x * s, this.y + v.y * s, this.z + v.z * s);
  }
  subVectors(a, b) {
    return this.set(a.x - b.x, a.y - b.y, a.z - b.z);
  }
  multiplyScalar(s) {
    return this.set(this.x * s, this.y * s, this.z * s);
  }
  divideScalar(s) {
    return this.multiplyScalar(1 / s);
  }
  length() {
    return Math.hypot(this.x, this.y, this.z);
  }
  lengthSq() {
    return this.dot(this);
  }
  normalize() {
    return this.divideScalar(this.length() || 1);
  }
  setFromSpherical(s) {
    return this.set(
      s.radius * Math.sin(s.phi) * Math.sin(s.theta),
      s.radius * Math.cos(s.phi),
      s.radius * Math.sin(s.phi) * Math.cos(s.theta),
    );
  }
  distanceToSquared(v) {
    return (this.x - v.x) ** 2 + (this.y - v.y) ** 2 + (this.z - v.z) ** 2;
  }
  distanceTo(v) {
    return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z);
  }
  lerpVectors(a, b, t) {
    return this.subVectors(b, a).multiplyScalar(t).add(a);
  }
  dot(v) {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }
  crossVectors(a, b) {
    return this.set(
      a.y * b.z - a.z * b.y,
      a.z * b.x - a.x * b.z,
      a.x * b.y - a.y * b.x,
    );
  }
  cross(v) {
    return this.crossVectors(this, v);
  }
  equals(v) {
    return this.x === v.x && this.y === v.y && this.z === v.z;
  }
  fromArray(a, i = 0) {
    return this.set(a[i], a[i + 1], a[i + 2]);
  }
  toArray(a = [], i = 0) {
    a[i] = this.x;
    a[i + 1] = this.y;
    a[i + 2] = this.z;
    return a;
  }
  fromBufferAttribute(a, i) {
    return this.set(a.getX(i), a.getY(i), a.getZ(i));
  }
  setFromMatrixScale(m) {
    const e = m.elements;
    return this.set(
      Math.hypot(e[0], e[1], e[2]),
      Math.hypot(e[4], e[5], e[6]),
      Math.hypot(e[8], e[9], e[10]),
    );
  }
  setFromMatrixPosition(m) {
    return this.fromArray(m.elements, 12);
  }
  applyMatrix4(m) {
    return this.fromArray(vec3.transformMat4([], this.toArray(), m.elements));
  }
  applyNormalMatrix(m) {
    return this.applyMatrix3(m).normalize();
  }
  applyMatrix3(m) {
    return this.fromArray(vec3.transformMat3([], this.toArray(), m.elements));
  }
  applyAxisAngle(axis, angle) {
    return this.applyQuaternion(new Quaternion().setFromAxisAngle(axis, angle));
  }
  applyQuaternion(q) {
    return this.fromArray(vec3.transformQuat([], this.toArray(), q.toArray()));
  }
  transformDirection(m) {
    return this.applyMatrix3(new Matrix3().setFromMatrix4(m)).normalize();
  }
}
export class Quaternion {
  slerpQuaternions(a, b, t) {
    return this.copy(a).slerp(b, t);
  }
  isQuaternion = true;
  fromArray(a, i = 0) {
    return this.set(a[i], a[i + 1], a[i + 2], a[i + 3]);
  }
  premultiply(q) {
    return this.multiplyQuaternions(q, this);
  }
  dot(q) {
    return this.x * q.x + this.y * q.y + this.z * q.z + this.w * q.w;
  }
  rotateTowards(q, step) {
    const angle = this.angleTo(q);
    return angle ? this.slerp(q, Math.min(1, step / angle)) : this;
  }
  angleTo(q) {
    return 2 * Math.acos(Math.min(1, Math.abs(this.dot(q))));
  }

  equals(q) {
    return this.x === q.x && this.y === q.y && this.z === q.z && this.w === q.w;
  }
  normalize() {
    return this.set(...quat.normalize([], this.toArray()));
  }
  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.set(x, y, z, w);
  }
  set(x, y, z, w) {
    Object.assign(this, { x, y, z, w });
    return this;
  }
  copy(q) {
    return this.set(q.x, q.y, q.z, q.w);
  }
  slerp(q, t) {
    return this.set(...quat.slerp([], this.toArray(), q.toArray(), t));
  }
  clone() {
    return new Quaternion().copy(this);
  }
  toArray() {
    return [this.x, this.y, this.z, this.w];
  }
  identity() {
    return this.set(0, 0, 0, 1);
  }
  setFromRotationMatrix(m) {
    return this.set(...quat.fromMat3([], mat3.fromMat4([], m.elements)));
  }
  invert() {
    return this.set(...quat.invert([], this.toArray()));
  }
  setFromAxisAngle(v, a) {
    return this.set(...quat.setAxisAngle([], v.toArray(), a));
  }
  setFromEuler(e) {
    this.identity();
    for (const axis of e.order) {
      const i = "XYZ".indexOf(axis),
        q = [0, 0, 0, 1],
        angle = e[axis.toLowerCase()] / 2;
      q[i] = Math.sin(angle);
      q[3] = Math.cos(angle);
      this.set(...quat.multiply([], this.toArray(), q));
    }
    return this;
  }
  multiplyQuaternions(a, b) {
    return this.set(...quat.multiply([], a.toArray(), b.toArray()));
  }
  multiply(b) {
    return this.multiplyQuaternions(this, b);
  }
  setFromUnitVectors(a, b) {
    const s = a.dot(b) + 1;
    const v = new Vector3().crossVectors(a, b);
    if (s < 1e-12) {
      if (Math.abs(a.x) > Math.abs(a.z)) v.set(-a.y, a.x, 0);
      else v.set(0, -a.z, a.y);
      v.normalize();
      return this.set(v.x, v.y, v.z, 0);
    }
    return this.set(...quat.normalize([], [v.x, v.y, v.z, s]));
  }
}
export class Matrix3 {
  isMatrix3 = true;
  set(a, b, c, d, e, f, g, h, i) {
    mat3.set(this.elements, a, d, g, b, e, h, c, f, i);
    return this;
  }
  copy(m) {
    mat3.copy(this.elements, m.elements);
    return this;
  }
  transpose() {
    mat3.transpose(this.elements, this.elements);
    return this;
  }
  invert() {
    if (!mat3.invert(this.elements, this.elements)) this.elements.fill(0);
    return this;
  }
  multiplyMatrices(a, b) {
    mat3.multiply(this.elements, a.elements, b.elements);
    return this;
  }
  multiply(b) {
    return this.multiplyMatrices(this, b);
  }
  premultiply(a) {
    return this.multiplyMatrices(a, this);
  }
  toArray(out = [], offset = 0) {
    for (let i = 0; i < 9; i++) out[i + offset] = this.elements[i];
    return out;
  }
  fromArray(data, offset = 0) {
    for (let i = 0; i < 9; i++) this.elements[i] = data[offset + i];
    return this;
  }
  identity() {
    mat3.identity(this.elements);
    return this;
  }
  clone() {
    const out = new Matrix3();
    mat3.copy(out.elements, this.elements);
    return out;
  }
  equals(m) {
    return mat3.exactEquals(this.elements, m.elements);
  }
  elements = mat3.identity([]);
  setFromMatrix4(m) {
    mat3.fromMat4(this.elements, m.elements);
    return this;
  }
  getNormalMatrix(m) {
    mat3.normalFromMat4(this.elements, m.elements);
    return this;
  }
}
export class Matrix4 {
  makePerspective(left, right, top, bottom, near, far, coordinateSystem = 2000, reversed = false) {
    const x = (2 * near) / (right - left);
    const y = (2 * near) / (top - bottom);
    const a = (right + left) / (right - left);
    const b = (top + bottom) / (top - bottom);
    if (!reversed && coordinateSystem!==2000 && coordinateSystem!==2001)
      throw new RangeError("Invalid projection coordinate system");
    let c, d;
    if (reversed) {
      c = near/(far-near);
      d = far*c;
    } else if (coordinateSystem === 2000) {
      c = -(far + near) / (far - near);
      d = (-2 * far * near) / (far - near);
    } else {
      c = -far / (far - near);
      d = (-far * near) / (far - near);
    }
    return this.set(x, 0, a, 0, 0, y, b, 0, 0, 0, c, d, 0, 0, -1, 0);
  }
  makeOrthographic(left, right, top, bottom, near, far, coordinateSystem = 2000, reversed = false) {
    const x = 2 / (right - left);
    const y = 2 / (top - bottom);
    const a = -(right + left) / (right - left);
    const b = -(top + bottom) / (top - bottom);
    if (!reversed && coordinateSystem!==2000 && coordinateSystem!==2001)
      throw new RangeError("Invalid projection coordinate system");
    let c, d;
    if (reversed) {
      c = 1/(far-near);
      d = far*c;
    } else if (coordinateSystem === 2000) {
      c = -2 / (far - near);
      d = -(far + near) / (far - near);
    } else {
      c = -1 / (far - near);
      d = -near / (far - near);
    }
    return this.set(x, 0, 0, a, 0, y, 0, b, 0, 0, c, d, 0, 0, 0, 1);
  }
  equals(m) {
    return mat4.exactEquals(this.elements, m.elements);
  }

  set(...entries) {
    for (let i = 0; i < 16; i++)
      this.elements[(i % 4) * 4 + (i >> 2)] = entries[i];
    return this;
  }
  scale(v) {
    mat4.scale(this.elements, this.elements, v.toArray());
    return this;
  }

  makeRotationFromEuler(e) {
    return this.makeRotationFromQuaternion(new Quaternion().setFromEuler(e));
  }
  makeRotationFromQuaternion(q) {
    mat4.fromQuat(this.elements, q.toArray());
    return this;
  }

  getMaxScaleOnAxis() {
    const e = this.elements;
    return Math.max(
      Math.hypot(e[0], e[1], e[2]),
      Math.hypot(e[4], e[5], e[6]),
      Math.hypot(e[8], e[9], e[10]),
    );
  }
  makeRotationX(angle) {
    mat4.fromXRotation(this.elements, angle);
    return this;
  }
  makeRotationY(angle) {
    mat4.fromYRotation(this.elements, angle);
    return this;
  }
  makeRotationZ(angle) {
    mat4.fromZRotation(this.elements, angle);
    return this;
  }
  makeScale(x, y, z) {
    mat4.fromScaling(this.elements, [x, y, z]);
    return this;
  }
  makeTranslation(x, y, z) {
    mat4.fromTranslation(this.elements, x?.isVector3 ? x.toArray() : [x, y, z]);
    return this;
  }
  elements = mat4.identity([]);
  identity() {
    mat4.identity(this.elements);
    return this;
  }
  copy(m) {
    mat4.copy(this.elements, m.elements);
    return this;
  }
  clone() {
    return new Matrix4().copy(this);
  }
  lookAt(eye, target, up) {
    const z = new Vector3().subVectors(eye, target);
    if (!z.lengthSq()) z.z = 1;
    z.normalize();
    const x = new Vector3().crossVectors(up, z);
    if (!x.lengthSq()) {
      if (Math.abs(up.z) === 1) z.x += 0.0001;
      else z.z += 0.0001;
      x.crossVectors(up, z.normalize());
    }
    x.normalize();
    const y = new Vector3().crossVectors(z, x);
    for (const [axis, v] of [x, y, z].entries())
      v.toArray(this.elements, axis * 4);
    return this;
  }
  makeBasis(a, b, c) {
    this.identity();
    a.toArray(this.elements, 0);
    b.toArray(this.elements, 4);
    c.toArray(this.elements, 8);
    return this;
  }
  copyPosition(m) {
    for (let j = 12; j < 15; j++) this.elements[j] = m.elements[j];
    return this;
  }
  determinant() {
    return mat4.determinant(this.elements);
  }
  invert() {
    mat4.invert(this.elements, this.elements);
    return this;
  }
  multiplyMatrices(a, b) {
    mat4.multiply(this.elements, a.elements, b.elements);
    return this;
  }
  multiply(b) {
    return this.multiplyMatrices(this, b);
  }
  premultiply(a) {
    return this.multiplyMatrices(a, this);
  }
  setPosition(x, y, z) {
    if (x.isVector3) ({ x, y, z } = x);
    this.elements[12] = x;
    this.elements[13] = y;
    this.elements[14] = z;
    return this;
  }
  setFromMatrix3(m) {
    this.identity();
    for (let i = 0; i < 9; i++)
      this.elements[i + Math.floor(i / 3)] = m.elements[i];
    return this;
  }
  compose(p, q, s) {
    mat4.fromRotationTranslationScale(
      this.elements,
      q.toArray(),
      p.toArray(),
      s.toArray(),
    );
    return this;
  }
  decompose(p, q, s) {
    p.setFromMatrixPosition(this);
    const scale = mat4.getScaling([], this.elements);
    if (this.determinant() < 0) scale[0] *= -1;
    s.fromArray(scale);
    const r = mat4.scale(
      [],
      this.elements,
      scale.map((n) => 1 / n),
    );
    q.set(...quat.fromMat3([], mat3.fromMat4([], r)));
    return this;
  }
  fromArray(a, i = 0) {
    for (let j = 0; j < 16; j++) this.elements[j] = a[i + j];
    return this;
  }
  toArray(a = [], i = 0) {
    for (let j = 0; j < 16; j++) a[i + j] = this.elements[j];
    return a;
  }
}
// three's exact SRGBToLinear/LinearToSRGB (src/math/ColorManagement.js) -
// gamma's exponent is the literal constant 0.41666, not 1/2.4 (0.4166666...):
// three rounds it, so matching 1/2.4 exactly would drift from it below the
// 8th decimal place. Everything else is the same formula, precomputed.
const lin = (x) => (x < 0.04045 ? x * 0.0773993808 : (x * 0.9478672986 + 0.0521327014) ** 2.4);
const gamma = (x) =>
  x < 0.0031308 ? x * 12.92 : 1.055 * x ** 0.41666 - 0.055;
// three's SRGBColorSpace value, as a literal: core.js's own SRGBColorSpace
// constant can't be imported here (core.js imports this file - a cycle).
// Only "srgb" and ColorManagement.workingColorSpace ("srgb-linear") exist
// as color spaces, matching ColorManagement.convert()'s own two-case check.
const SRGB = "srgb";
export class Color {
  sub(c) {
    return this.setRGB(
      Math.max(0, this.r - c.r),
      Math.max(0, this.g - c.g),
      Math.max(0, this.b - c.b),
    );
  }
  setScalar(x) {
    return this.setRGB(x, x, x);
  }
  lerp(c, t) {
    return this.setRGB(
      this.r + (c.r - this.r) * t,
      this.g + (c.g - this.g) * t,
      this.b + (c.b - this.b) * t,
    );
  }
  lerpColors(a, b, t) {
    return this.copy(a).lerp(b, t);
  }
  equals(c) {
    return this.r === c.r && this.g === c.g && this.b === c.b;
  }
  getHex(colorSpace = SRGB) {
    const c = new Color(this);
    ColorManagement.convert(c, ColorManagement.workingColorSpace, colorSpace);
    return (
      Math.round(MathUtils.clamp(c.r * 255, 0, 255)) * 65536 +
      Math.round(MathUtils.clamp(c.g * 255, 0, 255)) * 256 +
      Math.round(MathUtils.clamp(c.b * 255, 0, 255))
    );
  }
  setHSL(h, s, l, colorSpace = ColorManagement.workingColorSpace) {
    h = ((h % 1) + 1) % 1;
    s = Math.min(1, Math.max(0, s));
    l = Math.min(1, Math.max(0, l));
    const channel = (i) => {
      const k = (i + h * 12) % 12;
      return (
        l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
      );
    };
    this.r = channel(0);
    this.g = channel(8);
    this.b = channel(4);
    return ColorManagement.convert(this, colorSpace, ColorManagement.workingColorSpace);
  }

  isColor = true;
  r = 1;
  g = 1;
  b = 1;
  constructor(...args) {
    this.set(...args);
  }
  set(r = 0xffffff, g, b) {
    if (g !== undefined) return this.setRGB(r, g, b);
    if (r?.isColor) return this.copy(r);
    if (typeof r === "string") return this.setStyle(r);
    return this.setHex(r);
  }
  // CSS-style strings: #rgb, #rrggbb, rgb()/rgba(), hsl()/hsla() (ints,
  // percentages and extra spaces all accepted), and NAMES keywords. Matches
  // three's Color.setStyle: on an unknown string it warns and leaves the
  // color unchanged.
  setStyle(style, colorSpace = SRGB) {
    let m;
    if ((m = /^((?:rgb|hsl)a?)\(\s*([^)]*)\)/.exec(style))) {
      const components = m[2];
      let c;
      switch (m[1]) {
        case "rgb":
        case "rgba":
          if (
            (c =
              /^\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(
                components,
              ))
          ) {
            return this.setRGB(
              ...[c[1], c[2], c[3]].map((v) => Math.min(255, parseInt(v, 10)) / 255),
              colorSpace,
            );
          }
          if (
            (c =
              /^\s*(\d+(?:\.\d+)?|\.\d+)%\s*,\s*(\d+(?:\.\d+)?|\.\d+)%\s*,\s*(\d+(?:\.\d+)?|\.\d+)%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(
                components,
              ))
          ) {
            return this.setRGB(
              ...[c[1], c[2], c[3]].map((v) => Math.min(100, parseFloat(v)) / 100),
              colorSpace,
            );
          }
          break;
        case "hsl":
        case "hsla":
          if (
            (c =
              /^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*(\d+(?:\.\d+)?|\.\d+)%\s*,\s*(\d+(?:\.\d+)?|\.\d+)%\s*(?:,\s*(\d+(?:\.\d+)?|\.\d+)\s*)?$/.exec(
                components,
              ))
          ) {
            return this.setHSL(
              parseFloat(c[1]) / 360,
              parseFloat(c[2]) / 100,
              parseFloat(c[3]) / 100,
              colorSpace,
            );
          }
          break;
      }
    } else if ((m = /^#([A-Fa-f\d]+)$/.exec(style))) {
      const hex = m[1];
      if (hex.length === 3) {
        return this.setRGB(
          ...[0, 1, 2].map((i) => parseInt(hex.charAt(i), 16) / 15),
          colorSpace,
        );
      }
      if (hex.length === 6) {
        return this.setHex(parseInt(hex, 16), colorSpace);
      }
      console.warn("THREE.Color: Invalid hex color " + style + ".");
      return this;
    } else if (style && style.length > 0) {
      return this.setColorName(style, colorSpace);
    }
    if (style) console.warn("THREE.Color: Unknown color " + style);
    return this;
  }
  setColorName(style, colorSpace = SRGB) {
    const hex = NAMES[style.toLowerCase()];
    if (hex !== undefined) return this.setHex(hex, colorSpace);
    console.warn("THREE.Color: Unknown color " + style);
    return this;
  }
  setRGB(r, g, b, colorSpace = ColorManagement.workingColorSpace) {
    this.r = r;
    this.g = g;
    this.b = b;
    return ColorManagement.convert(this, colorSpace, ColorManagement.workingColorSpace);
  }
  copy(c) {
    return this.setRGB(c.r, c.g, c.b);
  }
  clone() {
    return new Color(this);
  }
  add(c) {
    return this.setRGB(this.r + c.r, this.g + c.g, this.b + c.b);
  }
  multiply(c) {
    return this.setRGB(this.r * c.r, this.g * c.g, this.b * c.b);
  }
  multiplyScalar(s) {
    return this.setRGB(this.r * s, this.g * s, this.b * s);
  }
  setHex(hex, colorSpace = SRGB) {
    hex = Math.floor(hex);
    this.r = ((hex >> 16) & 255) / 255;
    this.g = ((hex >> 8) & 255) / 255;
    this.b = (hex & 255) / 255;
    return ColorManagement.convert(this, colorSpace, ColorManagement.workingColorSpace);
  }
  convertSRGBToLinear() {
    return this.setRGB(...this.toArray().map(lin));
  }
  convertLinearToSRGB() {
    return this.setRGB(...this.toArray().map(gamma));
  }
  getHexString(colorSpace = SRGB) {
    return ("000000" + this.getHex(colorSpace).toString(16)).slice(-6);
  }
  fromArray(a, i = 0) {
    return this.setRGB(a[i], a[i + 1], a[i + 2]);
  }
  toArray(a = [], i = 0) {
    a[i] = this.r;
    a[i + 1] = this.g;
    a[i + 2] = this.b;
    return a;
  }
}
export class Plane {
  isPlane = true;
  toJSON() { return {normal:this.normal.toArray(),constant:this.constant}; }
  fromJSON(data) {
    this.normal.fromArray(data.normal);
    this.constant = data.constant;
    return this;
  }
  constructor(normal = new Vector3(1, 0, 0), constant = 0) {
    Object.assign(this, { normal, constant });
  }
  set(n, c) {
    this.normal.copy(n);
    this.constant = c;
    return this;
  }
  copy(source) {
    return this.set(source.normal, source.constant);
  }
  setFromNormalAndCoplanarPoint(n, p) {
    return this.set(n, -n.dot(p));
  }
  distanceToPoint(p) {
    return this.normal.dot(p) + this.constant;
  }
  projectPoint(p, out) {
    return out.copy(p).addScaledVector(this.normal, -this.distanceToPoint(p));
  }
}
export class Frustum {
  planes = Array.from({ length: 6 }, () => new Plane());
  copy(source) {
    source.planes.forEach(({ normal, constant }, i) =>
      this.planes[i].set(normal, constant),
    );
    return this;
  }
  setFromProjectionMatrix(m,coordinateSystem=2000,reversed=false) {
    if (coordinateSystem!==2000 && coordinateSystem!==2001) throw new RangeError("Invalid clip coordinate system");
    const e = m.elements;
    // Preserve references to the six public planes when the camera moves.
    const extract = (index,row,sign,w=1) => {
      const p = this.planes[index];
      p.normal.set(w*e[3]+sign*e[row],w*e[7]+sign*e[row+4],w*e[11]+sign*e[row+8]);
      const scale = 1/p.normal.length();
      p.normal.multiplyScalar(scale);
      p.constant = (w*e[15]+sign*e[row+12])*scale;
    };
    extract(0,0,-1);
    extract(1,0,1);
    extract(2,1,1);
    extract(3,1,-1);
    extract(reversed ? 5 : 4,2,-1);
    extract(reversed ? 4 : 5,2,1,reversed || coordinateSystem===2001 ? 0 : 1);
    return this;
  }
  intersectsBox({ min, max }) {
    // Reject only when even the furthest corner is outside a clip plane.
    for (const { normal: n, constant } of this.planes) {
      const distance =
        n.x * (n.x >= 0 ? max.x : min.x) +
        n.y * (n.y >= 0 ? max.y : min.y) +
        n.z * (n.z >= 0 ? max.z : min.z) +
        constant;
      if (distance < 0) return false;
    }
    return true;
  }
  intersectsSphere({ center: p, radius: r }) {
    return !this.planes.some((plane) => plane.distanceToPoint(p) < -r);
  }
  intersectsObject(o) {
    const obj = o.isInstancedMesh || o.isBatchedMesh || o.isSkinnedMesh ? o : o.geometry;
    if (!obj.boundingSphere) obj.computeBoundingSphere();
    const { center, radius } = obj.boundingSphere;
    const p = center.clone().applyMatrix4(o.matrixWorld),
      r = radius * Math.max(...mat4.getScaling([], o.matrixWorld.elements));
    return !this.planes.some((plane) => plane.distanceToPoint(p) < -r);
  }
}
// Both of ColorManagement's own spaces share these: Rec. 709 to CIE XYZ, and
// back.
const toXYZ = new Matrix3().set(
    0.4123908, 0.3575843, 0.1804808,
    0.212639, 0.7151687, 0.0721923,
    0.0193308, 0.1191948, 0.9505322,
  ),
  fromXYZ = new Matrix3().set(
    3.2409699, -1.5373832, -0.4986108,
    -0.9692436, 1.8759675, 0.0415551,
    0.0556301, -0.203977, 1.0569715,
  );
for (const space of Object.values(ColorManagement.spaces))
  Object.assign(space, { toXYZ, fromXYZ });

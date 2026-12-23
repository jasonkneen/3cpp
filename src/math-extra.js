// Methods three.js exports on Vector2/3/4, Matrix3/4, Quaternion, Euler,
// Color, Box3, Sphere, Plane, Ray, Triangle, Frustum, Spherical that
// src/math.js, src/core.js and src/spatial.js (storage's files) don't
// have yet, plus the three classes (Box2, Line3, Cylindrical) that don't
// exist at all. Added only as new prototype methods/statics on the
// classes storage already exports, through their public x/y/z/set() and
// existing methods, so storage's backing-store work isn't touched. Ported
// from three@0.188.0 (MIT, see THREE-LICENSE) to three's own formulas.
import { Vector2, Vector3, Matrix3, Matrix4, Quaternion, Color, Plane, MathUtils, Frustum } from "./math.js";
import { Euler } from "./core.js";
import { Box3, Sphere, Ray, Triangle, Vector4, Spherical } from "./spatial.js";
import { NAMES as COLOR_NAMES } from "./color-names.js";
import { ColorManagement, WebGLCoordinateSystem } from "./constants.js";

const clamp = MathUtils.clamp;

// --- Vector2 ---
Object.defineProperties(Vector2.prototype, {
  width: { get() { return this.x; }, set(v) { this.x = v; } },
  height: { get() { return this.y; }, set(v) { this.y = v; } },
});
Object.assign(Vector2.prototype, {
  // isVector2, subVectors, distanceTo and distanceToSquared now live on the
  // Vector2 class itself (added by parts in cpp-engine); don't redefine
  // them here, or this silently shadows them again.
  setX(x) { this.x = x; return this; },
  setY(y) { this.y = y; return this; },
  setComponent(i, v) {
    if (i === 0) this.x = v; else if (i === 1) this.y = v;
    else throw RangeError("index is out of range: " + i);
    return this;
  },
  getComponent(i) {
    if (i === 0) return this.x; if (i === 1) return this.y;
    throw RangeError("index is out of range: " + i);
  },
  addScalar(s) { return this.set(this.x + s, this.y + s); },
  addVectors(a, b) { return this.set(a.x + b.x, a.y + b.y); },
  subScalar(s) { return this.set(this.x - s, this.y - s); },
  multiply(v) { return this.set(this.x * v.x, this.y * v.y); },
  divide(v) { return this.set(this.x / v.x, this.y / v.y); },
  min(v) { return this.set(Math.min(this.x, v.x), Math.min(this.y, v.y)); },
  max(v) { return this.set(Math.max(this.x, v.x), Math.max(this.y, v.y)); },
  clamp(min, max) {
    return this.set(
      clamp(this.x, min.x, max.x),
      clamp(this.y, min.y, max.y),
    );
  },
  clampScalar(min, max) {
    return this.set(clamp(this.x, min, max), clamp(this.y, min, max));
  },
  floor() { return this.set(Math.floor(this.x), Math.floor(this.y)); },
  ceil() { return this.set(Math.ceil(this.x), Math.ceil(this.y)); },
  round() { return this.set(Math.round(this.x), Math.round(this.y)); },
  roundToZero() {
    return this.set(Math.trunc(this.x), Math.trunc(this.y));
  },
  negate() { return this.set(-this.x, -this.y); },
  cross(v) { return this.x * v.y - this.y * v.x; },
  manhattanLength() { return Math.abs(this.x) + Math.abs(this.y); },
  angle() {
    const a = Math.atan2(-this.y, -this.x) + Math.PI;
    return a;
  },
  angleTo(v) {
    const denom = Math.sqrt(this.lengthSq() * v.lengthSq());
    if (denom === 0) return Math.PI / 2;
    return Math.acos(clamp(this.dot(v) / denom, -1, 1));
  },
  manhattanDistanceTo(v) {
    return Math.abs(this.x - v.x) + Math.abs(this.y - v.y);
  },
  setLength(length) {
    return this.normalize().multiplyScalar(length);
  },
  lerpVectors(a, b, t) {
    return this.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
  },
  rotateAround(center, angle) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const x = this.x - center.x, y = this.y - center.y;
    return this.set(
      x * c - y * s + center.x,
      x * s + y * c + center.y,
    );
  },
  random() { return this.set(Math.random(), Math.random()); },
});

// --- Vector3 ---
Object.assign(Vector3.prototype, {
  multiplyVectors(a, b) { return this.set(a.x * b.x, a.y * b.y, a.z * b.z); },
  clamp(min, max) {
    return this.set(
      clamp(this.x, min.x, max.x),
      clamp(this.y, min.y, max.y),
      clamp(this.z, min.z, max.z),
    );
  },
  floor() {
    return this.set(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z));
  },
  ceil() {
    return this.set(Math.ceil(this.x), Math.ceil(this.y), Math.ceil(this.z));
  },
  roundToZero() {
    return this.set(Math.trunc(this.x), Math.trunc(this.y), Math.trunc(this.z));
  },
  manhattanLength() {
    return Math.abs(this.x) + Math.abs(this.y) + Math.abs(this.z);
  },
  projectOnVector(v) {
    const denom = v.lengthSq();
    if (denom === 0) return this.set(0, 0, 0);
    const scalar = v.dot(this) / denom;
    return this.copy(v).multiplyScalar(scalar);
  },
  reflect(normal) {
    return this.sub(normal.clone().multiplyScalar(2 * this.dot(normal)));
  },
  manhattanDistanceTo(v) {
    return Math.abs(this.x - v.x) + Math.abs(this.y - v.y) + Math.abs(this.z - v.z);
  },
  setFromSphericalCoords(radius, phi, theta) {
    const sinPhi = Math.sin(phi);
    return this.set(
      sinPhi * Math.sin(theta) * radius,
      Math.cos(phi) * radius,
      sinPhi * Math.cos(theta) * radius,
    );
  },
  setFromCylindrical(c) {
    return this.setFromCylindricalCoords(c.radius, c.theta, c.y);
  },
  setFromCylindricalCoords(radius, theta, y) {
    return this.set(radius * Math.sin(theta), y, radius * Math.cos(theta));
  },
  setFromMatrix3Column(m, index) {
    return this.fromArray(m.elements, index * 3);
  },
  setFromEuler(e) {
    return this.set(e.x, e.y, e.z);
  },
  random() {
    return this.set(Math.random(), Math.random(), Math.random());
  },
  randomDirection() {
    const theta = Math.random() * Math.PI * 2;
    const u = Math.random() * 2 - 1;
    const c = Math.sqrt(1 - u * u);
    return this.set(c * Math.cos(theta), u, c * Math.sin(theta));
  },
});

// --- Vector4 (core.js's Object3D and spatial.js's own Vector4 cover the
// basics; three's remaining surface, including the quaternion/matrix axis
// extraction three uses for gizmos and skinning) ---
Object.assign(Vector4.prototype, {
  setScalar(s) { return this.set(s, s, s, s); },
  setX(x) { this.x = x; return this; },
  setY(y) { this.y = y; return this; },
  setZ(z) { this.z = z; return this; },
  setW(w) { this.w = w; return this; },
  setComponent(i, v) {
    this["xyzw"[i]] = v;
    return this;
  },
  getComponent(i) { return this["xyzw"[i]]; },
  add(v) { return this.set(this.x + v.x, this.y + v.y, this.z + v.z, this.w + v.w); },
  addScalar(s) { return this.set(this.x + s, this.y + s, this.z + s, this.w + s); },
  addVectors(a, b) {
    return this.set(a.x + b.x, a.y + b.y, a.z + b.z, a.w + b.w);
  },
  addScaledVector(v, s) {
    return this.set(this.x + v.x * s, this.y + v.y * s, this.z + v.z * s, this.w + v.w * s);
  },
  sub(v) { return this.set(this.x - v.x, this.y - v.y, this.z - v.z, this.w - v.w); },
  subScalar(s) { return this.set(this.x - s, this.y - s, this.z - s, this.w - s); },
  subVectors(a, b) {
    return this.set(a.x - b.x, a.y - b.y, a.z - b.z, a.w - b.w);
  },
  multiply(v) { return this.set(this.x * v.x, this.y * v.y, this.z * v.z, this.w * v.w); },
  divide(v) { return this.set(this.x / v.x, this.y / v.y, this.z / v.z, this.w / v.w); },
  divideScalar(s) { return this.multiplyScalar(1 / s); },
  setAxisAngleFromQuaternion(q) {
    const qw = clamp(q.w, -1, 1);
    this.w = 2 * Math.acos(qw);
    const s = Math.sqrt(1 - qw * qw);
    if (s < 1e-4) return this.set(1, 0, 0, this.w);
    return this.set(q.x / s, q.y / s, q.z / s, this.w);
  },
  setAxisAngleFromRotationMatrix(m) {
    // General (non-singular) case only: covers every rotation that isn't
    // exactly 0 or 180 degrees, which three.js special-cases separately.
    const te = m.elements;
    const [m11, m12, m13, m21, m22, m23, m31, m32, m33] = [
      te[0], te[4], te[8], te[1], te[5], te[9], te[2], te[6], te[10],
    ];
    const angle = Math.acos(clamp((m11 + m22 + m33 - 1) / 2, -1, 1));
    const x = m32 - m23, y = m13 - m31, z = m21 - m12;
    const len = Math.hypot(x, y, z) || 1;
    return this.set(x / len, y / len, z / len, angle);
  },
  setFromMatrixPosition(m) {
    const e = m.elements;
    return this.set(e[12], e[13], e[14], 1);
  },
  min(v) {
    return this.set(
      Math.min(this.x, v.x), Math.min(this.y, v.y),
      Math.min(this.z, v.z), Math.min(this.w, v.w),
    );
  },
  max(v) {
    return this.set(
      Math.max(this.x, v.x), Math.max(this.y, v.y),
      Math.max(this.z, v.z), Math.max(this.w, v.w),
    );
  },
  clamp(min, max) {
    return this.set(
      clamp(this.x, min.x, max.x), clamp(this.y, min.y, max.y),
      clamp(this.z, min.z, max.z), clamp(this.w, min.w, max.w),
    );
  },
  clampScalar(min, max) {
    return this.set(
      clamp(this.x, min, max), clamp(this.y, min, max),
      clamp(this.z, min, max), clamp(this.w, min, max),
    );
  },
  clampLength(min, max) {
    const length = this.length();
    return this.multiplyScalar(clamp(length, min, max) / (length || 1));
  },
  ceil() {
    return this.set(Math.ceil(this.x), Math.ceil(this.y), Math.ceil(this.z), Math.ceil(this.w));
  },
  round() {
    return this.set(Math.round(this.x), Math.round(this.y), Math.round(this.z), Math.round(this.w));
  },
  roundToZero() {
    return this.set(Math.trunc(this.x), Math.trunc(this.y), Math.trunc(this.z), Math.trunc(this.w));
  },
  negate() { return this.multiplyScalar(-1); },
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z + this.w * v.w; },
  lengthSq() { return this.dot(this); },
  length() { return Math.sqrt(this.lengthSq()); },
  manhattanLength() {
    return Math.abs(this.x) + Math.abs(this.y) + Math.abs(this.z) + Math.abs(this.w);
  },
  normalize() { return this.divideScalar(this.length() || 1); },
  setLength(length) { return this.normalize().multiplyScalar(length); },
  lerp(v, t) {
    return this.set(
      this.x + (v.x - this.x) * t, this.y + (v.y - this.y) * t,
      this.z + (v.z - this.z) * t, this.w + (v.w - this.w) * t,
    );
  },
  lerpVectors(a, b, t) {
    return this.set(
      a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t,
      a.z + (b.z - a.z) * t, a.w + (b.w - a.w) * t,
    );
  },
  fromBufferAttribute(attribute, index) {
    return this.set(
      attribute.getX(index), attribute.getY(index),
      attribute.getZ(index), attribute.getW(index),
    );
  },
  random() {
    return this.set(Math.random(), Math.random(), Math.random(), Math.random());
  },
});

// --- Matrix3 ---
Object.assign(Matrix3.prototype, {
  extractBasis(xAxis, yAxis, zAxis) {
    xAxis.setFromMatrix3Column(this, 0);
    yAxis.setFromMatrix3Column(this, 1);
    zAxis.setFromMatrix3Column(this, 2);
    return this;
  },
  multiplyScalar(s) {
    const e = this.elements;
    for (let i = 0; i < 9; i++) e[i] *= s;
    return this;
  },
  determinant() {
    const e = this.elements;
    const [a, b, c, d, f, g, h, i, j] = e;
    return a * f * j - a * g * i - b * d * j + b * g * h + c * d * i - c * f * h;
  },
  transposeIntoArray(r) {
    const m = this.elements;
    r[0] = m[0]; r[1] = m[3]; r[2] = m[6];
    r[3] = m[1]; r[4] = m[4]; r[5] = m[7];
    r[6] = m[2]; r[7] = m[5]; r[8] = m[8];
    return r;
  },
  setUvTransform(tx, ty, sx, sy, rotation, cx, cy) {
    const c = Math.cos(rotation), s = Math.sin(rotation);
    return this.set(
      sx * c, sx * s, -sx * (c * cx + s * cy) + cx + tx,
      -sy * s, sy * c, -sy * (-s * cx + c * cy) + cy + ty,
      0, 0, 1,
    );
  },
  scale(sx, sy) { return this.premultiply(new Matrix3().makeScale(sx, sy)); },
  rotate(theta) { return this.premultiply(new Matrix3().makeRotation(-theta)); },
  translate(tx, ty) {
    return this.premultiply(new Matrix3().makeTranslation(tx, ty));
  },
  makeTranslation(x, y) {
    if (x?.isVector2) ({ x, y } = x);
    return this.set(1, 0, x, 0, 1, y, 0, 0, 1);
  },
  makeRotation(theta) {
    const c = Math.cos(theta), s = Math.sin(theta);
    return this.set(c, -s, 0, s, c, 0, 0, 0, 1);
  },
  makeScale(x, y) {
    return this.set(x, 0, 0, 0, y, 0, 0, 0, 1);
  },
});

// --- Matrix4 ---
const basisX = new Vector3();
Object.assign(Matrix4.prototype, {
  isMatrix4: true,
  extractBasis(xAxis, yAxis, zAxis) {
    xAxis.setFromMatrixColumn(this, 0);
    yAxis.setFromMatrixColumn(this, 1);
    zAxis.setFromMatrixColumn(this, 2);
    return this;
  },
  extractRotation(m) {
    if (m.determinantAffine() === 0) return this.identity();
    const te = this.elements, me = m.elements;
    const scaleX = 1 / basisX.setFromMatrixColumn(m, 0).length();
    const scaleY = 1 / basisX.setFromMatrixColumn(m, 1).length();
    const scaleZ = 1 / basisX.setFromMatrixColumn(m, 2).length();
    te[0] = me[0] * scaleX; te[1] = me[1] * scaleX; te[2] = me[2] * scaleX; te[3] = 0;
    te[4] = me[4] * scaleY; te[5] = me[5] * scaleY; te[6] = me[6] * scaleY; te[7] = 0;
    te[8] = me[8] * scaleZ; te[9] = me[9] * scaleZ; te[10] = me[10] * scaleZ; te[11] = 0;
    te[12] = 0; te[13] = 0; te[14] = 0; te[15] = 1;
    return this;
  },
  multiplyScalar(s) {
    const e = this.elements;
    for (let i = 0; i < 16; i++) e[i] *= s;
    return this;
  },
  determinantAffine() {
    const e = this.elements;
    const [n11, n12, n13, n21, n22, n23, n31, n32, n33] = [
      e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10],
    ];
    return (
      n11 * (n22 * n33 - n23 * n32) -
      n12 * (n21 * n33 - n23 * n31) +
      n13 * (n21 * n32 - n22 * n31)
    );
  },
  transpose() {
    const e = this.elements;
    let t;
    t = e[1]; e[1] = e[4]; e[4] = t;
    t = e[2]; e[2] = e[8]; e[8] = t;
    t = e[6]; e[6] = e[9]; e[9] = t;
    t = e[3]; e[3] = e[12]; e[12] = t;
    t = e[7]; e[7] = e[13]; e[13] = t;
    t = e[11]; e[11] = e[14]; e[14] = t;
    return this;
  },
  makeRotationAxis(axis, angle) {
    const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
    const { x, y, z } = axis, tx = t * x, ty = t * y;
    return this.set(
      tx * x + c, tx * y - s * z, tx * z + s * y, 0,
      tx * y + s * z, ty * y + c, ty * z - s * x, 0,
      tx * z - s * y, ty * z + s * x, t * z * z + c, 0,
      0, 0, 0, 1,
    );
  },
  makeShear(xy, xz, yx, yz, zx, zy) {
    return this.set(
      1, yx, zx, 0,
      xy, 1, zy, 0,
      xz, yz, 1, 0,
      0, 0, 0, 1,
    );
  },
  makePerspective(left, right, top, bottom, near, far, coordinateSystem = 2000) {
    const x = (2 * near) / (right - left);
    const y = (2 * near) / (top - bottom);
    const a = (right + left) / (right - left);
    const b = (top + bottom) / (top - bottom);
    let c, d;
    if (coordinateSystem === 2000) {
      c = -(far + near) / (far - near);
      d = (-2 * far * near) / (far - near);
    } else {
      c = -far / (far - near);
      d = (-far * near) / (far - near);
    }
    return this.set(x, 0, a, 0, 0, y, b, 0, 0, 0, c, d, 0, 0, -1, 0);
  },
  makeOrthographic(left, right, top, bottom, near, far, coordinateSystem = 2000) {
    const x = 2 / (right - left);
    const y = 2 / (top - bottom);
    const a = -(right + left) / (right - left);
    const b = -(top + bottom) / (top - bottom);
    let c, d;
    if (coordinateSystem === 2000) {
      c = -2 / (far - near);
      d = -(far + near) / (far - near);
    } else {
      c = -1 / (far - near);
      d = -near / (far - near);
    }
    return this.set(x, 0, 0, a, 0, y, 0, b, 0, 0, c, d, 0, 0, 0, 1);
  },
});

// --- Quaternion ---
Object.assign(Quaternion.prototype, {
  conjugate() { return this.set(-this.x, -this.y, -this.z, this.w); },
  lengthSq() { return this.dot(this); },
  length() { return Math.sqrt(this.lengthSq()); },
  random() {
    // Marsaglia's method for a uniform unit quaternion.
    const u1 = Math.random(), u2 = Math.random() * 2 * Math.PI, u3 = Math.random() * 2 * Math.PI;
    const sqrt1u1 = Math.sqrt(1 - u1), sqrtu1 = Math.sqrt(u1);
    return this.set(
      sqrt1u1 * Math.sin(u2), sqrt1u1 * Math.cos(u2),
      sqrtu1 * Math.sin(u3), sqrtu1 * Math.cos(u3),
    );
  },
  fromBufferAttribute(attribute, index) {
    return this.set(
      attribute.getX(index), attribute.getY(index),
      attribute.getZ(index), attribute.getW(index),
    );
  },
  toJSON() { return this.toArray(); },
});
Quaternion.slerpFlat = (dst, dstOffset, src0, srcOffset0, src1, srcOffset1, t) => {
  const a = new Quaternion().fromArray(src0, srcOffset0);
  const b = new Quaternion().fromArray(src1, srcOffset1);
  a.slerp(b, t);
  for (let i = 0; i < 4; i++) dst[dstOffset + i] = a.toArray()[i];
  return dst;
};
Quaternion.multiplyQuaternionsFlat = (dst, dstOffset, src0, srcOffset0, src1, srcOffset1) => {
  const a = new Quaternion().fromArray(src0, srcOffset0);
  const b = new Quaternion().fromArray(src1, srcOffset1);
  a.multiply(b);
  for (let i = 0; i < 4; i++) dst[dstOffset + i] = a.toArray()[i];
  return dst;
};

// --- Euler ---
Euler.DEFAULT_ORDER = "XYZ";
Object.assign(Euler.prototype, {
  setFromVector3(v, order = this.order) { return this.set(v.x, v.y, v.z, order); },
  reorder(newOrder) {
    return this.setFromQuaternion(this.q, newOrder);
  },
});

// --- Color ---
Color.NAMES = COLOR_NAMES;
Object.assign(Color.prototype, {
  // setStyle/setColorName now live on the Color class itself in math.js,
  // which three's own Color.setStyle/setColorName are matched against; do
  // not redefine them here; patching them again on the prototype would
  // silently shadow the correct implementation.
  copySRGBToLinear(color) { return this.setRGB(...color.toArray().map(linFn)); },
  copyLinearToSRGB(color) { return this.setRGB(...color.toArray().map(gammaFn)); },
  // target/colorSpace defaults and conversion direction match three's real
  // Color.getHSL/getRGB/getStyle: convert a copy from the working color
  // space to the requested one, read that copy, leave `this` untouched.
  getHSL(target, colorSpace = ColorManagement.workingColorSpace) {
    const c = new Color(this);
    ColorManagement.convert(c, ColorManagement.workingColorSpace, colorSpace);
    const [r, g, b] = c.toArray();
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let hue = 0, saturation = 0;
    const lightness = (min + max) / 2;
    if (min !== max) {
      const delta = max - min;
      saturation = lightness <= 0.5 ? delta / (max + min) : delta / (2 - max - min);
      if (max === r) hue = (g - b) / delta + (g < b ? 6 : 0);
      else if (max === g) hue = (b - r) / delta + 2;
      else hue = (r - g) / delta + 4;
      hue /= 6;
    }
    return Object.assign(target, { h: hue, s: saturation, l: lightness });
  },
  getRGB(target, colorSpace = ColorManagement.workingColorSpace) {
    const c = new Color(this);
    ColorManagement.convert(c, ColorManagement.workingColorSpace, colorSpace);
    target.r = c.r; target.g = c.g; target.b = c.b;
    return target;
  },
  getStyle(colorSpace = "srgb") {
    const c = new Color(this);
    ColorManagement.convert(c, ColorManagement.workingColorSpace, colorSpace);
    if (colorSpace !== "srgb") {
      // CSS Color Module Level 4 (https://www.w3.org/TR/css-color-4/).
      return `color(${colorSpace} ${c.r.toFixed(3)} ${c.g.toFixed(3)} ${c.b.toFixed(3)})`;
    }
    return `rgb(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)})`;
  },
  offsetHSL(h, s, l) {
    const hsl = this.getHSL({});
    return this.setHSL(hsl.h + h, hsl.s + s, hsl.l + l);
  },
  addColors(a, b) {
    return this.setRGB(a.r + b.r, a.g + b.g, a.b + b.b);
  },
  addScalar(s) { return this.setRGB(this.r + s, this.g + s, this.b + s); },
  lerpHSL(c, t) {
    const a = this.getHSL({}), b = c.getHSL({});
    // grays have no hue, so use the hue of the other color (matches three's
    // Color.lerpHSL - without this, lerping to/from black or white spins
    // the hue through whatever h happens to default to).
    if (a.s === 0) a.h = b.h;
    if (b.s === 0) b.h = a.h;
    return this.setHSL(
      a.h + (b.h - a.h) * t,
      a.s + (b.s - a.s) * t,
      a.l + (b.l - a.l) * t,
    );
  },
  setFromVector3(v) { return this.setRGB(v.x, v.y, v.z); },
  applyMatrix3(m) {
    const e = m.elements;
    const [r, g, b] = this.toArray();
    return this.setRGB(
      e[0] * r + e[3] * g + e[6] * b,
      e[1] * r + e[4] * g + e[7] * b,
      e[2] * r + e[5] * g + e[8] * b,
    );
  },
  fromBufferAttribute(attribute, index) {
    return this.setRGB(attribute.getX(index), attribute.getY(index), attribute.getZ(index));
  },
  toJSON() { return this.getHex(); },
});
// Matches src/math.js's lin/gamma exactly (same three@0.188 ColorManagement.js
// constants, including gamma's rounded 0.41666 exponent) - see its comment.
const lin = (x) => (x < 0.04045 ? x * 0.0773993808 : (x * 0.9478672986 + 0.0521327014) ** 2.4);
const gammaFn = (x) => (x < 0.0031308 ? x * 12.92 : 1.055 * x ** 0.41666 - 0.055);
const linFn = lin;

// --- Box3 ---
Object.assign(Box3.prototype, {
  containsBox(box) {
    return (
      this.min.x <= box.min.x && box.max.x <= this.max.x &&
      this.min.y <= box.min.y && box.max.y <= this.max.y &&
      this.min.z <= box.min.z && box.max.z <= this.max.z
    );
  },
  getParameter(point, target) {
    return target.set(
      (point.x - this.min.x) / (this.max.x - this.min.x),
      (point.y - this.min.y) / (this.max.y - this.min.y),
      (point.z - this.min.z) / (this.max.z - this.min.z),
    );
  },
  intersectsPlane(plane) {
    let min, max;
    if (plane.normal.x > 0) { min = plane.normal.x * this.min.x; max = plane.normal.x * this.max.x; }
    else { min = plane.normal.x * this.max.x; max = plane.normal.x * this.min.x; }
    if (plane.normal.y > 0) { min += plane.normal.y * this.min.y; max += plane.normal.y * this.max.y; }
    else { min += plane.normal.y * this.max.y; max += plane.normal.y * this.min.y; }
    if (plane.normal.z > 0) { min += plane.normal.z * this.min.z; max += plane.normal.z * this.max.z; }
    else { min += plane.normal.z * this.max.z; max += plane.normal.z * this.min.z; }
    return min <= -plane.constant && max >= -plane.constant;
  },
  intersectsTriangle(triangle) {
    if (this.isEmpty()) return false;
    const center = this.getCenter(new Vector3());
    const extents = new Vector3().subVectors(this.max, center);
    const v0 = new Vector3().subVectors(triangle.a, center);
    const v1 = new Vector3().subVectors(triangle.b, center);
    const v2 = new Vector3().subVectors(triangle.c, center);
    const sat = (axes) => {
      for (let i = 0; i <= axes.length - 3; i += 3) {
        const ax = new Vector3(axes[i], axes[i + 1], axes[i + 2]);
        const r =
          extents.x * Math.abs(ax.x) + extents.y * Math.abs(ax.y) + extents.z * Math.abs(ax.z);
        const [p0, p1, p2] = [v0.dot(ax), v1.dot(ax), v2.dot(ax)];
        if (Math.max(-Math.max(p0, p1, p2), Math.min(p0, p1, p2)) > r) return false;
      }
      return true;
    };
    if (!sat([1, 0, 0, 0, 1, 0, 0, 0, 1])) return false;
    const f0 = new Vector3().subVectors(v1, v0);
    const f1 = new Vector3().subVectors(v2, v1);
    const f2 = new Vector3().subVectors(v0, v2);
    const edgeAxes = [
      0, -f0.z, f0.y, 0, -f1.z, f1.y, 0, -f2.z, f2.y,
      f0.z, 0, -f0.x, f1.z, 0, -f1.x, f2.z, 0, -f2.x,
      -f0.y, f0.x, 0, -f1.y, f1.x, 0, -f2.y, f2.x, 0,
    ];
    if (!sat(edgeAxes)) return false;
    const n = new Vector3().crossVectors(f0, f1);
    return sat([n.x, n.y, n.z]);
  },
  intersect(box) {
    this.min.max(box.min);
    this.max.min(box.max);
    if (this.isEmpty()) this.makeEmpty();
    return this;
  },
  equals(box) { return box.min.equals(this.min) && box.max.equals(this.max); },
});

// --- Sphere ---
Object.assign(Sphere.prototype, {
  intersectsBox(box) { return box.intersectsSphere(this); },
  intersectsPlane(plane) {
    return Math.abs(plane.distanceToPoint(this.center)) <= this.radius;
  },
  getBoundingBox(target) {
    if (this.isEmpty()) return target.makeEmpty();
    target.set(this.center, this.center);
    return target.expandByScalar(this.radius);
  },
  translate(offset) { this.center.add(offset); return this; },
  equals(s) { return s.center.equals(this.center) && s.radius === this.radius; },
});

// --- Plane ---
Object.assign(Plane.prototype, {
  setComponents(x, y, z, w) {
    this.normal.set(x, y, z);
    this.constant = w;
    return this;
  },
  setFromCoplanarPoints(a, b, c) {
    const normal = new Vector3().subVectors(c, b).cross(new Vector3().subVectors(a, b)).normalize();
    return this.setFromNormalAndCoplanarPoint(normal, a);
  },
  normalize() {
    const n = 1 / (this.normal.length() || 1);
    this.normal.multiplyScalar(n);
    this.constant *= n;
    return this;
  },
  negate() {
    this.constant *= -1;
    this.normal.negate();
    return this;
  },
  distanceToSphere(sphere) { return this.distanceToPoint(sphere.center) - sphere.radius; },
  intersectLine(line, target, clampToLine = true) {
    const direction = new Vector3().subVectors(line.end, line.start);
    const denominator = this.normal.dot(direction);
    if (denominator === 0) {
      if (this.distanceToPoint(line.start) === 0) return target.copy(line.start);
      return null;
    }
    const t = -(line.start.dot(this.normal) + this.constant) / denominator;
    if (clampToLine && (t < 0 || t > 1)) return null;
    return target.copy(direction).multiplyScalar(t).add(line.start);
  },
  intersectsLine(line) {
    const startSign = this.distanceToPoint(line.start);
    const endSign = this.distanceToPoint(line.end);
    return (startSign < 0 && endSign > 0) || (endSign < 0 && startSign > 0);
  },
  intersectsBox(box) {
    let min, max;
    if (this.normal.x > 0) { min = this.normal.x * box.min.x; max = this.normal.x * box.max.x; }
    else { min = this.normal.x * box.max.x; max = this.normal.x * box.min.x; }
    if (this.normal.y > 0) { min += this.normal.y * box.min.y; max += this.normal.y * box.max.y; }
    else { min += this.normal.y * box.max.y; max += this.normal.y * box.min.y; }
    if (this.normal.z > 0) { min += this.normal.z * box.min.z; max += this.normal.z * box.max.z; }
    else { min += this.normal.z * box.max.z; max += this.normal.z * box.min.z; }
    return min <= -this.constant && max >= -this.constant;
  },
  intersectsSphere(sphere) { return this.distanceToSphere(sphere) <= 0; },
  coplanarPoint(target) { return target.copy(this.normal).multiplyScalar(-this.constant); },
  applyMatrix4(matrix, optionalNormalMatrix) {
    const normalMatrix = optionalNormalMatrix || new Matrix3().getNormalMatrix(matrix);
    const referencePoint = this.coplanarPoint(new Vector3()).applyMatrix4(matrix);
    const normal = this.normal.clone().applyMatrix3(normalMatrix).normalize();
    this.constant = -referencePoint.dot(normal);
    this.normal.copy(normal);
    return this;
  },
  translate(offset) {
    this.constant -= offset.dot(this.normal);
    return this;
  },
  equals(plane) { return plane.normal.equals(this.normal) && plane.constant === this.constant; },
  clone() { return new Plane().copy(this); },
});

// --- Ray ---
Object.assign(Ray.prototype, {
  lookAt(v) { return this.direction.copy(v).sub(this.origin).normalize(), this; },
  recast(t) { return this.origin.copy(this.at(t, new Vector3())), this; },
  closestPointToPoint(point, target) {
    target.subVectors(point, this.origin);
    const directionDistance = target.dot(this.direction);
    if (directionDistance < 0) return target.copy(this.origin);
    return target.copy(this.origin).addScaledVector(this.direction, directionDistance);
  },
  distanceSqToPoint(point) {
    const directionDistance = new Vector3().subVectors(point, this.origin).dot(this.direction);
    if (directionDistance < 0) return this.origin.distanceToSquared(point);
    const closest = this.origin.clone().addScaledVector(this.direction, directionDistance);
    return closest.distanceToSquared(point);
  },
  distanceToPoint(point) { return Math.sqrt(this.distanceSqToPoint(point)); },
  distanceSqToSegment(v0, v1) {
    const segCenter = v0.clone().add(v1).multiplyScalar(0.5);
    const segDir = v1.clone().sub(v0).normalize();
    const diff = this.origin.clone().sub(segCenter);
    const segExtent = v0.distanceTo(v1) * 0.5;
    const a01 = -this.direction.dot(segDir);
    const b0 = diff.dot(this.direction);
    const b1 = -diff.dot(segDir);
    const c = diff.lengthSq();
    const det = Math.abs(1 - a01 * a01);
    let s0, s1;
    if (det > 0) {
      s0 = a01 * b1 - b0;
      s1 = a01 * b0 - b1;
      const extDet = segExtent * det;
      if (s0 >= 0 && s1 >= -extDet && s1 <= extDet) {
        const invDet = 1 / det;
        s0 *= invDet;
        s1 *= invDet;
      } else {
        s1 = Math.max(-segExtent, Math.min(segExtent, s1 >= 0 ? segExtent : -segExtent));
        s0 = Math.max(0, -(a01 * s1 + b0));
      }
    } else {
      s1 = -b1 > segExtent ? segExtent : -b1 < -segExtent ? -segExtent : -b1;
      s0 = Math.max(0, -(a01 * s1 + b0));
    }
    return -s0 * s0 + s1 * (s1 + 2 * b1) + c;
  },
  intersectsSphere(sphere) { return this.distanceSqToPoint(sphere.center) <= sphere.radius * sphere.radius; },
  distanceToPlane(plane) {
    const denominator = plane.normal.dot(this.direction);
    if (denominator === 0) return plane.distanceToPoint(this.origin) === 0 ? 0 : null;
    const t = -(this.origin.dot(plane.normal) + plane.constant) / denominator;
    return t >= 0 ? t : null;
  },
  intersectsPlane(plane) {
    const distToPoint = plane.distanceToPoint(this.origin);
    if (distToPoint === 0) return true;
    const denominator = plane.normal.dot(this.direction);
    return denominator * distToPoint < 0;
  },
  intersectsBox(box) { return this.intersectBox(box, new Vector3()) !== null; },
  equals(ray) { return ray.origin.equals(this.origin) && ray.direction.equals(this.direction); },
});

// --- Triangle ---
Triangle.getBarycoord = (point, a, b, c, target) => {
  const v0 = new Vector3().subVectors(c, a);
  const v1 = new Vector3().subVectors(b, a);
  const v2 = new Vector3().subVectors(point, a);
  const dot00 = v0.dot(v0), dot01 = v0.dot(v1), dot02 = v0.dot(v2);
  const dot11 = v1.dot(v1), dot12 = v1.dot(v2);
  const denom = dot00 * dot11 - dot01 * dot01;
  if (denom === 0) { target.set(0, 0, 0); return null; }
  const invDenom = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * invDenom;
  const v = (dot00 * dot12 - dot01 * dot02) * invDenom;
  return target.set(1 - u - v, v, u);
};
const baryTarget = new Vector3();
Triangle.containsPoint = (point, a, b, c) => {
  if (Triangle.getBarycoord(point, a, b, c, baryTarget) === null) return false;
  return baryTarget.x >= 0 && baryTarget.y >= 0 && baryTarget.x + baryTarget.y <= 1;
};
Triangle.getInterpolation = (point, p1, p2, p3, v1, v2, v3, target) => {
  if (Triangle.getBarycoord(point, p1, p2, p3, baryTarget) === null) {
    target.x = 0; target.y = 0;
    if ("z" in target) target.z = 0;
    if ("w" in target) target.w = 0;
    return null;
  }
  target.setScalar(0);
  target.addScaledVector(v1, baryTarget.x);
  target.addScaledVector(v2, baryTarget.y);
  target.addScaledVector(v3, baryTarget.z);
  return target;
};
Triangle.isFrontFacing = (a, b, c, direction) => {
  const v0 = new Vector3().subVectors(c, b);
  const v1 = new Vector3().subVectors(a, b);
  return v0.cross(v1).dot(direction) < 0;
};
Object.assign(Triangle.prototype, {
  clone() { return new Triangle().copy(this); },
  copy(t) { return this.set(t.a, t.b, t.c); },
  getArea() {
    const v0 = new Vector3().subVectors(this.c, this.b);
    const v1 = new Vector3().subVectors(this.a, this.b);
    return v0.cross(v1).length() * 0.5;
  },
  getMidpoint(target) {
    return target.addVectors(this.a, this.b).add(this.c).multiplyScalar(1 / 3);
  },
  getPlane(target) { return target.setFromCoplanarPoints(this.a, this.b, this.c); },
  getBarycoord(point, target) { return Triangle.getBarycoord(point, this.a, this.b, this.c, target); },
  getInterpolation(point, v1, v2, v3, target) {
    return Triangle.getInterpolation(point, this.a, this.b, this.c, v1, v2, v3, target);
  },
  containsPoint(point) { return Triangle.containsPoint(point, this.a, this.b, this.c); },
  isFrontFacing(direction) { return Triangle.isFrontFacing(this.a, this.b, this.c, direction); },
  intersectsBox(box) { return box.intersectsTriangle(this); },
  equals(t) { return t.a.equals(this.a) && t.b.equals(this.b) && t.c.equals(this.c); },
});

// --- Frustum ---
Object.assign(Frustum.prototype, {
  set(p0, p1, p2, p3, p4, p5) {
    const planes = this.planes;
    [p0, p1, p2, p3, p4, p5].forEach((p, i) => planes[i].copy(p));
    return this;
  },
  containsPoint(point) {
    return this.planes.every((p) => p.distanceToPoint(point) >= 0);
  },
  intersectsSprite(sprite) {
    const sphere = new Sphere(new Vector3(), 0.7071067811865476);
    sphere.applyMatrix4(sprite.matrixWorld);
    return this.intersectsSphere(sphere);
  },
  clone() { return new Frustum().copy(this); },
});

// --- Spherical ---
Object.assign(Spherical.prototype, {
  copy(s) { return this.set(s.radius, s.phi, s.theta); },
  clone() { return new Spherical().copy(this); },
});

// --- Box2: three's 2D counterpart to Box3, used by UV bounds and sprite
// atlases. Not ported by reference from Box3 (different vector type) but
// the same algorithms. ---
export class Box2 {
  isBox2 = true;
  constructor(min = new Vector2(Infinity, Infinity), max = new Vector2(-Infinity, -Infinity)) {
    this.min = min;
    this.max = max;
  }
  set(min, max) { this.min.copy(min); this.max.copy(max); return this; }
  setFromPoints(points) {
    this.makeEmpty();
    for (const p of points) this.expandByPoint(p);
    return this;
  }
  setFromCenterAndSize(center, size) {
    const half = size.clone().multiplyScalar(0.5);
    return this.set(center.clone().sub(half), center.clone().add(half));
  }
  clone() { return new Box2().copy(this); }
  copy(box) { return this.set(box.min, box.max); }
  makeEmpty() { this.min.set(Infinity, Infinity); this.max.set(-Infinity, -Infinity); return this; }
  isEmpty() { return this.max.x < this.min.x || this.max.y < this.min.y; }
  getCenter(target) {
    return this.isEmpty() ? target.set(0, 0) : target.addVectors(this.min, this.max).multiplyScalar(0.5);
  }
  getSize(target) {
    return this.isEmpty() ? target.set(0, 0) : target.subVectors(this.max, this.min);
  }
  expandByPoint(point) { this.min.min(point); this.max.max(point); return this; }
  expandByVector(vector) { this.min.sub(vector); this.max.add(vector); return this; }
  expandByScalar(scalar) {
    this.min.addScalar(-scalar);
    this.max.addScalar(scalar);
    return this;
  }
  containsPoint(point) {
    return point.x >= this.min.x && point.x <= this.max.x && point.y >= this.min.y && point.y <= this.max.y;
  }
  containsBox(box) {
    return this.min.x <= box.min.x && box.max.x <= this.max.x && this.min.y <= box.min.y && box.max.y <= this.max.y;
  }
  getParameter(point, target) {
    return target.set(
      (point.x - this.min.x) / (this.max.x - this.min.x),
      (point.y - this.min.y) / (this.max.y - this.min.y),
    );
  }
  intersectsBox(box) {
    return box.max.x >= this.min.x && box.min.x <= this.max.x && box.max.y >= this.min.y && box.min.y <= this.max.y;
  }
  clampPoint(point, target) { return target.copy(point).clamp(this.min, this.max); }
  distanceToPoint(point) { return this.clampPoint(point, new Vector2()).distanceTo(point); }
  intersect(box) { this.min.max(box.min); this.max.min(box.max); return this; }
  union(box) { this.min.min(box.min); this.max.max(box.max); return this; }
  translate(offset) { this.min.add(offset); this.max.add(offset); return this; }
  equals(box) { return box.min.equals(this.min) && box.max.equals(this.max); }
}

// --- Line3: a start/end segment, used by Plane.intersectLine above and
// by edge-based geometry utilities. ---
export class Line3 {
  constructor(start = new Vector3(), end = new Vector3()) {
    this.start = start;
    this.end = end;
  }
  set(start, end) { this.start.copy(start); this.end.copy(end); return this; }
  clone() { return new Line3().copy(this); }
  copy(line) { return this.set(line.start, line.end); }
  getCenter(target) { return target.addVectors(this.start, this.end).multiplyScalar(0.5); }
  delta(target) { return target.subVectors(this.end, this.start); }
  distanceSq() { return this.start.distanceToSquared(this.end); }
  distance() { return this.start.distanceTo(this.end); }
  at(t, target) { return this.delta(target).multiplyScalar(t).add(this.start); }
  closestPointToPointParameter(point, clampToLine = true) {
    const startP = new Vector3().subVectors(point, this.start);
    const startEnd = new Vector3().subVectors(this.end, this.start);
    const startEnd2 = startEnd.dot(startEnd);
    const startEndStartP = startEnd.dot(startP);
    let t = startEnd2 ? startEndStartP / startEnd2 : 0;
    if (clampToLine) t = Math.min(1, Math.max(0, t));
    return t;
  }
  closestPointToPoint(point, clampToLine, target) {
    const t = this.closestPointToPointParameter(point, clampToLine);
    return this.delta(target).multiplyScalar(t).add(this.start);
  }
  applyMatrix4(matrix) {
    this.start.applyMatrix4(matrix);
    this.end.applyMatrix4(matrix);
    return this;
  }
  equals(line) { return line.start.equals(this.start) && line.end.equals(this.end); }
}

// --- Cylindrical: used by camera rigs that orbit around an up axis. ---
export class Cylindrical {
  constructor(radius = 1, theta = 0, y = 0) {
    this.set(radius, theta, y);
  }
  set(radius, theta, y) {
    this.radius = radius; this.theta = theta; this.y = y;
    return this;
  }
  copy(c) { return this.set(c.radius, c.theta, c.y); }
  clone() { return new Cylindrical().copy(this); }
  setFromVector3(v) { return this.setFromCartesianCoords(v.x, v.y, v.z); }
  setFromCartesianCoords(x, y, z) {
    return this.set(Math.sqrt(x * x + z * z), Math.atan2(x, z), y);
  }
}

// --- Matrix2: three's full source is this short -- just identity/fromArray/set. ---
export class Matrix2 {
  isMatrix2 = true;
  constructor(n11, n12, n21, n22) {
    this.elements = [1, 0, 0, 1];
    if (n11 !== undefined) this.set(n11, n12, n21, n22);
  }
  identity() { return this.set(1, 0, 0, 1); }
  fromArray(array, offset = 0) {
    for (let i = 0; i < 4; i++) this.elements[i] = array[i + offset];
    return this;
  }
  set(n11, n12, n21, n22) {
    const te = this.elements;
    te[0] = n11; te[2] = n12;
    te[1] = n21; te[3] = n22;
    return this;
  }
}

// --- SphericalHarmonics3: third-order SH used to encode light-probe
// irradiance/radiance, as nine Vector3 coefficients. ---
export class SphericalHarmonics3 {
  isSphericalHarmonics3 = true;
  constructor() {
    this.coefficients = Array.from({ length: 9 }, () => new Vector3());
  }
  set(coefficients) {
    for (let i = 0; i < 9; i++) this.coefficients[i].copy(coefficients[i]);
    return this;
  }
  zero() {
    for (let i = 0; i < 9; i++) this.coefficients[i].set(0, 0, 0);
    return this;
  }
  getAt(normal, target) {
    const { x, y, z } = normal, coeff = this.coefficients;
    target.copy(coeff[0]).multiplyScalar(0.282095);
    target.addScaledVector(coeff[1], 0.488603 * y);
    target.addScaledVector(coeff[2], 0.488603 * z);
    target.addScaledVector(coeff[3], 0.488603 * x);
    target.addScaledVector(coeff[4], 1.092548 * (x * y));
    target.addScaledVector(coeff[5], 1.092548 * (y * z));
    target.addScaledVector(coeff[6], 0.315392 * (3 * z * z - 1));
    target.addScaledVector(coeff[7], 1.092548 * (x * z));
    target.addScaledVector(coeff[8], 0.546274 * (x * x - y * y));
    return target;
  }
  getIrradianceAt(normal, target) {
    const { x, y, z } = normal, coeff = this.coefficients;
    target.copy(coeff[0]).multiplyScalar(0.886227);
    target.addScaledVector(coeff[1], 2 * 0.511664 * y);
    target.addScaledVector(coeff[2], 2 * 0.511664 * z);
    target.addScaledVector(coeff[3], 2 * 0.511664 * x);
    target.addScaledVector(coeff[4], 2 * 0.429043 * x * y);
    target.addScaledVector(coeff[5], 2 * 0.429043 * y * z);
    target.addScaledVector(coeff[6], 0.743125 * z * z - 0.247708);
    target.addScaledVector(coeff[7], 2 * 0.429043 * x * z);
    target.addScaledVector(coeff[8], 0.429043 * (x * x - y * y));
    return target;
  }
  add(sh) {
    for (let i = 0; i < 9; i++) this.coefficients[i].add(sh.coefficients[i]);
    return this;
  }
  addScaledSH(sh, s) {
    for (let i = 0; i < 9; i++) this.coefficients[i].addScaledVector(sh.coefficients[i], s);
    return this;
  }
  scale(s) {
    for (let i = 0; i < 9; i++) this.coefficients[i].multiplyScalar(s);
    return this;
  }
  lerp(sh, alpha) {
    for (let i = 0; i < 9; i++) this.coefficients[i].lerp(sh.coefficients[i], alpha);
    return this;
  }
  equals(sh) {
    return this.coefficients.every((c, i) => c.equals(sh.coefficients[i]));
  }
  copy(sh) { return this.set(sh.coefficients); }
  clone() { return new this.constructor().copy(this); }
  fromArray(array, offset = 0) {
    for (let i = 0; i < 9; i++) this.coefficients[i].fromArray(array, offset + i * 3);
    return this;
  }
  toArray(array = [], offset = 0) {
    for (let i = 0; i < 9; i++) this.coefficients[i].toArray(array, offset + i * 3);
    return array;
  }
  static getBasisAt(normal, shBasis) {
    const { x, y, z } = normal;
    shBasis[0] = 0.282095;
    shBasis[1] = 0.488603 * y;
    shBasis[2] = 0.488603 * z;
    shBasis[3] = 0.488603 * x;
    shBasis[4] = 1.092548 * x * y;
    shBasis[5] = 1.092548 * y * z;
    shBasis[6] = 0.315392 * (3 * z * z - 1);
    shBasis[7] = 1.092548 * x * z;
    shBasis[8] = 0.546274 * (x * x - y * y);
  }
}

// --- FrustumArray: visibility against the union of several cameras'
// frustums (multi-view rendering). Built entirely on the Frustum above. ---
export class FrustumArray {
  constructor() {
    this.coordinateSystem = WebGLCoordinateSystem;
    this._frustums = [];
    this._count = 0;
  }
  setFromArrayCamera(cameraArray) {
    const cameras = cameraArray.cameras, frustums = this._frustums;
    const projScreenMatrix = new Matrix4();
    for (let i = 0; i < cameras.length; i++) {
      const camera = cameras[i];
      projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      if (frustums[i] === undefined) frustums[i] = new Frustum();
      frustums[i].setFromProjectionMatrix(projScreenMatrix, camera.coordinateSystem, camera.reversedDepth);
    }
    this._count = cameras.length;
    return this;
  }
  getFrustum(index) { return this._frustums[index]; }
  intersectsObject(object) {
    for (let i = 0; i < this._count; i++) if (this._frustums[i].intersectsObject(object)) return true;
    return false;
  }
  intersectsSprite(sprite) {
    for (let i = 0; i < this._count; i++) if (this._frustums[i].intersectsSprite(sprite)) return true;
    return false;
  }
  intersectsSphere(sphere) {
    for (let i = 0; i < this._count; i++) if (this._frustums[i].intersectsSphere(sphere)) return true;
    return false;
  }
  intersectsBox(box) {
    for (let i = 0; i < this._count; i++) if (this._frustums[i].intersectsBox(box)) return true;
    return false;
  }
  containsPoint(point) {
    for (let i = 0; i < this._count; i++) if (this._frustums[i].containsPoint(point)) return true;
    return false;
  }
  copy(source) {
    this.coordinateSystem = source.coordinateSystem;
    const frustums = this._frustums, sourceFrustums = source._frustums;
    for (let i = 0; i < source._count; i++) {
      if (frustums[i] === undefined) frustums[i] = new Frustum();
      frustums[i].copy(sourceFrustums[i]);
    }
    this._count = source._count;
    return this;
  }
  clone() { return new FrustumArray().copy(this); }
}

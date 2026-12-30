// Curves and paths: the pure-math building blocks procedural geometry (Tube,
// Extrude, Lathe, Shape, Text outlines) samples points from. A scene can
// subclass Curve with its own getPoint and still use every method here.
import { Color, MathUtils, Vector2, Vector3 } from "./math.js";
import { engine } from "./engine.js";

export class Curve {
  type = "Curve";
  arcLengthDivisions = 200;
  toJSON() {
    const data = {metadata:{version:4.7,type:"Curve",generator:"3cpp"}};
    for (const key of curveFields) {
      const v = this[key];
      if (v === undefined) continue;
      if (key === "curves" || key === "holes") data[key] = v.map(c=>c.toJSON());
      else if (key === "points") data.points = v.map(p=>p.toArray());
      else data[key] = v?.toArray ? v.toArray() : v;
    }
    return data;
  }
  fromJSON(data) {
    for (const key of curveFields) {
      if (key === "type" || !Object.hasOwn(this,key) || data[key] === undefined) continue;
      const v = data[key];
      if (key === "curves" || key === "holes") this[key] = v.map(Curve.fromJSON);
      else if (key === "points") this.points = v.map(p => p.length === 3 ?
        new Vector3().fromArray(p) : new Vector2().fromArray(p));
      else if (this[key]?.fromArray) this[key].fromArray(v);
      else this[key] = v;
    }
    this.cacheArcLengths = this.cacheLengths = null;
    return this;
  }
  static fromJSON(data) {
    const Class = curveTypes.get(data.type);
    if (!Class) throw Error("Unknown curve " + data.type);
    return new Class().fromJSON(data);
  }
  // Subclasses override this; everything else is built from it.
  getPoint() {
    throw new Error("Curve: .getPoint() not implemented.");
  }
  getPointAt(u, out) {
    return this.getPoint(this.getUtoTmapping(u), out);
  }
  getPoints(divisions = 5) {
    const points = [];
    for (let d = 0; d <= divisions; d++)
      points.push(this.getPoint(d / divisions));
    return points;
  }
  getSpacedPoints(divisions = 5) {
    const points = [];
    for (let d = 0; d <= divisions; d++)
      points.push(this.getPointAt(d / divisions));
    return points;
  }
  getLength() {
    const lengths = this.getLengths();
    return lengths[lengths.length - 1];
  }
  // One pass over the curve, cached until a change invalidates it.
  getLengths(divisions = this.arcLengthDivisions) {
    if (
      this.cacheArcLengths &&
      this.cacheArcLengths.length === divisions + 1 &&
      !this.needsUpdate
    )
      return this.cacheArcLengths;
    this.needsUpdate = false;
    const cache = [0];
    let last = this.getPoint(0),
      sum = 0;
    for (let p = 1; p <= divisions; p++) {
      const current = this.getPoint(p / divisions);
      sum += current.distanceTo(last);
      cache.push(sum);
      last = current;
    }
    return (this.cacheArcLengths = cache);
  }
  updateArcLengths() {
    this.needsUpdate = true;
    this.getLengths();
  }
  getUtoTmapping(u, distance) {
    const lengths = this.getLengths(),
      last = lengths.length - 1;
    const target = distance ?? u * lengths[last];
    let low = 0,
      high = last;
    while (low <= high) {
      const i = (low + high) >> 1,
        diff = lengths[i] - target;
      if (diff < 0) low = i + 1;
      else if (diff > 0) high = i - 1;
      else return i / last;
    }
    const i = high < 0 ? 0 : high;
    if (lengths[i] === target) return i / last;
    const before = lengths[i],
      after = lengths[i + 1],
      fraction = (target - before) / (after - before);
    return (i + fraction) / last;
  }
  getTangent(t, out) {
    const delta = 1e-4,
      t1 = Math.max(0, t - delta),
      t2 = Math.min(1, t + delta),
      a = this.getPoint(t1),
      b = this.getPoint(t2);
    return (out ?? (a.isVector2 ? new Vector2() : new Vector3()))
      .copy(b)
      .sub(a)
      .normalize();
  }
  getTangentAt(u, out) {
    return this.getTangent(this.getUtoTmapping(u), out);
  }
  // A parallel-transported frame along the curve, free of Frenet flips where
  // curvature crosses zero.
  computeFrenetFrames(segments, closed = false) {
    const normal = new Vector3();
    const tangents = [],
      normals = [],
      binormals = [];
    for (let i = 0; i <= segments; i++)
      tangents.push(this.getTangentAt(i / segments, new Vector3()));
    normals[0] = new Vector3();
    binormals[0] = new Vector3();
    let min = Number.MAX_VALUE;
    const tx = Math.abs(tangents[0].x),
      ty = Math.abs(tangents[0].y),
      tz = Math.abs(tangents[0].z);
    if (tx <= min) {
      min = tx;
      normal.set(1, 0, 0);
    }
    if (ty <= min) {
      min = ty;
      normal.set(0, 1, 0);
    }
    if (tz <= min) normal.set(0, 0, 1);
    const vec = new Vector3().crossVectors(tangents[0], normal).normalize();
    normals[0].crossVectors(tangents[0], vec);
    binormals[0].crossVectors(tangents[0], normals[0]);
    for (let i = 1; i <= segments; i++) {
      normals[i] = normals[i - 1].clone();
      binormals[i] = binormals[i - 1].clone();
      vec.crossVectors(tangents[i - 1], tangents[i]);
      if (vec.length() > Number.EPSILON) {
        vec.normalize();
        const theta = Math.acos(
          Math.min(Math.max(tangents[i - 1].dot(tangents[i]), -1), 1),
        );
        normals[i].applyAxisAngle(vec, theta);
      }
      binormals[i].crossVectors(tangents[i], normals[i]);
    }
    if (closed) {
      let theta = Math.acos(
        Math.min(Math.max(normals[0].dot(normals[segments]), -1), 1),
      );
      theta /= segments;
      if (
        tangents[0].dot(
          new Vector3().crossVectors(normals[0], normals[segments]),
        ) > 0
      )
        theta = -theta;
      for (let i = 1; i <= segments; i++) {
        normals[i].applyAxisAngle(tangents[i], theta * i);
        binormals[i].crossVectors(tangents[i], normals[i]);
      }
    }
    return { tangents, normals, binormals };
  }
  clone() {
    return new this.constructor().copy(this);
  }
  copy(source) {
    this.arcLengthDivisions = source.arcLengthDivisions;
    return this;
  }
}

export class LineCurve extends Curve {
  isLineCurve = true;
  type = "LineCurve";
  constructor(v1 = new Vector2(), v2 = new Vector2()) {
    super();
    this.v1 = v1;
    this.v2 = v2;
  }
  getPoint(t, out = new Vector2()) {
    return t === 1
      ? out.copy(this.v2)
      : out.copy(this.v2).sub(this.v1).multiplyScalar(t).add(this.v1);
  }
  getPointAt(u, out) {
    return this.getPoint(u, out);
  }
  getTangent(t, out = new Vector2()) {
    return out.subVectors(this.v2, this.v1).normalize();
  }
  copy(source) {
    super.copy(source);
    this.v1.copy(source.v1);
    this.v2.copy(source.v2);
    return this;
  }
}
export class LineCurve3 extends Curve {
  isLineCurve3 = true;
  type = "LineCurve3";
  constructor(v1 = new Vector3(), v2 = new Vector3()) {
    super();
    this.v1 = v1;
    this.v2 = v2;
  }
  getPoint(t, out = new Vector3()) {
    return t === 1
      ? out.copy(this.v2)
      : out.copy(this.v2).sub(this.v1).multiplyScalar(t).add(this.v1);
  }
  getPointAt(u, out) {
    return this.getPoint(u, out);
  }
  copy(source) {
    super.copy(source);
    this.v1.copy(source.v1);
    this.v2.copy(source.v2);
    return this;
  }
}

function quadraticBezier(t, p0, p1, p2) {
  const k = 1 - t;
  return k * k * p0 + 2 * k * t * p1 + t * t * p2;
}
function cubicBezier(t, p0, p1, p2, p3) {
  const k = 1 - t;
  return (
    k * k * k * p0 + 3 * k * k * t * p1 + 3 * k * t * t * p2 + t * t * t * p3
  );
}
export class QuadraticBezierCurve extends Curve {
  isQuadraticBezierCurve = true;
  type = "QuadraticBezierCurve";
  constructor(v0 = new Vector2(), v1 = new Vector2(), v2 = new Vector2()) {
    super();
    Object.assign(this, { v0, v1, v2 });
  }
  getPoint(t, out = new Vector2()) {
    return out.set(
      quadraticBezier(t, this.v0.x, this.v1.x, this.v2.x),
      quadraticBezier(t, this.v0.y, this.v1.y, this.v2.y),
    );
  }
  copy(source) {
    super.copy(source);
    this.v0.copy(source.v0);
    this.v1.copy(source.v1);
    this.v2.copy(source.v2);
    return this;
  }
}
export class QuadraticBezierCurve3 extends Curve {
  isQuadraticBezierCurve3 = true;
  type = "QuadraticBezierCurve3";
  constructor(v0 = new Vector3(), v1 = new Vector3(), v2 = new Vector3()) {
    super();
    Object.assign(this, { v0, v1, v2 });
  }
  getPoint(t, out = new Vector3()) {
    return out.set(
      quadraticBezier(t, this.v0.x, this.v1.x, this.v2.x),
      quadraticBezier(t, this.v0.y, this.v1.y, this.v2.y),
      quadraticBezier(t, this.v0.z, this.v1.z, this.v2.z),
    );
  }
  copy(source) {
    super.copy(source);
    this.v0.copy(source.v0);
    this.v1.copy(source.v1);
    this.v2.copy(source.v2);
    return this;
  }
}
export class CubicBezierCurve extends Curve {
  isCubicBezierCurve = true;
  type = "CubicBezierCurve";
  constructor(
    v0 = new Vector2(),
    v1 = new Vector2(),
    v2 = new Vector2(),
    v3 = new Vector2(),
  ) {
    super();
    Object.assign(this, { v0, v1, v2, v3 });
  }
  getPoint(t, out = new Vector2()) {
    return out.set(
      cubicBezier(t, this.v0.x, this.v1.x, this.v2.x, this.v3.x),
      cubicBezier(t, this.v0.y, this.v1.y, this.v2.y, this.v3.y),
    );
  }
  copy(source) {
    super.copy(source);
    for (const k of ["v0", "v1", "v2", "v3"]) this[k].copy(source[k]);
    return this;
  }
}
export class CubicBezierCurve3 extends Curve {
  isCubicBezierCurve3 = true;
  type = "CubicBezierCurve3";
  constructor(
    v0 = new Vector3(),
    v1 = new Vector3(),
    v2 = new Vector3(),
    v3 = new Vector3(),
  ) {
    super();
    Object.assign(this, { v0, v1, v2, v3 });
  }
  getPoint(t, out = new Vector3()) {
    return out.set(
      cubicBezier(t, this.v0.x, this.v1.x, this.v2.x, this.v3.x),
      cubicBezier(t, this.v0.y, this.v1.y, this.v2.y, this.v3.y),
      cubicBezier(t, this.v0.z, this.v1.z, this.v2.z, this.v3.z),
    );
  }
  copy(source) {
    super.copy(source);
    for (const k of ["v0", "v1", "v2", "v3"]) this[k].copy(source[k]);
    return this;
  }
}

export class SplineCurve extends Curve {
  isSplineCurve = true;
  type = "SplineCurve";
  constructor(points = []) {
    super();
    this.points = points;
  }
  getPoint(t, out = new Vector2()) {
    const p = this.points,
      n = p.length - 1,
      u = t * n,
      i = Math.min(Math.floor(u), n - 1),
      w = u - i;
    const p0 = p[i === 0 ? 0 : i - 1],
      p1 = p[i],
      p2 = p[i > n - 2 ? n : i + 1],
      p3 = p[i > n - 3 ? n : i + 2];
    return out.set(
      catmullRom(w, p0.x, p1.x, p2.x, p3.x),
      catmullRom(w, p0.y, p1.y, p2.y, p3.y),
    );
  }
  copy(source) {
    super.copy(source);
    this.points = source.points.map((p) => p.clone());
    return this;
  }
}
function catmullRom(t, p0, p1, p2, p3) {
  const v0 = (p2 - p0) * 0.5,
    v1 = (p3 - p1) * 0.5,
    t2 = t * t,
    t3 = t * t2;
  return (
    (2 * p1 - 2 * p2 + v0 + v1) * t3 +
    (-3 * p1 + 3 * p2 - 2 * v0 - v1) * t2 +
    v0 * t +
    p1
  );
}

export class EllipseCurve extends Curve {
  isEllipseCurve = true;
  type = "EllipseCurve";
  constructor(
    aX = 0,
    aY = 0,
    xRadius = 1,
    yRadius = 1,
    aStartAngle = 0,
    aEndAngle = 2 * Math.PI,
    aClockwise = false,
    aRotation = 0,
  ) {
    super();
    Object.assign(this, {
      aX,
      aY,
      xRadius,
      yRadius,
      aStartAngle,
      aEndAngle,
      aClockwise,
      aRotation,
    });
  }
  getPoint(t, out = new Vector2()) {
    const tau = 2 * Math.PI;
    let deltaAngle = this.aEndAngle - this.aStartAngle;
    const eps = Number.EPSILON;
    const samePoints = Math.abs(deltaAngle) < eps;
    while (deltaAngle < 0) deltaAngle += tau;
    while (deltaAngle > tau) deltaAngle -= tau;
    if (deltaAngle < eps) deltaAngle = samePoints ? 0 : tau;
    if (this.aClockwise && !samePoints)
      deltaAngle = deltaAngle === tau ? -tau : deltaAngle - tau;
    const angle = this.aStartAngle + t * deltaAngle;
    let x = this.aX + this.xRadius * Math.cos(angle),
      y = this.aY + this.yRadius * Math.sin(angle);
    if (this.aRotation !== 0) {
      const cos = Math.cos(this.aRotation),
        sin = Math.sin(this.aRotation),
        tx = x - this.aX,
        ty = y - this.aY;
      x = tx * cos - ty * sin + this.aX;
      y = tx * sin + ty * cos + this.aY;
    }
    return out.set(x, y);
  }
  copy(source) {
    super.copy(source);
    Object.assign(this, {
      aX: source.aX,
      aY: source.aY,
      xRadius: source.xRadius,
      yRadius: source.yRadius,
      aStartAngle: source.aStartAngle,
      aEndAngle: source.aEndAngle,
      aClockwise: source.aClockwise,
      aRotation: source.aRotation,
    });
    return this;
  }
}
export class ArcCurve extends EllipseCurve {
  isArcCurve = true;
  type = "ArcCurve";
  constructor(aX, aY, aRadius, aStartAngle, aEndAngle, aClockwise) {
    super(aX, aY, aRadius, aRadius, aStartAngle, aEndAngle, aClockwise);
  }
}

export class CatmullRomCurve3 extends Curve {
  isCatmullRomCurve3 = true;
  type = "CatmullRomCurve3";
  constructor(
    points = [],
    closed = false,
    curveType = "centripetal",
    tension = 0.5,
  ) {
    super();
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
  copy(source) {
    super.copy(source);
    this.points = source.points.map((p) => p.clone());
    this.closed = source.closed;
    this.curveType = source.curveType;
    this.tension = source.tension;
    return this;
  }
}

// A sequence of curves walked as one, as Path/Shape build themselves from.
export class CurvePath extends Curve {
  type = "CurvePath";
  curves = [];
  autoClose = false;
  add(curve) {
    this.curves.push(curve);
  }
  closePath() {
    const start = this.curves[0].getPoint(0),
      end = this.curves[this.curves.length - 1].getPoint(1);
    if (!start.equals(end))
      this.curves.push(
        new (start.isVector2 ? LineCurve : LineCurve3)(end, start),
      );
  }
  // Maps a point on the whole path to the curve and local t that hold it,
  // weighting each curve by its own length so corners don't bunch samples.
  getCurveLengths() {
    if (this.cacheLengths && this.cacheLengths.length === this.curves.length)
      return this.cacheLengths;
    const lengths = [];
    let sum = 0;
    for (const curve of this.curves) {
      sum += curve.getLength();
      lengths.push(sum);
    }
    return (this.cacheLengths = lengths);
  }
  getPoint(t, out) {
    const d = t * this.getLength();
    const curveLengths = this.getCurveLengths();
    let i = 0;
    while (i < curveLengths.length) {
      if (curveLengths[i] >= d) {
        const diff = curveLengths[i] - d,
          curve = this.curves[i],
          segmentLength = curve.getLength(),
          u = segmentLength === 0 ? 0 : 1 - diff / segmentLength;
        return curve.getPointAt(u, out);
      }
      i++;
    }
    return null;
  }
  getLength() {
    const lens = this.getCurveLengths();
    return lens[lens.length - 1] ?? 0;
  }
  getPoints(divisions = 12) {
    const points = [];
    for (const curve of this.curves) {
      const n = curve.isEllipseCurve
        ? divisions * 2
        : curve.isLineCurve || curve.isLineCurve3
          ? 1
          : curve.isSplineCurve
            ? divisions * curve.points.length
            : divisions;
      const pts = curve.getPoints(n);
      for (const p of pts)
        if (!points.length || !points[points.length - 1].equals(p))
          points.push(p);
    }
    if (
      this.autoClose &&
      points.length > 1 &&
      !points[0].equals(points[points.length - 1])
    )
      points.push(points[0]);
    return points;
  }
  copy(source) {
    super.copy(source);
    this.curves = source.curves.map((c) => c.clone());
    this.autoClose = source.autoClose;
    return this;
  }
}

export class Path extends CurvePath {
  type = "Path";
  currentPoint = new Vector2();
  constructor(points) {
    super();
    if (points) this.setFromPoints(points);
  }
  setFromPoints(points) {
    this.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++)
      this.lineTo(points[i].x, points[i].y);
    return this;
  }
  moveTo(x, y) {
    this.currentPoint.set(x, y);
    return this;
  }
  lineTo(x, y) {
    this.curves.push(
      new LineCurve(this.currentPoint.clone(), new Vector2(x, y)),
    );
    this.currentPoint.set(x, y);
    return this;
  }
  quadraticCurveTo(aCPx, aCPy, aX, aY) {
    const curve = new QuadraticBezierCurve(
      this.currentPoint.clone(),
      new Vector2(aCPx, aCPy),
      new Vector2(aX, aY),
    );
    this.curves.push(curve);
    this.currentPoint.set(aX, aY);
    return this;
  }
  bezierCurveTo(aCP1x, aCP1y, aCP2x, aCP2y, aX, aY) {
    const curve = new CubicBezierCurve(
      this.currentPoint.clone(),
      new Vector2(aCP1x, aCP1y),
      new Vector2(aCP2x, aCP2y),
      new Vector2(aX, aY),
    );
    this.curves.push(curve);
    this.currentPoint.set(aX, aY);
    return this;
  }
  splineThru(points) {
    const pts = [this.currentPoint.clone(), ...points];
    this.curves.push(new SplineCurve(pts));
    this.currentPoint.copy(points[points.length - 1]);
    return this;
  }
  arc(aX, aY, aRadius, aStartAngle, aEndAngle, aClockwise) {
    const x0 = this.currentPoint.x,
      y0 = this.currentPoint.y;
    return this.absarc(
      aX + x0,
      aY + y0,
      aRadius,
      aStartAngle,
      aEndAngle,
      aClockwise,
    );
  }
  absarc(aX, aY, aRadius, aStartAngle, aEndAngle, aClockwise) {
    return this.absellipse(
      aX,
      aY,
      aRadius,
      aRadius,
      aStartAngle,
      aEndAngle,
      aClockwise,
    );
  }
  ellipse(
    aX,
    aY,
    xRadius,
    yRadius,
    aStartAngle,
    aEndAngle,
    aClockwise,
    aRotation,
  ) {
    const x0 = this.currentPoint.x,
      y0 = this.currentPoint.y;
    return this.absellipse(
      aX + x0,
      aY + y0,
      xRadius,
      yRadius,
      aStartAngle,
      aEndAngle,
      aClockwise,
      aRotation,
    );
  }
  absellipse(
    aX,
    aY,
    xRadius,
    yRadius,
    aStartAngle,
    aEndAngle,
    aClockwise,
    aRotation,
  ) {
    const curve = new EllipseCurve(
      aX,
      aY,
      xRadius,
      yRadius,
      aStartAngle,
      aEndAngle,
      aClockwise,
      aRotation,
    );
    if (this.curves.length > 0) {
      const first = curve.getPoint(0);
      if (!first.equals(this.currentPoint)) this.lineTo(first.x, first.y);
    }
    this.curves.push(curve);
    const end = curve.getPoint(1);
    this.currentPoint.copy(end);
    return this;
  }
  copy(source) {
    super.copy(source);
    this.currentPoint.copy(source.currentPoint);
    return this;
  }
}

export class ShapeUtils {
  // The signed area doubled; its sign gives winding direction.
  static area(contour) {
    const n = contour.length;
    let a = 0;
    for (let p = n - 1, q = 0; q < n; p = q++)
      a += contour[p].x * contour[q].y - contour[q].x * contour[p].y;
    return a * 0.5;
  }
  static isClockWise(pts) {
    return ShapeUtils.area(pts) < 0;
  }
  // Splits a contour-with-holes into triangles, exactly as three's own
  // ShapeUtils.triangulateShape does -- unlike ShapeGeometry's own call into
  // the same C++ earcut (Kind::Flat), this never reverses a contour's
  // winding (only ShapeGeometry's addShape does that, before calling this),
  // and -- matching three's removeDupEndPts, which pops the point in place
  // -- trims a contour's own repeated closing point from the caller's array
  // too, not only from what gets triangulated.
  static triangulateShape(contour, holes) {
    const numbers = [1 + holes.length];
    for (const c of [contour, ...holes]) {
      if (c.length > 2 && c[c.length - 1].equals(c[0])) c.pop();
      numbers.push(c.length);
      for (const p of c) numbers.push(p.x, p.y);
    }
    const sizes = new Uint32Array(3);
    engine.makeShape(15, Float64Array.from(numbers), numbers.length, sizes);
    const [n, count, parts] = sizes,
      index = new Uint32Array(count);
    engine.takeShape(
      new Float32Array(3 * n),
      new Float32Array(3 * n),
      new Float32Array(2 * n),
      index,
      new Uint32Array(2 * parts),
    );
    const faces = [];
    for (let i = 0; i < index.length; i += 3)
      faces.push([index[i], index[i + 1], index[i + 2]]);
    return faces;
  }
}

// A plain id string, good enough to tell two Shapes apart. Not crypto.
export class Shape extends Path {
  type = "Shape";
  uuid = MathUtils.generateUUID();
  holes = [];
  getPointsHoles(divisions) {
    return this.holes.map((h) => h.getPoints(divisions));
  }
  extractPoints(divisions) {
    return {
      shape: this.getPoints(divisions),
      holes: this.getPointsHoles(divisions),
    };
  }
  copy(source) {
    super.copy(source);
    this.holes = source.holes.map((h) => h.clone());
    return this;
  }
}

// Builds subpaths like an SVG path, then groups them into Shapes by winding
// and containment: the job FontLoader-produced glyph outlines need.
export class ShapePath {
  type = "ShapePath";
  subPaths = [];
  currentPath = null;
  color = new Color(1, 1, 1);
  userData = {};
  moveTo(x, y) {
    this.currentPath = new Path();
    this.subPaths.push(this.currentPath);
    this.currentPath.moveTo(x, y);
    return this;
  }
  lineTo(x, y) {
    this.currentPath.lineTo(x, y);
    return this;
  }
  quadraticCurveTo(aCPx, aCPy, aX, aY) {
    this.currentPath.quadraticCurveTo(aCPx, aCPy, aX, aY);
    return this;
  }
  bezierCurveTo(aCP1x, aCP1y, aCP2x, aCP2y, aX, aY) {
    this.currentPath.bezierCurveTo(aCP1x, aCP1y, aCP2x, aCP2y, aX, aY);
    return this;
  }
  splineThru(points) {
    this.currentPath.splineThru(points);
    return this;
  }
  // Groups subpaths into shapes-with-holes by nonzero/evenodd fill rule
  // (SVGLoader can request evenodd via userData.style.fillRule; FontLoader
  // never does, so nonzero -- three's default -- is what every glyph with a
  // hole, such as "e", "o" or "R", relies on). Port of three's own
  // ShapePath.toShapes(), itself a port of paper.js' reorientPaths(): no
  // isCCW argument (the old, now-removed signature assumed just one nesting
  // level and broke on anything else), just winding numbers computed by
  // containment, largest subpath first so each entry's container is already
  // known by the time it's examined.
  toShapes() {
    const pointInPolygon = (p, polygon) => {
      let inside = false;
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[i],
          b = polygon[j];
        if (
          a.y > p.y !== b.y > p.y &&
          p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
        )
          inside = !inside;
      }
      return inside;
    };
    // Port of paper.js' Path#getInteriorPoint(): the bounding box's center
    // if that's inside the polygon, else the midpoint of the first two
    // intercepts of a horizontal ray through it. Bounding boxes here are
    // plain {minX,minY,maxX,maxY} objects, not Box2 -- curves.js otherwise
    // has no reason to import math-extra.js, and that module's own import
    // of core.js (for Euler) crosses back into a cycle with geometry.js
    // (Object3D extends Events) that this file's load order doesn't survive.
    const getInteriorPoint = (polygon, box) => {
      const point = new Vector2((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2);
      if (pointInPolygon(point, polygon)) return point;
      const y = point.y,
        intercepts = [];
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i],
          b = polygon[(i + 1) % polygon.length];
        if (a.y > y !== b.y > y)
          intercepts.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
      if (intercepts.length > 1) {
        intercepts.sort((a, b) => a - b);
        point.x = (intercepts[0] + intercepts[1]) / 2;
      }
      return point;
    };
    let fillRule = (this.userData.style && this.userData.style.fillRule) || "nonzero";
    if (fillRule !== "nonzero" && fillRule !== "evenodd") fillRule = "nonzero";
    const isInside = fillRule === "nonzero" ? (w) => w !== 0 : (w) => (w & 1) !== 0;
    const entries = [];
    for (const subPath of this.subPaths) {
      const points = subPath.getPoints();
      if (points.length < 3) continue;
      const area = ShapeUtils.area(points);
      if (area === 0) continue;
      const boundingBox = {
        minX: Infinity,
        minY: Infinity,
        maxX: -Infinity,
        maxY: -Infinity,
      };
      for (const p of points) {
        boundingBox.minX = Math.min(boundingBox.minX, p.x);
        boundingBox.minY = Math.min(boundingBox.minY, p.y);
        boundingBox.maxX = Math.max(boundingBox.maxX, p.x);
        boundingBox.maxY = Math.max(boundingBox.maxY, p.y);
      }
      entries.push({
        subPath,
        points,
        boundingBox,
        interiorPoint: getInteriorPoint(points, boundingBox),
        absArea: Math.abs(area),
        winding: area < 0 ? -1 : 1,
        container: null,
        exclude: false,
        role: null,
      });
    }
    // Any subpath that could contain entries[i] sorts to a smaller index, so
    // it's already been processed by the time entries[i] looks for its
    // container.
    entries.sort((a, b) => b.absArea - a.absArea);
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      let containerWinding = 0;
      for (let j = i - 1; j >= 0; j--) {
        const candidate = entries[j],
          b = candidate.boundingBox,
          e = entry.boundingBox;
        if (!(b.minX <= e.minX && e.maxX <= b.maxX && b.minY <= e.minY && e.maxY <= b.maxY))
          continue;
        if (!pointInPolygon(entry.interiorPoint, candidate.points)) continue;
        entry.container = candidate.exclude ? candidate.container : candidate;
        containerWinding = candidate.winding;
        entry.winding += containerWinding;
        break;
      }
      if (isInside(entry.winding) === isInside(containerWinding))
        entry.exclude = true;
    }
    // Outermost-first order means each entry's container's role is already
    // settled: a solid nested inside a hole starts a new top-level shape
    // rather than being a hole-in-a-hole.
    for (const entry of entries) {
      if (entry.exclude) continue;
      entry.role =
        entry.container === null || entry.container.role === "hole"
          ? "outer"
          : "hole";
    }
    const shapes = [],
      shapeByEntry = new Map();
    for (const entry of entries) {
      if (entry.exclude || entry.role !== "outer") continue;
      const shape = new Shape();
      shape.curves = entry.subPath.curves;
      shapes.push(shape);
      shapeByEntry.set(entry, shape);
    }
    for (const entry of entries) {
      if (entry.exclude || entry.role !== "hole") continue;
      const shape = shapeByEntry.get(entry.container);
      if (!shape) continue;
      const hole = new Path();
      hole.curves = entry.subPath.curves;
      shape.holes.push(hole);
    }
    return shapes;
  }
}

const curveFields = [
  "type","arcLengthDivisions","v0","v1","v2","v3","points","closed","curveType",
  "tension","aX","aY","xRadius","yRadius","aStartAngle","aEndAngle","aClockwise",
  "aRotation","curves","autoClose","currentPoint","holes","uuid",
];
const curveTypes = new Map([
  Curve, LineCurve, LineCurve3, QuadraticBezierCurve, QuadraticBezierCurve3,
  CubicBezierCurve, CubicBezierCurve3, SplineCurve, EllipseCurve, ArcCurve,
  CatmullRomCurve3, CurvePath, Path, Shape,
].map(Class=>[new Class().type, Class]));

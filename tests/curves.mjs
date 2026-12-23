// Known-answer tests for curves, paths, shapes and the geometry/attribute
// classes built on them (packages H/C of the porting audit).
import "./engine.mjs";
import "../src/math-extra.js"; // Color.prototype.getStyle/getHSL/etc.
import assert from "node:assert/strict";
import {
  LineCurve,
  LineCurve3,
  QuadraticBezierCurve,
  CubicBezierCurve,
  CatmullRomCurve3,
  SplineCurve,
  EllipseCurve,
  ArcCurve,
  CurvePath,
  Path,
  Shape,
  ShapePath,
  ShapeUtils,
  Vector2,
  Vector3,
  ExtrudeGeometry,
  ShapeGeometry,
  TubeGeometry,
  BoxGeometry,
  WireframeGeometry,
  Int16BufferAttribute,
  Uint8BufferAttribute,
  GLBufferAttribute,
  Float16BufferAttribute,
} from "../src/core.js";

// LineCurve basics
const lc = new LineCurve(new Vector2(0, 0), new Vector2(10, 0));
assert.deepEqual(lc.getPoint(0.5).toArray(), [5, 0]);
assert.equal(lc.getLength(), 10);
assert.equal(lc.getUtoTmapping(0.5), 0.5);

// QuadraticBezierCurve matches closed-form at t=0.5
const qb = new QuadraticBezierCurve(
  new Vector2(0, 0),
  new Vector2(1, 2),
  new Vector2(2, 0),
);
const p = qb.getPoint(0.5);
assert(
  Math.abs(p.x - 1) < 1e-9 && Math.abs(p.y - 1) < 1e-9,
  "quad bezier midpoint",
);

// EllipseCurve full circle point count + endpoints
const ec = new EllipseCurve(0, 0, 1, 1, 0, 2 * Math.PI, false);
const pts = ec.getPoints(4);
assert.equal(pts.length, 5);
assert(pts[0].distanceTo(new Vector2(1, 0)) < 1e-9);

// ArcCurve is EllipseCurve with equal radii
const ac = new ArcCurve(0, 0, 5, 0, Math.PI / 2, false);
assert(ac.getPoint(0).distanceTo(new Vector2(5, 0)) < 1e-9);
assert(ac.getPoint(1).distanceTo(new Vector2(0, 5)) < 1e-6);

// CatmullRomCurve3 interpolates through control points
const cr = new CatmullRomCurve3([
  new Vector3(0, 0, 0),
  new Vector3(1, 1, 0),
  new Vector3(2, 0, 0),
  new Vector3(3, 1, 0),
]);
assert(cr.getPoint(0).distanceTo(new Vector3(0, 0, 0)) < 1e-9);
assert(cr.getPoint(1).distanceTo(new Vector3(3, 1, 0)) < 1e-9);

// SplineCurve interpolates through its points too
const sp = new SplineCurve([
  new Vector2(0, 0),
  new Vector2(1, 1),
  new Vector2(2, 0),
]);
assert(sp.getPoint(0).distanceTo(new Vector2(0, 0)) < 1e-9);
assert(sp.getPoint(1).distanceTo(new Vector2(2, 0)) < 1e-9);

// CurvePath / Path: a square path has length 4 for a unit square
const path = new Path();
path.moveTo(0, 0);
path.lineTo(1, 0);
path.lineTo(1, 1);
path.lineTo(0, 1);
path.closePath();
assert(Math.abs(path.getLength() - 4) < 1e-9, "square path length");

// absellipse / arc on Path
const p2 = new Path();
p2.absarc(0, 0, 2, 0, Math.PI, false);
assert(p2.getPoints(8).length > 0);

// Shape with a hole triangulates via the real C++ earcut and ShapeGeometry agrees
const outer = new Shape();
outer.moveTo(-2, -2);
outer.lineTo(2, -2);
outer.lineTo(2, 2);
outer.lineTo(-2, 2);
outer.closePath();
const hole = new Path();
hole.moveTo(-1, -1);
hole.lineTo(1, -1);
hole.lineTo(1, 1);
hole.lineTo(-1, 1);
hole.closePath();
outer.holes.push(hole);
const sg = new ShapeGeometry(outer, 1);
assert(sg.attributes.position.count > 0, "shape geometry vertices");
assert(sg.index.count > 0, "shape geometry has faces");
const { shape: outPts, holes: holePts } = outer.extractPoints(1);
const faces = ShapeUtils.triangulateShape(outPts, holePts);
assert(faces.length > 0, "triangulateShape produced faces");
assert.equal(
  faces.length * 3,
  sg.index.count,
  "triangulateShape matches ShapeGeometry face count",
);

// ExtrudeGeometry still works with the new Shape (reads getPoints now, not raw .points)
const eg = new ExtrudeGeometry(outer, { depth: 1, curveSegments: 1 });
assert(eg.attributes.position.count > 0, "extrude geometry vertices");

// ShapePath groups subpaths into Shapes with holes by winding/containment
const sp2 = new ShapePath();
sp2.moveTo(-2, -2);
sp2.lineTo(2, -2);
sp2.lineTo(2, 2);
sp2.lineTo(-2, 2);
sp2.lineTo(-2, -2);
sp2.moveTo(-1, -1);
sp2.lineTo(-1, 1);
sp2.lineTo(1, 1);
sp2.lineTo(1, -1);
sp2.lineTo(-1, -1);
const shapes = sp2.toShapes(false);
assert.equal(shapes.length, 1, "ShapePath grouped outer+hole into one Shape");
assert.equal(shapes[0].holes.length, 1, "hole attached");

// ShapePath.color is a real Color (three's SVGLoader calls
// path.color.setStyle(fill, colorSpace) and tmpColor.getStyle(colorSpace)
// directly on it - a plain {r,g,b} stub throws "setStyle is not a function").
sp2.color.setStyle("#4caf50", "srgb");
assert(
  typeof sp2.color.getStyle === "function" &&
    sp2.color.getStyle("srgb") === "rgb(76,175,80)",
  "ShapePath.color is a Color instance, not a plain {r,g,b} object",
);

// TubeGeometry still works with any object exposing getPoint/getTangent (a plain line)
const tube = new TubeGeometry(
  new LineCurve3(new Vector3(0, 0, 0), new Vector3(0, 0, 10)),
  4,
  0.5,
  6,
  false,
);
assert(tube.attributes.position.count > 0, "tube geometry vertices");

const box = new BoxGeometry(1, 1, 1);
box.computeVertexNormals();
// uv already present from the engine build
box.computeTangents();
assert(box.attributes.tangent, "tangent attribute created");
assert.equal(box.attributes.tangent.itemSize, 4);
assert.equal(box.attributes.tangent.count, box.attributes.position.count);

const paramJson = box.toJSON();
assert.equal(
  paramJson.width,
  1,
  "parametric geometry serializes its constructor args",
);

const plain = box.toNonIndexed();
const json = plain.toJSON();
assert.equal(
  json.data.attributes.position.array.length,
  plain.attributes.position.array.length,
);

const wf = new WireframeGeometry(box);
assert(wf.attributes.position.count > 0, "wireframe has segments");
// every triangle has 3 edges, box has 12 tris * 3 but shared edges across
// 6 independent faces (box isn't indexed-shared across faces) should still
// produce a positive, finite count without throwing
assert(Number.isFinite(wf.attributes.position.count));

const i16 = new Int16BufferAttribute([1, 2, 3, 4], 2);
assert(i16.array instanceof Int16Array);
const u8 = new Uint8BufferAttribute([1, 2], 1);
assert(u8.array instanceof Uint8Array);
const f16 = new Float16BufferAttribute([0, 1], 1);
assert.equal(f16.isFloat16BufferAttribute, true);
const glb = new GLBufferAttribute({}, 5126, 3, 4, 10);
assert.equal(glb.isGLBufferAttribute, true);
glb.needsUpdate = true;
assert.equal(glb.version, 1);

console.log("curves/shapes/geometry: all known-answer checks passed");

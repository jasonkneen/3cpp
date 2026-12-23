import "./engine.mjs";
import { Sphere } from "../src/spatial.js";
import assert from "node:assert/strict";
import {
  Matrix4,
  Vector3,
  Euler,
  Frustum,
  Quaternion,
  CylinderGeometry,
  PerspectiveCamera,
} from "../src/core.js";
import { native } from "../src/native.js";
const plate = new CylinderGeometry(2, 2, 0.05, 96);
assert.equal(plate.parameters.height, 0.05);
assert.equal(plate.parameters.radialSegments, 96);
const m = new Matrix4()
  .set(0, -1, 0, 7, 1, 0, 0, 8, 0, 0, 1, 9, 0, 0, 0, 1)
  .scale(new Vector3(-4, 3, 2));
assert.equal(m.getMaxScaleOnAxis(), 4);
assert.deepEqual(new Vector3().setFromMatrixScale(m).toArray(), [4, 3, 2]);
assert.deepEqual(new Vector3(1, 1, 1).applyMatrix4(m).toArray(), [4, 4, 11]);
for (const order of ["XYZ", "YZX", "ZXY", "ZYX", "XZY", "YXZ"]) {
  for (const angle of [0.7, Math.PI / 2, -Math.PI / 2]) {
    const values = [-0.4, 0.25, 1.3];
    values["XYZ".indexOf(order[1])] = angle;
    const e = new Euler(...values, order);
    const q = new Quaternion().setFromEuler(e);
    const rotated = new Euler().setFromQuaternion(q, order);
    assert(q.angleTo(new Quaternion().setFromEuler(rotated)) < 1e-6, order);
  }
}
const offset = new Matrix4().makeScale(2, 3, 4);
offset.setPosition(1, 2, 3).setPosition(new Vector3(5, 6, 7));
assert.deepEqual(
  new Vector3(1, 1, 1).applyMatrix4(offset).toArray(),
  [7, 9, 11],
);

assert.equal(new Quaternion().clone().isQuaternion, true);
const clip = new Frustum().setFromProjectionMatrix(new Matrix4());
for (const axis of ["x", "y", "z"]) {
  const min = new Vector3(-2, -2, -2);
  const max = new Vector3(2, 2, 2);
  assert(clip.intersectsBox({ min, max }));
  min[axis] = 1;
  assert(clip.intersectsBox({ min, max }));
  min[axis] = 1.01;
  assert(!clip.intersectsBox({ min, max }));
  min[axis] = -2;
  max[axis] = -1.01;
  assert(!clip.intersectsBox({ min, max }));
}

// A far plane this distant rounds to no plane at all, and must hide nothing.
// Drawing culls in C++, so both are asked. The second sphere is behind the
// camera and the third far off to one side.
{
  const camera = new PerspectiveCamera(50, 1.5, 1e-6, 1e27),
    spheres = [
      [0, 0, -5, 1],
      [0, 0, 5, 1],
      [90, 0, -5, 1],
    ],
    items = new Float64Array(24 * 3),
    order = new Float64Array(2 * 3);
  camera.updateProjectionMatrix();
  spheres.forEach((s, i) => {
    items.set(new Matrix4().elements, 24 * i);
    items.set(s, 24 * i + 16);
  });
  const eye = new Float64Array(32);
  eye.set(camera.projectionMatrix.elements);
  eye.set(new Matrix4().elements, 16);
  native.scene.arrange(0, items, 3, eye, order);
  assert.deepEqual([order[1], order[3], order[5]], [1, 0, 0]);
  const wide = new Frustum().setFromProjectionMatrix(camera.projectionMatrix);
  assert.deepEqual(
    spheres.map(([x, y, z, r]) =>
      wide.intersectsSphere(new Sphere(new Vector3(x, y, z), r)),
    ),
    [true, false, false],
  );
}

const copied = new Frustum().copy(clip);
copied.planes[0].normal.setScalar(0);
assert.equal(clip.planes[0].normal.length(), 1);
const sphere = new Sphere(new Vector3(5, 0, 0), 2);
const outside = new Vector3(5, 4, 0);
assert.equal(sphere.distanceToPoint(outside), 2);
assert.deepEqual(sphere.clampPoint(outside, outside).toArray(), [5, 2, 0]);
assert.equal(sphere.distanceToPoint(sphere.center), -2);

// Known-answer cases for src/math-extra.js (audit package J): compared
// fuzz-style against the real three@0.188.0 package in scratch, these are
// the compact checks that travel with the repo.
import { Vector2, Matrix3, Color, Plane } from "../src/math.js";
import { Box2, Line3, Cylindrical } from "../src/math-extra.js";
import { Box3, Ray, Triangle, Spherical, Vector4 } from "../src/spatial.js";

assert.deepEqual(new Vector2(3, 4).setX(1).toArray(), [1, 4]);
assert.equal(new Vector2(1, 0).cross(new Vector2(0, 1)), 1);
assert.equal(new Vector2(-3, 4).manhattanLength(), 7);
assert.deepEqual(
  new Vector2(1, 0)
    .rotateAround(new Vector2(0, 0), Math.PI / 2)
    .toArray()
    .map((n) => Math.round(n)),
  [0, 1],
);
const sized = new Vector2(0, 0);
sized.width = 5;
assert.equal(sized.x, 5);

assert.deepEqual(
  new Vector3(1, 0, 0).reflect(new Vector3(1, 0, 0)).toArray(),
  [-1, 0, 0],
);
assert.deepEqual(
  new Vector3()
    .setFromSphericalCoords(1, Math.PI / 2, 0)
    .toArray()
    .map((n) => Math.round(n * 1e6) / 1e6),
  [0, 0, 1],
);
assert.equal(new Vector3(-1, -2, -3).manhattanLength(), 6);

assert.equal(new Vector4(3, 4, 0, 0).length(), 5);
assert.deepEqual(new Vector4(1, 2, 3, 4).negate().toArray(), [-1, -2, -3, -4]);

const m3 = new Matrix3().makeScale(2, 3);
assert.equal(m3.determinant(), 6);

assert.deepEqual(
  new Color().setStyle("rgb(255, 0, 0)").getHexString(),
  "ff0000",
);
assert.equal(new Color("#00ff00").getHSL({}).h, 1 / 3);
assert.equal(Color.NAMES.red, 0xff0000);

const box2 = new Box2(new Vector2(0, 0), new Vector2(10, 10));
assert.equal(box2.containsPoint(new Vector2(5, 5)), true);
assert.equal(box2.containsPoint(new Vector2(-1, 5)), false);
assert.deepEqual(box2.getCenter(new Vector2()).toArray(), [5, 5]);

const box3 = new Box3(new Vector3(0, 0, 0), new Vector3(1, 1, 1));
assert.equal(
  box3.containsBox(
    new Box3(new Vector3(0.2, 0.2, 0.2), new Vector3(0.8, 0.8, 0.8)),
  ),
  true,
);
assert.equal(
  box3.containsBox(new Box3(new Vector3(-1, 0, 0), new Vector3(1, 1, 1))),
  false,
);

const line = new Line3(new Vector3(0, 0, 0), new Vector3(10, 0, 0));
assert.deepEqual(line.at(0.5, new Vector3()).toArray(), [5, 0, 0]);
assert.equal(line.closestPointToPointParameter(new Vector3(20, 0, 0)), 1);

const ray = new Ray(new Vector3(0, 0, 0), new Vector3(1, 0, 0));
assert.equal(ray.distanceToPoint(new Vector3(5, 3, 0)), 3);
assert.equal(ray.intersectsBox(box3), true);

const tri = new Triangle(
  new Vector3(0, 0, 0),
  new Vector3(1, 0, 0),
  new Vector3(0, 1, 0),
);
assert.equal(tri.getArea(), 0.5);
assert.equal(tri.containsPoint(new Vector3(0.1, 0.1, 0)), true);
assert.equal(tri.containsPoint(new Vector3(2, 2, 0)), false);

const cyl = new Cylindrical().setFromVector3(new Vector3(0, 5, 1));
assert.equal(Math.round(cyl.radius), 1);
assert.equal(cyl.y, 5);

assert.deepEqual(
  new Spherical(1, 2, 3).clone().copy(new Spherical(4, 5, 6)) instanceof
    Spherical,
  true,
);

const plane = new Plane(new Vector3(0, 1, 0), -2);
const twin = plane.clone();
assert.notEqual(twin.normal, plane.normal);
assert(twin.equals(plane));
assert(new Plane().copy(plane).equals(plane));
// Moved up by three, y = 2 becomes y = 5.
twin.applyMatrix4(new Matrix4().makeTranslation(0, 3, 0));
assert.equal(twin.constant, -5);
assert.equal(plane.constant, -2);
// The line stops at y = 1; only its extension reaches the plane.
const short = new Line3(new Vector3(0, 0, 0), new Vector3(0, 1, 0));
assert.equal(plane.intersectLine(short, new Vector3()), null);
assert.equal(plane.intersectLine(short, new Vector3(), false).y, 2);

console.log("math-extra known-answer checks passed");

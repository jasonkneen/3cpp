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
} from "../src/core.js";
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

const copied = new Frustum().copy(clip);
copied.planes[0].normal.setScalar(0);
assert.equal(clip.planes[0].normal.length(), 1);
const sphere = new Sphere(new Vector3(5, 0, 0), 2);
const outside = new Vector3(5, 4, 0);
assert.equal(sphere.distanceToPoint(outside), 2);
assert.deepEqual(sphere.clampPoint(outside, outside).toArray(), [5, 2, 0]);
assert.equal(sphere.distanceToPoint(sphere.center), -2);

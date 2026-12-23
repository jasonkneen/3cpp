// Known-answer / construction checks for the debug helpers (package C) and
// the camera feature completeness work (package K).
import "./engine.mjs";
import assert from "node:assert/strict";
import {
  AxesHelper,
  PolarGridHelper,
  BoxHelper,
  PlaneHelper,
  CameraHelper,
  DirectionalLightHelper,
  HemisphereLightHelper,
  PointLightHelper,
  SpotLightHelper,
} from "../src/helpers.js";
import { StereoCamera, ArrayCamera } from "../src/cameras.js";
import { CubeCamera } from "../src/resources.js";
import {
  Mesh,
  BoxGeometry,
  MeshBasicMaterial,
  DirectionalLight,
  HemisphereLight,
  PointLight,
  SpotLight,
  PerspectiveCamera,
  OrthographicCamera,
  Plane,
  Vector3,
} from "../src/core.js";

// AxesHelper: three colored segments from the origin
const axes = new AxesHelper(2);
assert.deepEqual(
  Array.from(axes.geometry.attributes.position.array.slice(3, 6)),
  [2, 0, 0],
);

// PolarGridHelper builds a plain LineSegments geometry
const polar = new PolarGridHelper(5, 8, 4, 16);
assert(polar.geometry.attributes.position.count > 0);

// BoxHelper tracks a mesh's world-space bounding box
const mesh = new Mesh(new BoxGeometry(2, 2, 2), new MeshBasicMaterial());
mesh.position.set(5, 0, 0);
mesh.updateMatrixWorld();
const boxHelper = new BoxHelper(mesh);
const p = boxHelper.geometry.attributes.position.array;
assert(
  Math.max(...p.filter((_, i) => i % 3 === 0)) > 5,
  "box helper spans the mesh's moved bounds",
);

// PlaneHelper offsets its geometry by -constant along the plane's normal,
// via scale + lookAt, so the local +Z point lands on the plane itself.
// (A normal exactly parallel to the default up vector is lookAt's own
// singularity, in three.js too, so this uses a non-degenerate normal.)
const normal = new Vector3(0, 1, 1).normalize();
const planeHelper = new PlaneHelper(new Plane(normal, -3), 4);
planeHelper.updateMatrixWorld(true);
assert.equal(planeHelper.scale.z, 3, "plane helper's z-scale is -constant");
const onPlane = new Vector3(0, 0, 1).applyMatrix4(planeHelper.matrixWorld);
assert(
  Math.abs(onPlane.dot(normal) + planeHelper.plane.constant) < 1e-6,
  "a local +Z point lands on the plane",
);

// CameraHelper builds a frustum wireframe and update() doesn't throw
const camHelper = new CameraHelper(new PerspectiveCamera(50, 1, 0.5, 10));
camHelper.update();
assert(camHelper.geometry.attributes.position.count > 0);

// Light helpers construct and update() without throwing
const dLight = new DirectionalLight(0xffffff, 1);
const dHelper = new DirectionalLightHelper(dLight, 1);
dHelper.update();
const hLight = new HemisphereLight(0xffffff, 0x000000, 1);
const hHelper = new HemisphereLightHelper(hLight, 1);
hHelper.update();
const pLight = new PointLight(0xffffff, 1, 10);
const pHelper = new PointLightHelper(pLight, 0.5);
pHelper.update();
const sLight = new SpotLight(0xffffff, 1, 10, Math.PI / 6);
sLight.target.position.set(0, -1, 0);
sLight.updateMatrixWorld();
sLight.target.updateMatrixWorld();
const sHelper = new SpotLightHelper(sLight);
sHelper.update();
assert.equal(sHelper.cone.scale.z, 10, "the cone is as long as the light");
assert(
  Math.abs(sHelper.cone.scale.x - 10 * Math.tan(Math.PI / 6)) < 1e-9,
  "and as wide as its angle",
);
assert.equal(
  sHelper.cone.geometry.attributes.position.count,
  2 * (5 + 32),
  "an axis, four sides and a circle of 32 lines",
);
// The cone starts at the light and points at its target, even when the helper
// hangs from something that has moved.
const moved = new Mesh(new BoxGeometry(1, 1, 1));
moved.position.set(3, 4, 5);
moved.rotation.set(0.3, 0.4, 0.5);
sLight.position.set(1, 5, 2);
sLight.target.position.set(1, 0, 2);
sLight.updateMatrixWorld();
moved.add(sHelper);
sHelper.update();
moved.updateMatrixWorld(true);
for (const [local, wanted] of [
  [new Vector3(0, 0, 0), new Vector3(1, 5, 2)],
  [new Vector3(0, 0, 1), new Vector3(1, -5, 2)],
])
  assert(
    local.applyMatrix4(sHelper.cone.matrixWorld).distanceTo(wanted) < 1e-6,
    "spotlight helper is placed by its light, not its parent",
  );
sLight.distance = 0;
sHelper.update();
assert.equal(sHelper.cone.scale.z, 1000, "a light without end");

// Camera feature completeness: focal length / film fields round-trip
const persp = new PerspectiveCamera(50, 1.5, 0.1, 100);
const focal = persp.getFocalLength();
persp.setFocalLength(focal);
assert(
  Math.abs(persp.fov - 50) < 1e-9,
  "focal length round-trips back to the same fov",
);
assert(persp.getFilmWidth() > 0 && persp.getFilmHeight() > 0);

// OrthographicCamera.setViewOffset tiles a larger virtual frame
const ortho = new OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
const whole = ortho.projectionMatrix.elements.slice();
ortho.setViewOffset(20, 20, 0, 0, 10, 10);
ortho.updateProjectionMatrix();
assert.notDeepEqual(
  ortho.projectionMatrix.elements.slice(),
  whole,
  "tiled view changes the projection",
);
ortho.clearViewOffset();
assert.deepEqual(
  ortho.projectionMatrix.elements.slice(),
  whole,
  "clearing the offset restores the original",
);

// CubeCamera (resources.js, light's file) builds six faces; just confirm
// it still resolves to the same class the rest of the engine uses.
const cube = new CubeCamera(0.1, 100);
assert.equal(cube.children.length, 6);
assert.equal(Math.abs(cube.children[0].fov), 90);

// StereoCamera.update separates the two eyes without throwing
const stereo = new StereoCamera();
stereo.update(persp);
assert(
  stereo.cameraL.matrixWorld.elements[12] !==
    stereo.cameraR.matrixWorld.elements[12],
);

// ArrayCamera just carries its sub-cameras
const array = new ArrayCamera([persp, ortho]);
assert.equal(array.isArrayCamera, true);
assert.equal(array.cameras.length, 2);

console.log("helpers/cameras: all known-answer checks passed");

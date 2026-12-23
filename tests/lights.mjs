// Copying lights, their shadows, material values and colour spaces. What Three
// 0.188 gives for the same calls.
import "./engine.mjs";
import assert from "node:assert/strict";
import * as core from "../src/core.js";
import * as animation from "../src/animation.js";
import { ColorManagement } from "../src/constants.js";
const T = { ...core, ...animation, ColorManagement };

const near = (a, b, label) =>
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-4, `${label}: ${a}`));

const spot = new T.SpotLight(0x112233, 2, 3, 0.4, 0.5, 6);
spot.position.set(1, 2, 3);
spot.target.position.set(4, 5, 6);
spot.shadow.bias = 0.1;
spot.shadow.mapSize.set(8, 9);
const twin = spot.clone();
assert.equal(twin.color.getHex(), 0x112233);
assert.deepEqual(
  [twin.intensity, twin.distance, twin.angle, twin.penumbra, twin.decay],
  [2, 3, 0.4, 0.5, 6],
);
assert.deepEqual(twin.position.toArray(), [1, 2, 3]);
assert.deepEqual(twin.target.position.toArray(), [4, 5, 6]);
assert.notEqual(twin.target, spot.target);
// Its shadow is its own, camera and all.
assert.ok(twin.shadow instanceof T.LightShadow);
assert.notEqual(twin.shadow, spot.shadow);
assert.notEqual(twin.shadow.camera, spot.shadow.camera);
assert.equal(twin.shadow.bias, 0.1);
assert.deepEqual(twin.shadow.mapSize.toArray(), [8, 9]);

const sky = new T.HemisphereLight(0xff0000, 0x0000ff, 3).clone();
assert.deepEqual(
  [sky.color.getHex(), sky.groundColor.getHex()],
  [0xff0000, 255],
);
const point = new T.PointLight(0xffffff, 2, 3, 4).clone();
assert.deepEqual([point.intensity, point.distance, point.decay], [2, 3, 4]);
near([point.power], [8 * Math.PI], "power");
assert.ok(point instanceof T.Light);

const material = new T.MeshBasicMaterial({ color: 0xff0000 }),
  { color } = material;
material.setValues({ color: 0x00ff00, opacity: 0.5 });
assert.equal(material.color, color);
assert.equal(color.getHex(), 0x00ff00);
assert.equal(material.opacity, 0.5);

const c = new T.Color().setRGB(0.5, 0.2, 0.8);
T.ColorManagement.colorSpaceToWorking(c, T.SRGBColorSpace);
near(c.toArray(), [0.21404, 0.0331, 0.60383], "to working");
T.ColorManagement.workingToColorSpace(c, T.SRGBColorSpace);
near(c.toArray(), [0.5, 0.2, 0.8], "from working");

// Every part of a value has to reach a group, not only the first.
const shared = new T.MeshBasicMaterial(),
  group = new T.AnimationObjectGroup();
for (let i = 0; i < 2; i++) group.add(new T.Mesh(new T.BoxGeometry(), shared));
const mixer = new T.AnimationMixer(group);
const track = new T.ColorKeyframeTrack(
  ".material.color",
  [0, 1],
  [1, 0, 0, 0, 1, 0.5],
);
mixer.clipAction(new T.AnimationClip("fade", 1, [track])).play();
mixer.update(0.5);
near(shared.color.toArray(), [0.5, 0.5, 0.25], "group");
assert.equal(
  T.PropertyBinding.sanitizeNodeName("Left arm:hand.01/[a]"),
  "Left_armhand01a",
);

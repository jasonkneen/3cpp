// SkinnedMesh's bounds, bind modes, pose() and normalizeSkinWeights() on a
// three-bone rig. Every number was read off three@0.188 running this scene.
import "./engine.mjs";
import assert from "node:assert/strict";
import * as T from "../src/core.js";
import { Bone, Skeleton, SkinnedMesh } from "../src/skeleton.js";

function near(got, want, label) {
  assert.equal(got.length, want.length, label);
  got.forEach((x, i) =>
    assert.ok(
      Math.abs(x - want[i]) < 2e-6,
      `${label}[${i}]: got ${x}, expected ${want[i]}`,
    ),
  );
}
const position = [],
  joints = [],
  weights = [],
  morph = [];
for (let i = 0; i < 9; i++) {
  const y = i * 0.5,
    a = i * 1.1,
    low = Math.min(2, Math.floor(y / 1.5)),
    part = (y / 1.5) % 1;
  position.push(Math.cos(a) * 0.4, y, Math.sin(a) * 0.3);
  morph.push(0.2 * i, 0, -0.1 * i);
  joints.push(low, Math.min(2, low + 1), 0, 0);
  weights.push(1 - part, part, 0, 0);
}
weights[4] = 1.4; // This vertex's weights add up to more than one.
const floats = (a, size) => new T.BufferAttribute(new Float32Array(a), size);
const geometry = new T.BufferGeometry();
geometry.setAttribute("position", floats(position, 3));
geometry.setAttribute(
  "skinIndex",
  new T.BufferAttribute(new Uint16Array(joints), 4),
);
geometry.setAttribute("skinWeight", floats(weights, 4));
geometry.morphAttributes.position = [floats(morph, 3)];
geometry.morphTargetsRelative = true;
const bones = [0.25, 1.5, 1.5].map((y) => {
  const bone = new Bone();
  bone.position.y = y;
  return bone;
});
bones[0].add(bones[1]);
bones[1].add(bones[2]);
const mesh = new SkinnedMesh(geometry, new T.MeshBasicMaterial());
mesh.position.set(1, 2, 3);
mesh.rotation.z = 0.3;
mesh.add(bones[0]);

// The box's corners, then the sphere's centre and radius.
function measure() {
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  const { boundingBox: b, boundingSphere: s } = mesh;
  return [
    ...b.min.toArray(),
    ...b.max.toArray(),
    ...s.center.toArray(),
    s.radius,
  ];
}
assert.equal(mesh.boundingBox, null);
assert.equal(mesh.boundingSphere, null);

// Nothing has updated the bones yet, so bind() has to before it reads them.
mesh.bind(new Skeleton(bones));
near(
  mesh.skeleton.boneInverses[2].elements,
  [
    0.955336, -0.29552, 0, 0, 0.29552, 0.955336, 0, 0, 0, 0, 1, 0, -1.546377,
    -4.865153, -3, 1,
  ],
  "inverse",
);
near(
  measure(),
  [
    -0.394992, 0, -0.285481, 1.448503, 4, 2.663428, 0.609096, 1.673992,
    0.950177, 2.62335,
  ],
  "at rest",
);

bones[1].rotation.x = 0.7;
bones[2].rotation.z = -0.9;
bones[2].scale.y = 1.5;
mesh.position.x = -4;
mesh.updateMatrixWorld(true);
const bent = [
  -2.054397, 0, -0.19725, 0.679569, 3.513459, 2.374046, -0.77597, 1.653104,
  1.204966, 2.416488,
];
near(measure(), bent, "bent");

mesh.morphTargetInfluences[0] = 0.6;
near(
  measure(),
  [
    -1.846397, 0, -0.334921, 1.276315, 3.247527, 2.274749, -0.588484, 1.705469,
    1.118902, 2.43327,
  ],
  "morphed",
);
mesh.morphTargetInfluences[0] = 0;

mesh.bindMode = "detached";
near(
  measure(),
  [
    -6.83108, 1.477601, -0.19725, -4.097113, 4.99106, 2.374046, -5.552652,
    3.130705, 1.204966, 2.416488,
  ],
  "detached",
);
assert.equal(mesh.clone().bindMode, "detached");
mesh.bindMode = "attached";
near(measure(), bent, "attached again");

const copy = mesh.clone();
near(copy.boundingBox.min.toArray(), bent.slice(0, 3), "a copy's box");
assert.notEqual(copy.boundingSphere, mesh.boundingSphere);

mesh.normalizeSkinWeights();
near(
  Array.from(geometry.attributes.skinWeight.array.slice(4, 8)),
  [0.807692, 0.192308, 0, 0],
  "weights",
);
near(
  measure(),
  [
    -0.597007, 0, -0.19725, 0.679569, 3.513459, 1.714768, 0.061519, 1.831851,
    0.481915, 2.174791,
  ],
  "normalized",
);

mesh.pose();
mesh.updateMatrixWorld(true);
near(
  measure(),
  [
    -0.492028, 2.118208, 2.71452, 1.382135, 5.725468, 3.296451, 0.455474,
    3.85005, 3.066548, 2.104001,
  ],
  "posed",
);
near(
  [
    ...bones[1].position.toArray(),
    ...bones[2].quaternion.toArray(),
    ...bones[2].scale.toArray(),
    ...bones[0].position.toArray(),
  ],
  [0, 1.5, 0, 0, 0, 0, 1, 1, 1, 1, 0.92612, 2.238834, 3],
  "bones after pose()",
);

geometry.attributes.skinIndex.setX(3, 7);
assert.throws(() => mesh.computeBoundingBox(), /outside its skeleton/);

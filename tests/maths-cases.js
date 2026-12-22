// Results the C++ maths must give on every backend: each case's name, what it
// got and what is right.
export function cases(T) {
  const out = {};
  const is = (name, got, want) => (out[name] = { got: got.map(Number), want });
  const v = (...args) => new T.Vector3(...args);
  const triangle = (more) =>
    new T.BufferGeometry().setAttribute(
      "position",
      new T.BufferAttribute(
        new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0, ...(more ?? [])]),
        3,
      ),
    );

  const packed = new T.BufferGeometry().setAttribute(
    "position",
    new T.InterleavedBufferAttribute(
      new T.InterleavedBuffer(
        new Float32Array([9, -1, 0, 0, 9, 3, 4, 0, 9, 1, 2, 6]),
        4,
      ),
      3,
      1,
    ),
  );
  packed.computeBoundingSphere();
  const { min, max } = packed.boundingBox,
    { center, radius } = packed.boundingSphere;
  is("box", [...min.toArray(), ...max.toArray()], [-1, 0, 0, 3, 4, 6]);
  is("sphere", [...center.toArray(), radius], [1, 2, 3, Math.sqrt(17)]);

  // The fourth vertex belongs to no triangle.
  const loose = triangle([5, 5, 5]);
  loose.computeVertexNormals();
  is(
    "normals",
    Array.from(loose.attributes.normal.array),
    [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0],
  );
  let refused = false;
  try {
    triangle().setIndex([0, 1, 7]).computeVertexNormals();
  } catch (e) {
    refused = e instanceof RangeError;
  }
  is("bad index", [refused], [1]);

  // Squashing a slope turns its normal towards the squashed axis.
  const slope = triangle();
  const half = Math.SQRT1_2;
  slope.setAttribute(
    "normal",
    new T.BufferAttribute(
      new Float32Array([half, half, 0, 0, 0, 1, 1, 0, 0]),
      3,
    ),
  );
  slope.applyMatrix4(new T.Matrix4().makeScale(1, 0.5, 1));
  slope.translate(1, 0, 0);
  is(
    "moved",
    Array.from(slope.attributes.position.array),
    [1, 0, 0, 3, 0, 0, 1, 1, 0],
  );
  is("turned", Array.from(slope.attributes.normal.array), [
    1 / Math.sqrt(5),
    2 / Math.sqrt(5),
    0,
    0,
    0,
    1,
    1,
    0,
    0,
  ]);

  const pick = (object, z = 5, far = Infinity) => {
    object.updateMatrixWorld(true);
    const from = v(0.5, 0.5, z),
      ray = new T.Raycaster(from, v(0, 0, -Math.sign(z)), 0, far);
    return ray
      .intersectObject(object)
      .flatMap((h) => [
        h.distance,
        ...h.point.toArray(),
        ...h.face.normal.toArray(),
        h.instanceId ?? -1,
      ]);
  };
  const hit = [5, 0.5, 0.5, 0, 0, 0, 1, -1],
    behind = [5, 0.5, 0.5, 0, 0, 0, 1, -1];
  for (const [side, front, back] of [
    [0, hit, []],
    [1, [], behind],
    [2, hit, behind],
  ]) {
    const mesh = new T.Mesh(triangle(), new T.MeshBasicMaterial({ side }));
    is("front of side " + side, pick(mesh), front);
    is("back of side " + side, pick(mesh, -5), back);
  }
  const indexed = triangle().setIndex([0, 1, 2, 0, 2, 1]);
  indexed.setDrawRange(3, 3);
  const mesh = new T.Mesh(indexed, new T.MeshBasicMaterial());
  is("draw range", pick(mesh), []);
  is("draw range back", pick(mesh, -5), [5, 0.5, 0.5, 0, 0, 0, -1, -1]);
  const many = new T.InstancedMesh(triangle(), new T.MeshBasicMaterial(), 3);
  [-1, 9, 2].forEach((z, i) =>
    many.setMatrixAt(i, new T.Matrix4().makeTranslation(0, 0, z)),
  );
  is("copies", pick(many), [
    ...[3, 0.5, 0.5, 2, 0, 0, 1, 2],
    ...[6, 0.5, 0.5, -1, 0, 0, 1, 0],
  ]);
  is("too far", pick(many, 5, 4), [3, 0.5, 0.5, 2, 0, 0, 1, 2]);

  const node = new T.Object3D();
  node.name = "node";
  const track = (key, times, values, interpolation) => ({
    name: "node." + key,
    times,
    values,
    interpolation,
  });
  const clip = new T.AnimationClip("all", 4, [
    track("position", [0, 2, 4], [0, 0, 0, 4, 2, 0, 0, 0, 8]),
    track("quaternion", [0, 2], [0, 0, 0, 1, 0, 0, -1, 0]),
    track("scale", [0, 2], [1, 1, 1, 3, 3, 3], "STEP"),
    track("visible", [0, 2], [true, false], "STEP"),
    track("renderOrder", [1], [7]),
  ]);
  const mixer = new T.AnimationMixer(node);
  mixer.clipAction(clip).play();
  const state = () => [
    ...node.position.toArray(),
    ...node.quaternion.toArray(),
    ...node.scale.toArray(),
    node.visible === true,
    node.renderOrder,
  ];
  mixer.update(1);
  is("early", state(), [2, 1, 0, 0, 0, -half, half, 1, 1, 1, 1, 7]);
  mixer.update(2);
  is("late", state(), [2, 1, 4, 0, 0, -1, 0, 3, 3, 3, 0, 7]);

  const bone = new T.Bone(),
    skin = new T.SkinnedMesh(triangle(), new T.MeshBasicMaterial());
  bone.position.x = 1;
  skin.add(bone);
  skin.updateMatrixWorld(true);
  skin.bind(new T.Skeleton([bone]));
  bone.rotation.z = Math.PI / 2;
  skin.position.set(3, 4, 5);
  skin.updateMatrixWorld(true);
  // Turning about x = 1 takes the origin to (1, -1).
  is(
    "palette",
    Array.from(skin.palette()),
    [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 1, -1, 0, 1],
  );
  return out;
}
// The names of the cases that went wrong, with both values.
export const wrong = (T) =>
  Object.entries(cases(T))
    .filter(
      ([, { got, want }]) =>
        got.length !== want.length ||
        got.some((x, i) => !(Math.abs(x - want[i]) < 1e-6)),
    )
    .map(([name, { got, want }]) => `${name}: got ${got}, expected ${want}`);

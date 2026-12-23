// Builds small GLB files in memory and checks what the loader makes of them
// against hand-computed values.
import "./engine.mjs";
import assert from "node:assert/strict";
import { dracoModel, glb } from "./glb.mjs";
import { GLTFLoader } from "../src/gltf.js";
import { DRACOLoader } from "../src/draco.js";
import { AnimationMixer } from "../src/animation.js";
import { clone } from "../src/skeleton.js";
import { Vector3, Matrix4 } from "../src/core.js";
import { wasm } from "../src/native.js";

function near(got, want, label) {
  assert.equal(got.length, want.length, label);
  want.forEach((v, i) =>
    assert.ok(
      Math.abs(got[i] - v) < 1e-5,
      `${label}: got ${Array.from(got)}, expected ${want}`,
    ),
  );
}
const loader = new GLTFLoader();
const float = { componentType: 5126 };

// Interleaved vertices with normalized UVs and colours, under a matrix node.
{
  const stride = 20,
    data = new DataView(new ArrayBuffer(3 * stride));
  [
    [0, 0, 0, 0, 65535, 255, 0, 0, 255],
    [1, 0, 0, 65535, 0, 0, 255, 0, 255],
    [0, 1, 0, 32768, 0, 0, 0, 51, 255],
  ].forEach(([x, y, z, u, v, ...rgba], i) => {
    [x, y, z].forEach((n, k) => data.setFloat32(i * stride + 4 * k, n, true));
    data.setUint16(i * stride + 12, u, true);
    data.setUint16(i * stride + 14, v, true);
    rgba.forEach((n, k) => data.setUint8(i * stride + 16 + k, n));
  });
  const packed = { bufferView: 0, count: 3, normalized: true };
  const { scene } = await loader.parseAsync(
    glb(
      {
        accessors: [
          { bufferView: 0, type: "VEC3", count: 3, ...float },
          { ...packed, byteOffset: 12, type: "VEC2", componentType: 5123 },
          { ...packed, byteOffset: 16, type: "VEC4", componentType: 5121 },
        ],
        meshes: [
          {
            primitives: [
              { attributes: { POSITION: 0, TEXCOORD_0: 1, COLOR_0: 2 } },
            ],
          },
        ],
        // Column-major: a quarter turn about z, doubled, moved to (5, 6, 7).
        nodes: [
          {
            mesh: 0,
            matrix: [0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 5, 6, 7, 1],
          },
        ],
        scenes: [{ nodes: [0] }],
      },
      [{ data, byteStride: stride }],
    ),
  );
  const mesh = scene.children[0],
    { position, uv, color } = mesh.geometry.attributes;
  near(position.array, [0, 0, 0, 1, 0, 0, 0, 1, 0], "interleaved position");
  near(uv.array, [0, 1, 1, 0, 32768 / 65535, 0], "normalized uv");
  near([color.getX(0), color.getY(1), color.getZ(2)], [1, 1, 0.2], "colour");
  assert.equal(mesh.material.vertexColors, true);
  near(
    new Vector3(1, 0, 0).applyMatrix4(mesh.matrixWorld).toArray(),
    [5, 8, 7],
    "matrix node",
  );
}

// A two-joint skin with inverse bind matrices, a LINEAR turn and a STEP hop.
{
  const { scene, animations } = await loader.parseAsync(
    glb(
      {
        accessors: [
          { bufferView: 0, type: "VEC3", count: 3, ...float },
          { bufferView: 1, type: "VEC4", count: 3, componentType: 5121 },
          { bufferView: 2, type: "VEC4", count: 3, ...float },
          { bufferView: 3, type: "MAT4", count: 2, ...float },
          { bufferView: 4, type: "SCALAR", count: 2, ...float },
          { bufferView: 5, type: "VEC4", count: 2, ...float },
          { bufferView: 6, type: "VEC3", count: 2, ...float },
        ],
        meshes: [
          {
            primitives: [
              { attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } },
            ],
          },
        ],
        skins: [{ joints: [1, 2], inverseBindMatrices: 3 }],
        nodes: [
          { name: "body", mesh: 0, skin: 0 },
          { name: "hip", children: [2] },
          { name: "knee", translation: [0, 1, 0] },
        ],
        scenes: [{ nodes: [0, 1] }],
        animations: [
          {
            name: "bend",
            samplers: [
              { input: 4, output: 5 },
              { input: 4, output: 6, interpolation: "STEP" },
            ],
            channels: [
              { sampler: 0, target: { node: 2, path: "rotation" } },
              { sampler: 1, target: { node: 1, path: "translation" } },
            ],
          },
        ],
      },
      [
        { data: new Float32Array([0, 2, 0, 0, 0, 0, 0, 2, 0]) },
        { data: new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]) },
        { data: new Float32Array([0.5, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0]) },
        {
          data: new Float32Array([
            ...new Matrix4().elements,
            ...new Matrix4().makeTranslation(0, -1, 0).elements,
          ]),
        },
        { data: new Float32Array([0, 1]) },
        { data: new Float32Array([0, 0, 0, 1, 0, 0, 1, 0]) },
        { data: new Float32Array([0, 0, 0, 3, 0, 0]) },
      ],
    ),
  );
  const copy = clone(scene);
  const skin = (root) => root.getObjectByName("body");
  assert.ok(
    skin(copy).skeleton.bones.every(
      (b, i) => b !== skin(scene).skeleton.bones[i],
    ),
    "cloned rigs must not share bones",
  );
  function vertex(root, i) {
    root.updateMatrixWorld(true);
    const mesh = skin(root),
      { position, skinIndex, skinWeight } = mesh.geometry.attributes,
      palette = mesh.palette(),
      out = new Vector3();
    for (let k = 0; k < 4; k++)
      out.addScaledVector(
        new Vector3(
          position.getX(i),
          position.getY(i),
          position.getZ(i),
        ).applyMatrix4(
          new Matrix4().fromArray(palette, 16 * skinIndex.getComponent(i, k)),
        ),
        skinWeight.getComponent(i, k),
      );
    return out.toArray();
  }
  // The file's weights add up to 0.5, 0 and 2.
  near(
    skin(scene).geometry.attributes.skinWeight.array,
    [1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0],
    "weights add up to one",
  );
  const mixer = new AnimationMixer(copy);
  mixer.clipAction(animations[0]).play();
  near(vertex(copy, 0), [0, 2, 0], "bind pose");
  // Halfway to a half turn is a quarter turn about the knee at (0, 1).
  mixer.setTime(0.5);
  near(vertex(copy, 0), [-1, 1, 0], "quarter bend");
  near(vertex(copy, 1), [0, 0, 0], "STEP holds until the key");
  near(vertex(copy, 2), [-0.5, 1.5, 0], "blended joint");
  near(vertex(scene, 0), [0, 2, 0], "source rig is untouched");
}

// Draco: three faces of a cube corner.
{
  const points = [0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3],
    faces = [0, 1, 2, 0, 2, 3, 0, 3, 1];
  const file = await dracoModel(points, faces);
  await assert.rejects(new GLTFLoader().parseAsync(file), /DRACOLoader/);
  const { scene } = await new GLTFLoader()
    .setDRACOLoader(new DRACOLoader())
    .parseAsync(file);
  // Draco may reorder points and rotate a face, but not flip its winding.
  function triangles(index, positions) {
    const point = (i) =>
      [0, 1, 2].map((k) => Math.round(positions[3 * i + k] * 100) / 100).join();
    return [0, 3, 6]
      .map((at) => {
        const c = [0, 1, 2].map((k) => point(index[at + k]));
        return [
          c.join("|"),
          [c[1], c[2], c[0]].join("|"),
          [c[2], c[0], c[1]].join("|"),
        ].sort()[0];
      })
      .sort();
  }
  const { index, attributes } = scene.children[0].geometry;
  assert.deepEqual(
    triangles(index.array, attributes.position.array),
    triangles(faces, points),
  );
}

// Sparse accessors: one overlaying a dense base, one with no bufferView at
// all (the common morph-target-delta shape), with out-of-order indices.
{
  const { scene } = await loader.parseAsync(
    glb(
      {
        accessors: [
          {
            bufferView: 0,
            type: "VEC3",
            count: 3,
            ...float,
            sparse: {
              count: 1,
              indices: { bufferView: 1, componentType: 5121 },
              values: { bufferView: 2 },
            },
          },
          {
            type: "VEC3",
            count: 2,
            ...float,
            sparse: {
              count: 2,
              indices: { bufferView: 3, componentType: 5123 },
              values: { bufferView: 4 },
            },
          },
        ],
        meshes: [
          { primitives: [{ attributes: { POSITION: 0 } }] },
          { primitives: [{ attributes: { POSITION: 1 } }] },
        ],
        nodes: [{ mesh: 0 }, { mesh: 1 }],
        scenes: [{ nodes: [0, 1] }],
      },
      [
        { data: new Float32Array([1, 1, 1, 2, 2, 2, 3, 3, 3]) },
        { data: new Uint8Array([1]) },
        { data: new Float32Array([9, 9, 9]) },
        { data: new Uint16Array([1, 0]) },
        { data: new Float32Array([5, 5, 5, 7, 7, 7]) },
      ],
    ),
  );
  near(
    scene.children[0].geometry.attributes.position.array,
    [1, 1, 1, 9, 9, 9, 3, 3, 3],
    "sparse overlay on a dense base",
  );
  near(
    scene.children[1].geometry.attributes.position.array,
    [7, 7, 7, 5, 5, 5],
    "sparse accessor with no base, indices out of order",
  );
}

// Files the loader cannot honour must fail rather than load wrongly.
{
  const file = (accessor, more) =>
    glb(
      {
        accessors: [
          { bufferView: 0, type: "VEC3", count: 3, ...float, ...accessor },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
        ...more,
      },
      [{ data: new Float32Array(9) }],
    );
  await loader.parseAsync(file());
  for (const [accessor, more, message] of [
    [{ count: 4 }, {}, /Invalid GLB accessor/],
    [{ sparse: {} }, {}, /Unsupported GLB accessor/],
    [{}, { extensionsRequired: ["KHR_unknown"] }, /KHR_unknown/],
  ])
    await assert.rejects(loader.parseAsync(file(accessor, more)), message);
}

// A plain file's JSON goes through the engine's own JSON.parse, which must
// accept everything real JSON.parse does, including values a hand-written
// parser is tempted to reject: a number far wider than any double needs,
// and a name with a lone UTF-16 surrogate (valid in a JS string, so valid
// once JSON.stringify has escaped it).
{
  const geometry = {
    accessors: [{ bufferView: 0, type: "VEC3", count: 3, ...float }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    scenes: [{ nodes: [0] }],
  };
  const longNumber = glb(
    { ...geometry, nodes: [{ mesh: 0, translation: [0, 0, 0] }] },
    [{ data: new Float32Array(9) }],
    (text) => text.replace('"translation":[0,', '"translation":[0.' + "1".repeat(70) + ","),
  );
  const { scene: a } = await loader.parseAsync(longNumber);
  assert.ok(Number.isFinite(a.children[0].position.x));

  const loneSurrogate = glb(
    { ...geometry, nodes: [{ mesh: 0, name: "placeholder" }] },
    [{ data: new Float32Array(9) }],
    (text) => text.replace('"placeholder"', '"a\\ud800b"'),
  );
  const { scene: b } = await loader.parseAsync(loneSurrogate);
  assert.equal(b.children[0].name.length, 3);
}

// A base-less accessor has no bufferView to bound its count against the
// file's own size, so an absurd one must be refused before anything tries
// to allocate room for it -- and the engine's allocator must still work
// normally right afterward, on a perfectly ordinary file.
{
  const sparseOnly = (count) =>
    glb(
      {
        accessors: [
          {
            type: "VEC3",
            count,
            ...float,
            sparse: {
              count: 1,
              indices: { bufferView: 1, componentType: 5121 },
              values: { bufferView: 0 },
            },
          },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
      },
      [{ data: new Float32Array(9) }, { data: new Uint8Array([0]) }],
    );
  for (const count of [1 << 25, 1 << 27, 170_000_000])
    await assert.rejects(loader.parseAsync(sparseOnly(count)), /Invalid GLB accessor/);
  const plain = glb(
    {
      accessors: [{ bufferView: 0, type: "VEC3", count: 3, ...float }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    },
    [{ data: new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) }],
  );
  const { scene } = await loader.parseAsync(plain);
  assert.equal(scene.children[0].geometry.attributes.position.array[0], 1);
  const p = wasm._malloc(64);
  assert.ok(p > 0, "the allocator must still work after a rejected file");
  wasm._free(p);
}
console.log(
  "Interleaved, skinned, animated, Draco and invalid GLB checks passed",
);

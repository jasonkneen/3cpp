import "./engine.mjs";
import assert from "node:assert/strict";
import { GLTFLoader } from "../src/gltf.js";
import { Vector3 } from "../src/core.js";
import { Raycaster } from "../src/spatial.js";
const json = {
  asset: { version: "2.0" },
  buffers: [{ byteLength: 36 }],
  bufferViews: [{ buffer: 0, byteLength: 36 }],
  accessors: [{ bufferView: 0, type: "VEC3", componentType: 5126, count: 3 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  nodes: [{ mesh: 0, translation: [0, 0, -3] }],
  scenes: [{ nodes: [0] }],
};
const metadata = Buffer.from(JSON.stringify(json));
const length = Math.ceil(metadata.length / 4) * 4;
const data = new ArrayBuffer(length + 64);
const bytes = new Uint8Array(data);
new Uint32Array(data, 0, 5).set([
  0x46546c67,
  2,
  data.byteLength,
  length,
  0x4e4f534a,
]);
bytes.fill(32, 20, 20 + length);
bytes.set(metadata, 20);
new Uint32Array(data, 20 + length, 2).set([36, 0x004e4942]);
new Float32Array(data, 28 + length).set([-1, -1, 0, 1, -1, 0, 0, 1, 0]);
const loader = new GLTFLoader();
const { scene } = await loader.parseAsync(data);
const mesh = scene.children[0];
mesh.geometry.rotateZ(Math.PI).scale(2, 2, 2);
mesh.layers.set(5);
scene.updateMatrixWorld();
const ray = new Raycaster(new Vector3(), new Vector3(0, 0, -1));
assert.equal(ray.intersectObject(scene).length, 0);
ray.layers.enableAll();
assert.equal(ray.intersectObject(scene)[0].distance, 3);
await assert.rejects(loader.parseAsync(data.slice(0, -1)));

// STLLoader and STLExporter (three/addons/loaders/STLLoader.js,
// three/addons/exporters/STLExporter.js): binary decode, ASCII parse, and
// both export modes. Fixture bytes and expected numbers were generated
// once from real three 0.188 (BoxGeometry(2,3,4), positioned and rotated,
// exported with real three's own STLExporter, round-tripped through real
// three's own STLLoader) and hand-copied here as known-answer constants -
// the repo's tests never import a real copy of three (see BRIEF).
import "./engine.mjs";
import assert from "node:assert/strict";
import { generate } from "../tools/port-addons.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { STLLoader } from "../src/stl.js";
import { STLExporter } from "../src/stl-exporter.js";
import { BoxGeometry } from "../src/geometry.js";
import { Mesh } from "../src/core.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function near(a, b, label) {
  assert.ok(Math.abs(a - b) < 2e-5, `${label}: ${a} != ${b}`);
}

// A real three BoxGeometry(2,3,4) mesh, positioned (10,0,0) and rotated
// (0, PI/6, 0), exported binary by real three's own STLExporter - base64 of
// the full 684-byte file real three produced for that exact mesh.
const REFERENCE_BINARY_B64 =
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAAAA17NdPwAAAAAAAAC/Pds9QQAAwD/Xs50/Pds9QQAAwL/Xs50/PdsdQQAAwD/s2Q7AAADXs10/AAAAAAAAAL892z1BAADAv9eznT892x1BAADAv+zZDsA92x1BAADAP+zZDsAAANezXb8AAAAAAAAAP8MkAkEAAMA/17Odv8MkAkEAAMC/17Odv8MkIkEAAMA/7NkOQAAA17NdvwAAAAAAAAA/wyQCQQAAwL/Xs52/wyQiQQAAwL/s2Q5AwyQiQQAAwD/s2Q5AAAAAAAAAAACAPwAAAADDJAJBAADAP9eznb/DJCJBAADAP+zZDkA92x1BAADAP+zZDsAAAAAAAAAAAIA/AAAAAMMkIkEAAMA/7NkOQD3bPUEAAMA/17OdPz3bHUEAAMA/7NkOwAAAAAAAAAAAgL8AAAAAwyQiQQAAwL/s2Q5AwyQCQQAAwL/Xs52/Pds9QQAAwL/Xs50/AAAAAAAAAACAvwAAAADDJAJBAADAv9eznb892x1BAADAv+zZDsA92z1BAADAv9eznT8AAAAAAD8AAACA17NdP8MkIkEAAMA/7NkOQMMkIkEAAMC/7NkOQD3bPUEAAMA/17OdPwAAAAAAPwAAAIDXs10/wyQiQQAAwL/s2Q5APds9QQAAwL/Xs50/Pds9QQAAwD/Xs50/AAAAAAC/AAAAANezXb892x1BAADAP+zZDsA92x1BAADAv+zZDsDDJAJBAADAP9eznb8AAAAAAL8AAAAA17Ndvz3bHUEAAMC/7NkOwMMkAkEAAMC/17Odv8MkAkEAAMA/17OdvwAA";
// What real three's own STLLoader got back from that exact buffer.
const REFERENCE_FIRST_POSITIONS = [
  11.8660249710083, 1.5, 1.2320507764816284, 11.8660249710083, -1.5,
  1.2320507764816284, 9.8660249710083, 1.5, -2.232050895690918,
];
const REFERENCE_FIRST_NORMALS = [
  0.8660253882408142, 0, -0.5, 0.8660253882408142, 0, -0.5, 0.8660253882408142,
  0, -0.5,
];

function makeBoxMesh() {
  const mesh = new Mesh(new BoxGeometry(2, 3, 4));
  mesh.position.set(10, 0, 0);
  mesh.rotation.set(0, Math.PI / 6, 0);
  mesh.updateMatrixWorld(true);
  return mesh;
}

{
  const bytes = Buffer.from(REFERENCE_BINARY_B64, "base64");
  const geometry = new STLLoader().parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  assert.equal(geometry.attributes.position.count, 36);
  const pos = geometry.attributes.position.array,
    nrm = geometry.attributes.normal.array;
  REFERENCE_FIRST_POSITIONS.forEach((v, i) =>
    near(pos[i], v, `position[${i}]`),
  );
  REFERENCE_FIRST_NORMALS.forEach((v, i) => near(nrm[i], v, `normal[${i}]`));
}

{
  const asciiFixture = `solid test
  facet normal 0 0 1
    outer loop
      vertex 0 0 0
      vertex 1 0 0
      vertex 0 1 0
    endloop
  endfacet
endsolid test
`;
  const geometry = new STLLoader().parse(asciiFixture);
  assert.deepEqual(
    Array.from(geometry.attributes.position.array),
    [0, 0, 0, 1, 0, 0, 0, 1, 0],
  );
  assert.deepEqual(
    Array.from(geometry.attributes.normal.array),
    [0, 0, 1, 0, 0, 1, 0, 0, 1],
  );
}

{
  const face="facet normal 0 1 0\nouter loop\nvertex 0 0 0\nvertex .1 0 0\nvertex 0 0 3e-2\nendloop\nendfacet\n";
  const text="solid body\n"+face+face+"endsolid body\nsolid côté\n"+face+"endsolid côté\n";
  for (const input of [text,new TextEncoder().encode(text).buffer]) {
    const g=new STLLoader().parse(input);
    assert.deepEqual(g.userData.groupNames,["body","côté"]);
    assert.deepEqual(g.groups,[{start:0,count:6,materialIndex:0},{start:6,count:3,materialIndex:1}]);
    assert.equal(g.attributes.normal.count,9);
  }
}

{
  // r187's linear-sRGB values for a packed face and a default Magics color.
  const bytes=new Uint8Array(184),view=new DataView(bytes.buffer);
  bytes.set([67,79,76,79,82,61,64,128,255,150],70);
  view.setUint32(80,2,true);
  view.setUint16(132,15|(8<<5)|(24<<10),true);
  view.setUint16(182,0x8000,true);
  const mesh=new STLLoader().parse(bytes);
  assert.equal(mesh.hasColors,true);
  assert.equal(mesh.alpha,150/255);
  const a=[0.19941489398479462,0.054164573550224304,0.561007022857666];
  const b=[0.05126945674419403,0.2158605009317398,1];
  assert.deepEqual(Array.from(mesh.attributes.color.array),[a,a,a,b,b,b].flat());
  bytes[70]=0;
  assert.equal(new STLLoader().parse(bytes).attributes.color,undefined);
  view.setUint32(80,0xfffffff0,true);
  assert.throws(()=>new STLLoader().parse(bytes),/truncated/);
}

// STLExporter binary output for the same mesh real three's own exporter
// produced REFERENCE_BINARY_B64 from, byte for byte.
{
  const mesh = makeBoxMesh();
  const view = new STLExporter().parse(mesh, { binary: true });
  const got = Buffer.from(
    view.buffer,
    view.byteOffset,
    view.byteLength,
  ).toString("base64");
  assert.equal(got, REFERENCE_BINARY_B64);
}

// STLExporter ASCII output: same structure and (numerically, not textually -
// the last bit of a double's toString() can differ from real three's by one
// ULP, from floating-point non-associativity in an unrelated order of
// operations reaching the exact same geometry, same reasoning as the
// backends.mjs software-WebGPU exception in BRIEF) the same first facet's
// normal/vertices as real three's own exporter for the same mesh.
{
  const mesh = makeBoxMesh();
  const text = new STLExporter().parse(mesh, { binary: false });
  assert.ok(text.startsWith("solid exported\n\tfacet normal "));
  assert.ok(text.endsWith("\t\tendloop\n\tendfacet\nendsolid exported\n"));
  assert.equal((text.match(/endfacet/g) || []).length, 12); // BoxGeometry(2,3,4) is 12 triangles
  const nums = text
    .slice(0, text.indexOf("endloop"))
    .match(/-?\d+\.?\d*(?:e[+-]?\d+)?/gi)
    .map(Number);
  // normal, then 3 vertices, in that order - the first facet's 12 numbers.
  [
    0.8660254037844388,
    0,
    -0.5000000000000001,
    ...REFERENCE_FIRST_POSITIONS.slice(0, 9),
  ].forEach((v, i) => near(nums[i], v, `ascii facet[${i}]`));
}

// The generated addon shim resolves and re-exports both under the real
// addon paths, the way a ported project actually imports them.
{
  generate(root);
  const loaderShim = await import(
    join(root, "dist/addons/loaders/STLLoader.js")
  );
  const exporterShim = await import(
    join(root, "dist/addons/exporters/STLExporter.js")
  );
  assert.equal(typeof loaderShim.STLLoader, "function");
  assert.equal(typeof exporterShim.STLExporter, "function");
}

console.log("stl.mjs: ok");

import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import { DDSLoader } from "../dist/addons/loaders/DDSLoader.js";
import { KTXLoader } from "../dist/addons/loaders/KTXLoader.js";

const dataURL = buffer=>"data:application/octet-stream;base64,"+Buffer.from(buffer).toString("base64");
const dds = new DDSLoader();
function makeDDS(cube = false, dxgi) {
  const header = dxgi ? 148 : 128;
  const faces = cube ? 6 : 1;
  const b = new ArrayBuffer(header+faces*24);
  const u = new Uint32Array(b,0,header/4);
  u[0] = 0x20534444;
  u[1] = 124;
  u[2] = 0xa1007;
  u[3] = u[4] = 4;
  u[7] = 3;
  u[19] = 32;
  u[20] = 4;
  u[21] = dxgi ? 0x30315844 : 0x31545844;
  if (cube) u[28] = 0xfe00;
  if (dxgi) u.set([dxgi,3,cube ? 4 : 0,1,0],32);
  for (let i=0; i<faces*3; i++) new Uint8Array(b,header+8*i,8).fill(i);
  return b;
}
const flat = dds.parse(makeDDS());
assert.equal(flat.format,T.RGBA_S3TC_DXT1_Format);
assert.deepEqual(flat.mipmaps.map(m=>m.width),[4,2,1]);
const dx = dds.parse(makeDDS(true,72),false);
assert.equal(dx.colorSpace,T.SRGBColorSpace);
assert.equal(dx.isCubemap,true);
assert.deepEqual(dx.mipmaps.map(m=>m.data[0]),[0,3,6,9,12,15]);
const cube = await dds.loadAsync(dataURL(makeDDS(true)));
assert.equal(cube.isCubeTexture,true);
assert.equal(cube.image[5].mipmaps[2].data[0],17);
const separate = await dds.loadAsync(new Array(6).fill(dataURL(makeDDS())));
assert.equal(separate.image.length,6);
assert.equal(separate.image[3].mipmaps[2].data[0],2);
assert.throws(()=>dds.parse(makeDDS().slice(0,-1)),/Truncated/);
await assert.rejects(dds.loadAsync(dataURL(new ArrayBuffer(6))),/Invalid DDS/);
const partial = makeDDS(true);
new Uint32Array(partial)[28] = 512;
assert.throws(()=>dds.parse(partial),/Incomplete/);

function makeKTX(little) {
  const b = new ArrayBuffer(64+2*(4+6*8));
  new Uint8Array(b).set([171,75,84,88,32,49,49,187,13,10,26,10]);
  const d = new DataView(b);
  const put = (i,x)=>d.setUint32(i,x,little);
  put(12,0x04030201);
  put(20,1);
  put(28,0x8c4d);
  put(32,6408);
  put(36,4);
  put(40,4);
  put(52,6);
  put(56,2);
  for (let i=0; i<2; ++i) {
    put(64+52*i,8);
    for (let j=0; j<6; ++j) new Uint8Array(b,68+i*52+j*8,8).fill(i*6+j);
  }
  return b;
}
const ktx = new KTXLoader();
for (const little of [true,false]) {
  const doc = ktx.parse(makeKTX(little));
  assert.equal(doc.colorSpace,T.SRGBColorSpace);
  assert.equal(doc.format,T.RGBA_S3TC_DXT1_Format);
  assert.deepEqual(doc.mipmaps.map(m=>m.data[0]),[0,6,1,7,2,8,3,9,4,10,5,11]);
  const t = await ktx.loadAsync(dataURL(makeKTX(little)));
  assert.equal(t.isCubeTexture,true);
  assert.equal(t.image[4].mipmaps[1].data[0],10);
}
assert.throws(()=>ktx.parse(makeKTX(true).slice(0,-2)),/Truncated/);
console.log("DDS, DX10, KTX, cubemap order, authored mips and invalid texture inputs passed.");

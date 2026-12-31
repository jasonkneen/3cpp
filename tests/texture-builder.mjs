import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import {compareScenes} from "./gpu-reference.mjs";
const S=T.TSL,b=new T.NodeBuilder();
assert.equal(b.isFilteredTexture(new T.Texture()),true);
assert.equal(b.isFilteredTexture(new T.DataTexture()),false);
const storage=S.storageTexture(new T.StorageTexture(2,2));
assert.equal(storage.generateSnippet(b,"img","xy",null,null,null,null,null,"delta"),
  "imageLoad(img,(xy+delta))");
const volume=S.texture3D(new T.Data3DTexture(new Uint8Array(8),2,2,2));
const node={build:(builder,type)=>type};
assert.equal(volume.generateUV(b,node),"vec3");
assert.equal(volume.generateOffset(b,node),"ivec3");
assert.equal(volume.setSampler(false).generateUV(b,node),"ivec3");
assert.equal(S.texture(new T.Texture()).generateUV(b,node),"vec2");
await compareScenes("texture-builder",{
  custom:[135,125,114],offset:[62,73,82],grad:[62,73,82],bias:[114,125,135],
  load:[62,73,82],gather:[125,215,73],rtSample:[64,64,64],rtOffset:[64,191,166],
  rtLoad:[64,64,64],rtLoadOffset:[64,191,166],rtGather:[166,191,89],rtGatherLast:[191,89,64],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_TEXTURE_BUILDER,tolerance:1});

import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import {compareScenes} from "./gpu-reference.mjs";
const S=T.TSL,t=new T.StorageTexture(8,8),image=S.storageTexture(t);
assert.equal(image.mipLevel,0);
assert.equal(image.access,S.NodeAccess.WRITE_ONLY);
assert.equal(image.getInputType(),"storageTexture");
const rw=image.toReadWrite().setMipLevel(2);
const clone=rw.load(S.uvec2(0));
assert.equal(clone.value,t);
assert.equal(clone.mipLevel,2);
assert.equal(clone.access,"readWrite");
assert.equal(clone.sampler,false);
assert.throws(()=>image.setMipLevel(-1),RangeError);
assert.throws(()=>image.setAccess("wrong"),TypeError);
const print=!!process.env.PRINT_STORAGE;
await compareScenes("storage-image",{
  chain:[51,102,153,255,153,102,51,255,204,51,102,255],
  storageRead:[153,102,51,255],
  update:[51,102,153,255,255,0,255,255,204,51,102,255],
  inPlace:[153,51,204,255],
},{reference:"WebGPURenderer",compute:true,print,tolerance:0});
await compareScenes("storage-image",{
  slices:[0,102,153,255,255,102,153,255],voxels:[255,0,0,255,0,255,255,255],
  first:[51,204,102,255],refreshed:[153,204,102,255],
},{reference:"WebGPURenderer",measure:"layers",compute:true,print,tolerance:0});
await compareScenes("storage-image",{
  first:[51,204,102,255],refreshed:[153,204,102,255],invalid:[1,1,1],
},{reference:false,measure:"batch",compute:true,print,tolerance:0});

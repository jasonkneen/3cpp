import assert from "node:assert/strict";
import { compareScenes } from "./gpu-reference.mjs";
import * as T from "../dist/3cpp.js";

const record={},backend=new T.Backend({canvas:record});
assert.equal(backend.getDomElement(),record);
assert.equal(backend.has(record),false);
backend.get(record).color="red";
assert.equal(backend.get(record).color,"red");
assert.equal(backend.has(record),true);
backend.set(record,record);
assert.equal(backend.get(record),record);
backend.delete(record);
assert.equal(backend.has(record),false);
const data=new T.InterleavedBuffer(new Float32Array(12),6);
assert.equal(backend.getBufferAttribute(new T.InterleavedBufferAttribute(data,3,0)),data);
await backend.dispose();
const caps=new T.WebGLCapabilities({
  extensions:{has:()=>false},gl:{MAX_UNIFORM_BLOCK_SIZE:100,getParameter:x=>x*2},
});
assert.equal(caps.getMaxAnisotropy(),0);
assert.equal(caps.getUniformBufferLimit(),200);
const expected={};
for (const name of ["webgpu","forced","injectedGL","injectedGPU"]) {
  const system=name==="forced" || name==="injectedGL" ? 2000 : 2001;
  expected[name+"Backend"]=[0,1,1,1,1,1,1,1,1,1,1,system,system,32,32];
  expected[name+"Limits"]=[1,1,1,1,0,0,1,1,1,1];
  expected[name+"Clear"]=[0,50,0,50];
  expected[name+"Draw"]=[0,255,0,255,255,0,0,255];
  expected[name+"Target"]=[0,0,0,0,1,1,1,1];
}
const options={webgpuOnly:true,tolerance:0,reference:"WebGPURenderer"};
await compareScenes("device",expected,options);
await compareScenes("device",{
  fallback:[1,1,1,255,0,255,255],async:[1],auto:[1,1,1,2000],external:[1,1,0,255,255,255],
},{...options,reference:false,measure:"fallback"});

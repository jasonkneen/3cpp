import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import {compareScenes} from "./gpu-reference.mjs";

const S=T.TSL,b=new T.NodeBuilder();
const v=S.varying(S.vec3(1),"sampleColor").setInterpolation("linear","centroid");
b.setShaderStage("vertex");
const descriptor=v.setupVarying(b);
assert.equal(descriptor.name,"sampleColor");
assert.equal(descriptor.type,"vec3");
assert.equal(descriptor.interpolationType,"linear");
assert.equal(descriptor.interpolationSampling,"centroid");
assert.equal(descriptor.needsInterpolation,false);
b.setShaderStage("fragment");
assert.equal(v.setupVarying(b),descriptor);
assert.equal(descriptor.needsInterpolation,true);
assert.equal(S.varying(S.vec3(.5),"sampleColor").setupVarying(b),descriptor);
assert.equal(v.getHash(b),"sampleColor");
assert.throws(()=>S.varying(S.float(1),"not a name").setupVarying(b),/varying name/);
const expected={};
for (const mode of ["default","center","centroid","sample"]) {
  expected[mode+1]=[4,12,64,255];
  expected[mode+8]=[27,68,64,255];
  expected[mode+14]=[55,116,64,255];
}
await compareScenes("varying",expected,{reference:"WebGPURenderer",tolerance:1,print:!!process.env.PRINT_VARYING});

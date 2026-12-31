import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import {compareScenes} from "./gpu-reference.mjs";
const S=T.TSL,print=!!process.env.PRINT_MRT;
const a=S.mrt({output:S.output}).setClearColor("output",0x00ff00);
const b=S.mrt({mask:S.float(1)}).setClearColor("mask",0xff0000,.4);
const all=a.merge(b);
assert.equal(all.outputNodes.mask,b.get("mask"));
assert.equal(all.getClearColor("output").g,1);
assert.equal(all.getClearColor("mask").a,.4);
assert.equal(a.getClearColor("mask"),null);
await compareScenes("mrt",{
  initial:[255,0,0,255,51,102,153,204,0,0,0,255],
  changed:[153,102,51,102,0,0,255,51,0,255,0,255],
  explicit:[255,0,255,255,0,0,0,255,0,0,0,255],
  automatic:[255,0,255,255,0,0,0,255,0,0,0,255],
},{reference:"WebGPURenderer",print,tolerance:0});
await compareScenes("mrt",{
  inside:[0,0,255,204,255,0,0,102,0,255,0,255],
  outside:[255,0,0,255,0,255,0,255,0,0,255,153],
},{reference:false,measure:"scissor",print,tolerance:0});
const add=new T.BlendMode(T.AdditiveBlending);
assert.equal(a.getBlendMode("output").blending,T.MaterialBlending);
assert.equal(b.getBlendMode("mask").blending,T.NoBlending);
assert.equal(a.merge(b.setBlendMode("mask",add)).getBlendMode("mask"),add);
assert.equal(a.getBlendMode("mask").blending,T.NoBlending);
await compareScenes("mrt",{
  defaults:[112,122,133,133,153,51,204,102,51,102,51,153],
  custom:[0,0,51,153,112,122,235,153,82,163,184,204],
  opaqueMaterial:[204,153,102,255,0,51,0,153,82,163,184,204],
  reset:[112,122,133,133,153,51,204,102,51,102,51,153],
},{reference:"WebGPURenderer",measure:"blending",print,tolerance:1});
// Edit only the blend object, leaving both the compiled material and MRT
// graph untouched. Zero factors and disabled blending give different bytes.
await compareScenes("mrt",{
  add:[133,31,31,163,61,71,82,153,102,153,204,102],
  zero:[133,31,31,163,0,0,0,0,102,153,204,102],
  constant:[133,31,31,163,10,41,92,41,102,153,204,102],
  off:[133,31,31,163,51,102,153,51,102,153,204,102],
},{reference:false,measure:"liveBlending",print,tolerance:1});
await compareScenes("mrt",{
  explicit:[255,0,255,255,0,0,0,255],
  automatic:[0,255,255,255,0,0,0,255],
},{reference:"WebGPURenderer",measure:"plain",print,tolerance:0,glExpected:{
  explicit:[255,0,255,255,255,0,255,255],
  automatic:[0,255,255,255,0,255,255,255],
}});

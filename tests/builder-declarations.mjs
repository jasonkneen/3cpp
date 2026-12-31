import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { declarations } from "./builder-declarations-scenes.js";
import { compareScenes } from "./gpu-reference.mjs";
import * as T from "../dist/3cpp.js";

function check(T,gl) {
  const r=new T.WebGPURenderer({canvas:{width:1,height:1,style:{}},forceWebGL:gl});
  const b=r.backend.createNodeBuilder(new T.Mesh(),r);
  const data=declarations(T,b);
  const keywords="main return attribute vec3 var fn filter float uniform texture object mod mat4 f32 let storage this resource".split(" ");
  data.reserved=keywords.filter(n=>b.isReservedKeyword(n));
  r.debug.diagnostics.keywords=true;
  data.names=["fragment","fragment","vertex"].map(stage=>{
    const v={name:"main",type:"float"};
    b.setShaderStage(stage);
    b.registerDeclaration(v);
    return v.name;
  });
  if (!gl) {
    b.setShaderStage("compute");
    b.getScopedArray("colors","private","vec3",2);
    b.getScopedArray("counters","workgroup","uint",8,true);
    data.arrays=b.getScopedArrays("compute");
  } else {
    b.registerTransform("shade",{name:"tint"});
    b.enableMultiview();
    data.transform=b.getTransforms();
    data.extensions=b.getExtensions("vertex");
  }
  return Object.fromEntries(Object.entries(data).map(([k,v])=>[k,typeof v==="string" ? v.replace(/\s/g,"") : v]));
}

const gl=check(T,true),gpu=check(T,false);
assert.deepEqual(gl.names,["main_1","main_2","main_1"]);
assert.deepEqual(gpu.names,gl.names);
assert.ok(gpu.arrays.includes("array<atomic<u32>,8>"));
assert.equal(gl.transform,"shade=tint;");
if (process.env.THREE_BUILD) {
  const G=await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")));
  assert.deepEqual(gl,check(G,true));
  assert.deepEqual(gpu,check(G,false));
}

const pixel=[51,102,153,255,153,102,51,255];
await compareScenes("builder-declarations",{gl:pixel,gpu:pixel},{
  webgpuOnly:true,reference:"WebGPURenderer",tolerance:0,
});

import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import { compareScenes } from "./gpu-reference.mjs";
import { functions } from "./builder-functions-scenes.js";

const S=T.TSL,{paint,lighten}=functions(S);
for (const B of [T.GLSLNodeBuilder,T.WGSLNodeBuilder]) {
  const b=new B(null,{backend:{}});
  b.setShaderStage("fragment");
  const a=b.buildFunctionNode(paint.shaderNode);
  assert.ok(a instanceof T.FunctionNode);
  assert.equal(a,b.buildFunctionNode(paint.shaderNode));
  assert.equal(a.getNodeType(),"vec3");
  assert.equal(a.includes[0],b.buildFunctionNode(lighten.shaderNode));
  assert.equal(b.flowShaderNode(paint.shaderNode).result.length>0,true);
  assert.ok(b.buildFunctionCode(paint.shaderNode).includes("paint("));
  assert.deepEqual(b.lines,[]);
  const prefix=B===T.GLSLNodeBuilder ? "vec3 " : "fn ";
  assert.ok(a.code.startsWith(prefix+"paint("));
  assert.ok(a.includes[0].code.startsWith(prefix+"lighten("));
}
const scalar={name:"recurse",type:"float",inputs:[{name:"x",type:"float"}]};
const recursive=S.Fn(([x])=>recursive(x)).setLayout(scalar);
assert.throws(()=>new T.NodeBuilder().buildFunctionNode(recursive.shaderNode),/Recursive/);
assert.throws(()=>S.Fn(()=>{}).setLayout({...scalar,name:"bad name"}),/layout/);
const b=new T.NodeBuilder(),tint=S.vec3(.1,.2,.3);
b.build(paint(tint,.2).add(paint(tint,.8)).add(lighten(tint,.5)));
assert.equal(b.helpers().match(/vec3 paint\s*\(/g).length,1);
assert.equal(b.helpers().match(/vec3 lighten\s*\(/g).length,1);

const options={reference:"WebGPURenderer",print:true};
await compareScenes("builder-functions",{gl:[1,1,1],gpu:[1,1,1]},
  {...options,measure:"direct",webgpuOnly:true,tolerance:0});
await compareScenes("builder-functions",{
  initial:[102,77,128,255],changed:[64,102,128,255],fallback:[10,20,41,255],
},options);
await compareScenes("builder-functions",{kernel:[200,450,700,475]},
  {...options,measure:"kernels",compute:true,tolerance:0});

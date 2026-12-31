import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as T from "../dist/3cpp.js";
import { compareScenes } from "./gpu-reference.mjs";

function surface(T,gl) {
  const S=T.TSL,r=new T.WebGPURenderer({canvas:{width:1,height:1},forceWebGL:gl});
  const b=r.backend.createNodeBuilder(new T.Mesh(),r);
  if (!gl) {
    r.backend.utils={getTextureSampleData:()=>({primarySamples:1})};
    r.hasFeature=()=>false;
  }
  const scene=S.uniformGroup("scene",0);
  const tint=S.uniform(new T.Vector3(.2,.4,.6));
  const values=[[tint,"vec3","tint"],[S.uniform(.3).setGroup(scene),"float","sceneScale"],
    [S.uniform(.5),"float","gain"],[S.buffer(new Float32Array(8),"vec4",2),"buffer","lut"],
    [S.texture(new T.Texture()),"texture","t"]];
  if (!gl) values.push([S.storage(new T.StorageBufferAttribute(2,4),"vec4",2),"storageBuffer","readings"]);
  b.setShaderStage("fragment");
  const uniforms=values.map(([node,type,name])=>b.getUniformFromNode(node,type,"fragment",name));
  const props=uniforms.map(u=>b.getPropertyName(u,"fragment"));
  b.setShaderStage("vertex");
  b.getUniformFromNode(tint,"vec3","vertex","tint");
  b.getUniformFromNode(S.uniform(.9),"float","vertex","weight");
  b.sortBindingGroups();
  const groups=b.getBindings().map(g=>[g.name,g.bindings.map(q=>[
    q.visibility,!!q.isSampler,!!q.isUniformBuffer,!!q.isStorageBuffer,!!q.isSampledTexture,
    q.byteLength,q.uniforms?.map(u=>[u.name,u.offset]),
  ])]);
  const src=["fragment","vertex"].map(stage=>b.getUniforms(stage).replace(/\s/g,"")
    .replace(/NodeBuffer_object_\d+/g,"NodeBuffer_object"));
  return {props,src,groups};
}
const gl=surface(T,true),gpu=surface(T,false);
assert.deepEqual(gpu.groups.map(([name])=>name),["scene","object"]);
assert.deepEqual(gl.groups[1][1][0].at(-1),[["tint",0],["gain",3],["weight",4]]);
assert.ok(gpu.src[1].includes("gain:f32"));
assert.ok(gpu.src[0].includes("var<storage,read>readings"));
if (process.env.THREE_BUILD) {
  const G=await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")));
  for (const flag of [true,false]) assert.deepEqual(flag ? gl : gpu,surface(G,flag));
}

const S=T.TSL,r=new T.WebGPURenderer({canvas:{width:1,height:1}});
const group=S.sharedUniformGroup("common"),value=S.uniform(2).setGroup(group);
function build(node) {
  const b=new T.WGSLNodeBuilder(null,r);
  b.setShaderStage("fragment");
  b.getUniformFromNode(node,"float","fragment","fade");
  b.sortBindingGroups();
  assert.equal(b.getUniforms("fragment"),b.getUniforms("fragment"));
  return b.getBindings()[0];
}
const a=build(value);
assert.equal(a,build(value));
assert.notEqual(a,build(S.uniform(3).setGroup(group)));
const expected=[153,102,51,255,82,41,20,255];
await compareScenes("builder-bindings",{gl:expected,gpu:expected},{
  webgpuOnly:true,reference:"WebGPURenderer",tolerance:0,
});

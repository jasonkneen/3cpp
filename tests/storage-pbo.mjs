import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { compareScenes } from "./gpu-reference.mjs";

function layout(T) {
  const r=new T.WebGPURenderer({canvas:{width:1,height:1},forceWebGL:true});
  const b=new T.GLSLNodeBuilder(null,r);
  b.setShaderStage("fragment");
  const result=[];
  for (const [Type,type,size] of [[Float32Array,"vec3",3],[Uint32Array,"uint",1],[Int32Array,"ivec2",2]]) {
    const a=new T.StorageBufferAttribute(5,size,Type);
    const buffer=T.TSL.storage(a,type,5).setPBO(true);
    b.setupPBO(buffer);
    const {image,format}=a.pbo;
    result.push([image.width,image.height,image.data.length,format,a.pbo.type,
      a.pbo instanceof T.DataTexture,a.pbo.isPBOTexture,a.pboNode.precision]);
    const element=buffer.element(T.TSL.uint(4));
    const first=b.generatePBO(element);
    assert.equal(first,b.generatePBO(element));
    result.push(first);
  }
  result.push(b.getUniforms("fragment").replace(/\s/g,""),b.getVars("fragment").replace(/\s/g,""));
  return result;
}
const data=layout(T);
assert.deepEqual(data[0],[4,2,24,T.RGBFormat,T.FloatType,true,true,"high"]);
assert.match(data.at(-2),/usampler2D/);
if (process.env.THREE_BUILD) {
  const G=await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")));
  assert.deepEqual(data,layout(G));
}

const first=[51,102,153,255],changed=[204,51,102,255];
const options={reference:"WebGPURenderer",tolerance:0};
await compareScenes("storage-pbo",{first,changed,uploaded:[51,204,153,255],invalid:[255,0,0,255]},options);
await compareScenes("storage-pbo",{first,changed},{...options,measure:"gl",webgpuOnly:true});

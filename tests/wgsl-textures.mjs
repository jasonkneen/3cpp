import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import * as T from "../dist/3cpp.js";
import {compareScenes} from "./gpu-reference.mjs";

function snippets(T) {
  const renderer={backend:{utils:{getTextureSampleData:()=>({primarySamples:1})}},
    hasFeature:()=>false,hasCompatibility:()=>true,getRenderTarget:()=>null};
  const b=new T.WGSLNodeBuilder(null,renderer);
  b.setShaderStage("fragment");
  const tex=new T.Texture(),depth=new T.DepthTexture(2,2);
  depth.compareFunction=T.LessCompare;
  return [b.isUnfilterable(tex),b.isSampleCompare(depth),
    b.generateTexture(tex,"t","uv",null,null),
    b.generateTextureBias(tex,"t","uv","bias","layer","off"),
    b.generateTextureLevel(tex,"t","uv","lod","layer","off"),
    b.generateTextureGrad(tex,"t","uv",["dx","dy"],"layer",null),
    b.generateTextureLoad(tex,"t","at","lod",null,null),
    b.generateTextureSize(tex,"t","0u"),
    b.generateTextureCompare(depth,"d","uv","z",null,"off"),
    b.generateTextureGather(tex,"t","uv","1",null,null),
    b.generateTextureGatherCompare(depth,"d","uv","z","layer",null),
    b.generateStorageTextureLoad(tex,"image","at",null,"idx",null),
    b.generateTextureStore(tex,"image","at","idx","v"),
  ].map(value=>typeof value==="string" ? value.replace(/\s+/g,"") : value);
}
const actual=snippets(T);
assert.equal(actual.length,13);
if (process.env.THREE_BUILD) {
  const ref=await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")));
  assert.deepEqual(actual,snippets(ref));
}

const red=[255,0,0,255],green=[0,255,0,255],blue=[0,0,255,255];
await compareScenes("wgsl-textures",{
  regular:red,level:green,grad:green,bias:blue,offset:[255,255,0,255],gather:[0,255,0,255],
  wrapped:green,filtered:[128,128,64,255],seam:[128,128,0,255],storage:[51,102,153,255],mirrored:red,
},{webgpuOnly:true,reference:false,tolerance:1,print:!!process.env.PRINT_WGSL_TEXTURES});

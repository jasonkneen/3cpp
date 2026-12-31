import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compare } from "../tools/parity-report.mjs";
import { compareScenes } from "./gpu-reference.mjs";
import * as T from "../dist/3cpp.js";

function surface(T,gl) {
  const r=new T.WebGPURenderer({canvas:{width:16,height:16,style:{}},forceWebGL:gl});
  const mesh=new T.Mesh(new T.PlaneGeometry(),new T.MeshBasicNodeMaterial());
  const b=r.backend.createNodeBuilder(mesh,r);
  const result={};
  for (const name of ["float","int","uint","bool","color","mat2","mat3","mat4","vec2","vec3","vec4",
    "ivec2","uvec3","bvec4","texture","storageTexture","cubeTexture","property","void"]) {
    result[name]=[b.getType(name),b.getVectorType(name),b.getTypeLength(name),b.getElementType(name) ?? null,
      b.getComponentType(name) ?? null,b.isInteger(name),b.isScalar(name),b.isVector(name),b.isMatrix(name),b.isReference(name)];
  }
  for (const Type of [Float32Array,Int8Array,Uint8Array,Int16Array,Uint16Array,Int32Array,Uint32Array]) {
    const a=new T.BufferAttribute(new Type(9),3);
    result[Type.name]=[b.getTypeFromArray(a.array),b.getTypeFromAttribute(a)];
    a.normalized=true;
    result[Type.name].push(b.getTypeFromAttribute(a));
  }
  result.declarations=[b.generateVarStatement("vec3","test",4),b.generateConstStatement("float","value"),
    b.generateConst("vec3",new T.Vector3(1,2,3)),b.generateConst("float",-2.5),b.generateConst("uint",3),
    b.getTernary("valid","x","y"),b.getBitcastMethod("uvec3","vec3"),b.getBitcastMethod("float","int"),
    b.getFloatPackingMethod("float16"),b.getFloatUnpackingMethod("snorm","2x16")];
  const flat=b.createRenderTarget(11,7,{count:2,depthBuffer:false});
  const cube=b.createCubeRenderTarget(6,{type:T.HalfFloatType});
  result.targets=[flat instanceof T.RenderTarget,flat.width,flat.height,flat.textures.length,flat.depthBuffer,
    cube instanceof T.CubeRenderTarget,cube.texture.isCubeTexture,cube.texture.image.length,cube.texture.type,cube.width];
  flat.dispose();
  cube.dispose();
  const S=T.TSL;
  result.promoted=[
    [S.uint(2),S.int(1)],[S.uvec3(1),S.nodeObject(-1)],[S.nodeObject(1),S.uint(2)],
    [S.ivec4(3),S.nodeObject(0x80000000)],[S.uint(3),S.nodeObject(0xffffffff)],
    [S.uint(1),S.nodeObject(0x100000000)],[S.bool(true),S.nodeObject(1)],
    [S.uint(2),S.float(1)],[S.bool(false),null],[null],
  ].map(args=>b.getPromotedComponentType(...args));
  result.aggregates=[b.generateArray("uint",3),b.generateStruct("Light",[{name:"color",type:"vec3"},{name:"power",type:"float"}])];
  result.flags=[b.isOpaque(),b.isFlatShading(),b.isFlipY(),b.getOutputStructName(),b.getMethod("dFdx")];
  b.setShaderStage("fragment");
  result.fragment=[b.getFrontFacing(),b.getFragCoord(),b.getFragDepth()];
  b.setShaderStage("vertex");
  result.vertex=[b.getVertexIndex(),b.getInstanceIndex(),b.getClipDistance()];
  return result;
}
const gl=surface(T,true),gpu=surface(T,false);
assert.deepEqual(gl.promoted,["int","int","uint","float","uint","float","float","float","bool","float"]);
assert.deepEqual(gpu.targets,[true,11,7,2,false,true,true,6,T.HalfFloatType,6]);
assert.equal(gl.vec3[0],"vec3");
assert.equal(gpu.vec3[0],"vec3<f32>");
assert.deepEqual(gl.flags.slice(0,3),[true,false,true]);
assert.deepEqual(gpu.flags.slice(0,3),[true,false,false]);
if (process.env.THREE_BUILD) {
  const G=await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")));
  const report=compare(G,T);
  assert.deepEqual(report.missing,[]);
  assert.deepEqual(report.types,{});
  assert.deepEqual(report.values,{});
  assert.deepEqual(gl,surface(G,true));
  assert.deepEqual(gpu,surface(G,false));
  console.log(report.matches+" WebGPU exports and both builders' type, declaration and builtin checks matched.");
}
const shaders={standalone:[51,102,153,255]};
for (const prefix of ["glsl","wgsl"]) {
  shaders[prefix+"Builder"]=[1,1,1,1,1,1,1,1,1,1,1,1,1,0,0];
  shaders[prefix+"Base"]=[1,1,1,1,1];
  shaders[prefix+"Initial"]=[64,128,191,255];
  shaders[prefix+"Source"]=[1,1,1,1];
  shaders[prefix+"Live"]=[255,0,0,255];
  shaders[prefix+"New"]=[0,255,0,255];
  shaders[prefix+"Rebuild"]=[1,1,1];
}
await compareScenes("builder",shaders,{webgpuOnly:true,reference:false,tolerance:0});
await compareScenes("builder",{
  base:[1,1,1],source:[1,1,1,0,0],compiled:[1,1,0,-7,-7,-7,-7],executed:[1,1,2,3,4,5],
},{compute:true,reference:false,measure:"kernels",tolerance:0});
await compareScenes("builder",{
  plane:[255,255,255,255],resized:[255,0,0,255],
  faces:[255,0,0,255,0,255,0,255,0,0,255,255,255,255,0,255,0,255,255,255,255,0,255,255],
},{reference:"WebGPURenderer",measure:"targets",tolerance:0});

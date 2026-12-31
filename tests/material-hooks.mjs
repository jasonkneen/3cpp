import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import {compareScenes} from "./gpu-reference.mjs";

class Source {
  value=new T.Vector3(.1,.2,.3);
  opacity=.25;
  get factor() { return this.value.x; }
}
class Target extends T.NodeMaterial {}
const material=new Target(),source=new Source();
material.setDefaultValues(source);
assert.equal(material.opacity,1);
assert.notEqual(material.value,source.value);
assert.equal(material.factor,.1);
assert.equal(new T.NodeMaterial().factor,undefined);
const physical=new T.MeshPhysicalNodeMaterial();
for (const name of ["Clearcoat","DiffuseRoughness","Iridescence","Sheen","Anisotropy","Transmission","Dispersion","Retroreflection"]) {
  const field=name==="Retroreflection" ? "retroreflectivity" : name[0].toLowerCase()+name.slice(1);
  assert.equal(physical["use"+name],false,name);
  physical[field+"Node"]=T.TSL.float(0);
  assert.equal(physical["use"+name],true,name);
  physical[field+"Node"]=null;
  physical[field]=.5;
  assert.equal(physical["use"+name],true,name);
}
const print=!!process.env.PRINT_MATERIAL_HOOKS;
await compareScenes("material-hooks",{
  basic:[102,102,26,255],output:[26,102,102,255],context:[13,51,51,255],
  fragment:[26,102,102,255],premul:[51,26,102,255],
  override:[26,51,102,255],distance:[77,26,51,255],scene:[19,70,77,255],bypass:[51,102,204,255],
},{reference:"WebGPURenderer",print,tolerance:1});
await compareScenes("material-hooks",{
  far:[0,255,0,255],near:[255,0,0,255],fragment:[0,255,0,255],
  mrt:[191,191,191,255],override:[64,64,64,255],
},{measure:"depth",reference:"WebGPURenderer",print,tolerance:1});
await compareScenes("material-hooks",{
  ortho:[75,75,75,255],perspective:[188,188,188,255],custom:[32,32,32,255],
},{measure:"logDepth",reference:"WebGPURenderer",print,tolerance:1});
await compareScenes("material-hooks",{
  position:[0,0,0,0,255,255],combined:[0,0,255,255,0,0],view:[16,143,0,0,0,0],
  clip:[0,0,0,0,255,255],vertex:[255,255,0,0,0,0],explicit:[0,0,255,255,0,0],
  clipSpace:[0,0,0,0,169,41],geometry:[0,0,0,0,255,255],
},{measure:"vertex",reference:"WebGPURenderer",print,tolerance:1});
await compareScenes("material-hooks",{
  pixels:[64,4,4,11,11],live:[16,6,6,9,9],wide:[32,4,6,11,9],rotated:[32,6,4,9,11],
  perspective:[64,4,4,11,11],fixed:[16,6,6,9,9],offset:[16,10,6,13,9],
  instances:[12,2,7,13,8],draws:[1],empty:[0,16,16,-1,-1],
},{measure:"pointSprite",reference:"WebGPURenderer",print,tolerance:0});
await compareScenes("material-hooks",{
  view:[204,128,229,255],world:[204,128,229,255],geometry:[128,128,255,255],
  override:[128,204,229,255],nested:[128,255,128,255],coat:[204,229,128,255],
  direct:[77,38,19,255],graph:[77,38,19,255],packed:[154,55,201,255],
},{measure:"normals",reference:"WebGPURenderer",print,tolerance:1});
await compareScenes("material-hooks",{
  base:[51,102,26,255],transparent:[6,19,19,255],cut:[0,0,0,255],replace:[26,51,77,255],
  variant:[26,102,51,255],light:[26,51,102,255],backdrop:[70,51,77,255],
  emission:[96,102,153,255],fragment:[26,51,77,255],lit:[102,26,89,255],lighting:[38,32,64,255],
},{measure:"surface",reference:"WebGPURenderer",print,tolerance:1});
await compareScenes("material-hooks",{
  standard:[51,27,102,255],physical:[77,57,102,255],fresnel:[90,27,207,255],phong:[204,38,26,255],
  standardLit:[37,25,11,255],standardGraph:[37,25,11,255],physicalLit:[61,37,29,255],
  physicalGraph:[61,37,29,255],phongLit:[49,26,16,255],phongGraph:[49,26,16,255],
},{measure:"specular",reference:"WebGPURenderer",print,tolerance:1});
await compareScenes("material-hooks",{
  depthAnchors:[13,12,1,1],depth:[0,1,1,0],distanceAnchors:[13,12,1,1],distance:[0,1,1,0],
},{measure:"depthHooks",print,tolerance:0});
await compareScenes("material-hooks",{shadow:[1,1,0,0]},{measure:"shadowHooks",print,tolerance:0});
await compareScenes("material-hooks",{
  first:[4,4],still:[0,0],programs:[1,1,1,1,1,1,1,1],live:[0,0,255,0,0,255,0,0,255,0,0,255],
  replaced:[255,0,0,255,0,0,255,0,0,255,0,0],reused:[0],edited:[0,128,0,0,128,0,0,128,0,0,128,0],
  rebuilt:[4,4],settled:[0],
},{measure:"variants",print,tolerance:1});
await compareScenes("material-hooks",{
  still:[0,0],mask:[128,128,128],changed:[1,0],changedMask:[64,64,64],edited:[1,0],color:[0,0,255],
},{measure:"graphVariants",reference:false,print,tolerance:1});
await compareScenes("material-hooks",{
  atlas:[113,62,24,255],dropped:[128,128,128,255],mixed:[129,109,92,255],
},{measure:"chunkHooks",print,tolerance:2});
await compareScenes("material-hooks",{corner:[55,199,51,255],center:[135,120,0,255]},{measure:"cubeVertex",print,tolerance:2});
await compareScenes("material-hooks",{
  map:[102,26,41,255],helper:[51,204,128,255],plain:[8,34,81,255],lit:[190,133,231,255],
},{measure:"mapNames",print,tolerance:2});
await compareScenes("material-hooks",{
  basic:[128,0,128,255],standard:[128,0,128,255],
},{measure:"hookDefines",print,tolerance:1});
await compareScenes("material-hooks",{
  cut:[0,0,0,255],dither:[31,17,51,255],opaque:[36,74,48,255],tilted:[77,46,30,255],steady:[79,50,37,255],
  steadyFlat:[79,50,37,255],sunOnly:[35,27,26,255],ambientOnly:[104,52,37,255],gathered:[106,71,55,255],
  gatheredLambert:[67,38,18,255],coat:[81,52,36,255],reflected:[101,104,110,255],
},{measure:"fragmentAnchors",print,tolerance:2});
await compareScenes("material-hooks",{
  bind:[80,80,127],began:[80,80,127],skinned:[239,80,127],normal:[127,127,223],weights:[255,64,64],rigid:[127,127,127],
  morphBegan:[175,80,127],morphed:[255,80,127],moved:[6,0,13,7],movedDepth:[6,0,13,7],
},{measure:"vertexAnchors",print,tolerance:1});
await compareScenes("material-hooks",{
  lambert:[122,86,48,255],phong:[122,86,48,255],toon:[0,0,0,255],basic:[204,229,255,255],
  standard:[123,87,48,255],added:[155,123,89,255],removed:[0,0,0,255],
},{measure:"litByEnvironment",print,tolerance:1});

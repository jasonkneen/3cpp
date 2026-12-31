import { compareScenes } from "./gpu-reference.mjs";
const print=!!process.env.PRINT_SHADOW_PIXELS;
const block=[0,0,0],open=[115,92,69],dim=[77,77,77];
const lights={};
for (const prefix of ["spot","point"])
  for (const [key,value] of Object.entries({Raw:block,Strength:dim,Selected:block,Open:open,
    Bias:open,Closed:block,PCF:block,SoftOpen:open})) lights[prefix+key]=value;
await compareScenes("local-shadow",{
  ...lights,independent:[113,91,68],red:[115,0,0],blue:[0,91,68],both:[115,91,68],
},{print,reference:"WebGPURenderer"});
const faces={};
for (const axis of ["x","y","z"]) for (const sign of [1,-1]) {
  faces[axis+sign+"In"]=block;
  faces[axis+sign+"Out"]=[255,255,255];
}
await compareScenes("local-shadow",faces,{measure:"faces",print,reference:"WebGPURenderer"});
const red=[255,0,0],both=[255,255,0];
await compareScenes("local-shadow",{
  initial:block,spotOnly:red,both,frozen:both,pointOnly:red,global:red,reset:block,idle:block,detached:both,
},{measure:"cache",reference:false,print});

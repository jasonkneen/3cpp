import {compareScenes} from "./gpu-reference.mjs";

const data={
  initial:[25,26,27,28,29,30,31,32,45,46,47,48,49,50,51,52],updated:[77,77,77,77],identity:[1,1],
  slice:[17,18,19,20,21,22,23,24],array:[25,26,27,28,29,30,31,32],
  hdr:[-.75,2,.25,1,.5,-.5,2,0],defaults:[1,1,1],rendered:[255,0,0,255],released:[0,0,0,0],
};
const options={reference:"WebGPURenderer",compute:true,print:!!process.env.PRINT_BUFFER,tolerance:0};
await compareScenes("backend-textures",{...data,sampler:[1,1,1,1,1,1]},options);
await compareScenes("backend-textures",data,{...options,measure:"gl",webgpuOnly:true});
const shared={before:[255,0,0,255],after:[0,255,255,255],unchanged:[0,255,0,255],
  shared:[1,0,1],mip:[0,255,255,255],disposed:[0,0,0,3]};
for (const measure of ["sample","sampleGL"])
  await compareScenes("backend-textures",shared,{...options,measure,reference:false,webgpuOnly:measure==="sampleGL"});

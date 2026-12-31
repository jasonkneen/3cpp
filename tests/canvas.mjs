import { compareScenes } from "./gpu-reference.mjs";
const options={reference:"WebGPURenderer",print:!!process.env.PRINT_CANVAS,tolerance:0};
await compareScenes("canvas",{
  ordinary:[255,0,0],reordered:[0,0,255],restore:[255,0,0],
},options);
const red=[255,0,0,255,0,0],left=[0,255,0,0,0,0];
await compareScenes("canvas",{
  red,size:[2,16,16,32,32,0,0,16,16,0,0,8,16,1],split:left,initialPreserved:red,
  restored:[1,0,0,0,48,48],blue:[0,0,255,0,0,255],alternatePreserved:left,
  resize:[255,0,255,255,0,255],device:[1,1,36,1,3],disposed:[255,255,0,255,255,0],lifetime:[1,1,1,1],
},{...options,measure:"canvases",webgpuOnly:true});

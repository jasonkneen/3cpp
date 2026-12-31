import { compareScenes } from "./gpu-reference.mjs";

const red=[255,0,0],blue=[0,0,255],green=[0,255,0];
const options={print:!!process.env.PRINT_CLEAR,tolerance:0,reference:"WebGPURenderer"};
await compareScenes("clear",{
  defaults:[1,0],complete:[...red,...red],depth:[...blue,...blue],stencil:[...green,...green],
  automatic:[...red,...red],changed:[7,247],
},options);
for (const measure of ["scissored","msaa"]) await compareScenes("clear",{
  split:[...red,...green],depth:[...blue,...green],stencil:[255,0,255,...green],reset:[1,0],restore:[0,255],
},{...options,measure,reference:false});

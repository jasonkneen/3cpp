import { compareScenes } from "./gpu-reference.mjs";
const w=[255,255,255],k=[0,0,0],orange=[255,64,0],blue=[0,128,255];
await compareScenes("outline",{
  base:[w,orange,k,k,k,orange,w].flat(),
  update:[blue,blue,k,k,blue,blue,w].flat(),
  resize:[blue,blue,k,blue,blue].flat(),
  excluded:[w,w,k,w].flat(),classic:[blue,blue,k,blue].flat(),
  moved:[w,blue,blue,k,k,blue,w].flat(),replaced:[blue,k,k,blue,w].flat(),
},{print:!!process.env.PRINT_TSL_PIXELS,reference:"WebGPURenderer"});

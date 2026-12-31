import { compareScenes } from "./gpu-reference.mjs";
await compareScenes("drawing",{
  standard:[1,1],parent:[255,0,0],nested:[0,255,0],bounds:[255,0,0],
  prepared:[1,1,1],custom:[0,0,255],calls:[2,3,4,5,6],restored:[255,0,0],
},{reference:"WebGPURenderer",tolerance:0,print:!!process.env.PRINT_TSL_PIXELS});

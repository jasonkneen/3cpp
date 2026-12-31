import {compareScenes} from "./gpu-reference.mjs";
const guard=[0,0,0,0];
const rotated=[0,20,0,16,16,12,0,16,4,14,4,16];
await compareScenes("skin-compute",{
  bind:[0,16,0,16,16,0,0,16,16,16,4,16,...guard],
  translated:[0,20,0,16,24,4,0,16,22,20,4,16,...guard],
  rotated:[...rotated,...guard],assigned:rotated,host:[1],
},{reference:"WebGPURenderer",compute:true,tolerance:0,print:!!process.env.PRINT_SKIN});

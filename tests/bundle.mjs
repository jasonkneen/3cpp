import { compareScenes } from "./gpu-reference.mjs";
const options={reference:"WebGPURenderer",print:!!process.env.PRINT_TSL_PIXELS,tolerance:0};
await compareScenes("bundle",{
  flags:[1,1,1,0],first:[255,0,0,0,255,0],replay:[255,0,0,0,255,0],ignored:[0],
  swap:[0,255,0,255,0,0],version:[1],removed:[0,255,0,0,0,0],updated:[0,255,0,0,0,255],
},options);
await compareScenes("bundle",{
  first:[255,0,0,0,255,0],created:[1,1,0,2],tint:[0,0,255,0,255,0],
  moved:[0,255,0,0,0,255],reused:[1,3,0,2],invalidated:[2,4,0,4],
  split:[0,255,0,0,0,255],splitCalls:[4,6,1,6],splitReplay:[4,8,2,6],
  geometry:[5,10,3,7],dynamic:[5,10,6,7],saved:[1,0,2,1],
},{...options,measure:"replay",reference:false,webgpuOnly:true});
await compareScenes("bundle",{
  record:[1,256,1,0,255,0,0],replay:[1,256,2,0,255,0,0],
  texture:[2,512,3,0,0,255,0],rebind:[2,512,4,0,0,255,0],stencil:[2,512,4,0,0,255,0],
},{...options,measure:"bulk",reference:false,webgpuOnly:true});

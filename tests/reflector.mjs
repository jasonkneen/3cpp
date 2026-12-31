import { compareScenes } from "./gpu-reference.mjs";
const red=[255,0,0],green=[0,255,0],sky=[10,25,51];
await compareScenes("reflector",{
  reflected:[...red,...sky,...green],resized:[...red,...sky,...green],moving:[...red,...green,...sky],
  sample:[...sky,...green,...red],mip:[...red,...green,...sky],depth:[194,194,194,194,194,194,255,255,255],
  translated:[...green,...sky,...sky],full:[...red,...green,...sky],
},{print:!!process.env.PRINT_TSL_PIXELS,reference:"WebGPURenderer"});
await compareScenes("reflector",{
  first:red,second:green,again:red,back:[0,0,0],front:red,recovered:red,
},{measure:"state",reference:false,print:!!process.env.PRINT_TSL_PIXELS});

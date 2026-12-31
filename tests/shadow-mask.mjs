import { compareScenes } from "./gpu-reference.mjs";
await compareScenes("shadow-mask",{
  single:[128,128,128],pair:[64,64,64],opacity:[159,159,159],color:[179,102,140],
  selected:[204,153,178],open:[255,255,255],blur:[96,96,96],solid:[0,0,0],clear:[255,255,255],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_SHADOW_PIXELS});

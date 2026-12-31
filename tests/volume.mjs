import { compareScenes } from "./gpu-reference.mjs";
await compareScenes("volume",{
  flags:[1,1,25,1,1,0,0,1],outside:[101,57,30],one:[128,64,32],many:[102,57,30],
  density:[60,18,30],jitter:[55,18,30],emission:[77,38,78],unlit:[26,20,51],
  attenuated:[67,32,69],reverse:[22,7,32],depth:[38,19,10],distant:[0,0,0],spot:[94,24,6],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_TSL_PIXELS,tolerance:1});

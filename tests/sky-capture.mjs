import {compareScenes} from "./gpu-reference.mjs";
await compareScenes("sky-capture",{
  defaultVertex:[64,128,255,255], defaultVertexState:[1,4,1],
  defaultFragment:[255,0,0,255], defaultFragmentState:[1,4,1],
},{reference:false,tolerance:0,print:!!process.env.PRINT_SKY});

import {compareScenes} from "./gpu-reference.mjs";
const print=!!process.env.PRINT_INDEX;
await compareScenes("index",{
  color:[64,128,0,255,191,255],recolor:[191,64,0,255,191,255],
  range:[0,0,0,0,0,0],stable:[0,0,0],
},{reference:"WebGPURenderer",print,tolerance:1});
await compareScenes("index",{
  reversed:[0,255,64,255,0,191],split:[0,255,64,255,0,191],hidden:[0,0,64,0,0,0],
  reordered:[0,0,128,255,255,191],colors:[255,64,0,153,179,204],
},{measure:"batch",reference:false,print,tolerance:1});

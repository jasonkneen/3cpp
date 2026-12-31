import {compareScenes} from "./gpu-reference.mjs";

const options={webgpuOnly:true,reference:"WebGPURenderer",tolerance:0};
await compareScenes("gl-compute",{
  first:[4,9,14,19,24],second:[2,5.5,9,12.5,16],unchanged:[2,4,6,8,10],error:[0],
},options);
await compareScenes("gl-compute",{
  direct:[51,153,0,255],indexed:[51,204,153,255],indexed2:[204,204,153,255],
  direct2:[204,153,0,255],gpu:[4000000000,4000000001,4000000002,4000000003,4000000004],
  host:[0,0],state:[0,0],
},{...options,reference:false,measure:"streams"});

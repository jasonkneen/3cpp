import {compareScenes} from "./gpu-reference.mjs";
const red=[255,0,0],green=[0,255,0],blue=[0,0,255],black=[0,0,0];
await compareScenes("renderer-state",{
  reset:[1,1,1,1,1,1,1,0,1,1,1,1,1,1,1,1],
  restore:[1,3,1,1,1,1,1,1,1,1,1,0,0,0,0,0,0,1],
  both:[...red,...green],transparent:[...black,...green],
  neither:[...black,...black],opaque:[...red,...black],
  substitution:[...blue,...black],ordered:[...green,...black],
  reverse:[...red,...black],reverseTransparent:[...red,...black],unsorted:[...green,...black],
  hooks:[9,9,2,1,1],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_STATE,tolerance:0});

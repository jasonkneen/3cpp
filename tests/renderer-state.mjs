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

await compareScenes("renderer-state",{
  before:[0,0,0],enabled:[1,1,1],disabled:[0,0,0],unrelated:[1,0],
  initial:[0,128,0],precise:[128,128,0],restored:[0,128,0],normal:[128,128,255],
},{measure:"precision",compute:true,reference:"WebGPURenderer",print:!!process.env.PRINT_STATE,tolerance:1});

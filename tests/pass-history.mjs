import {compareScenes} from "./gpu-reference.mjs";
const start=[1,1,1,1,1,1,1],other=[1,1,0,0,1,1,1];
await compareScenes("pass-history",{
  untouched:start,swapped:other,first:other,second:start,third:other,fourth:start,
  secondPixels:[102,255,51,255],thirdPixels:[153,255,102,255],fourthPixels:[204,255,153,255],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_PASS,tolerance:0});
await compareScenes("pass-history",{state:[1,2,4,0,0]},
  {measure:"resources",reference:false,print:!!process.env.PRINT_PASS,tolerance:0});

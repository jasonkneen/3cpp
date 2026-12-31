import { compareScenes } from "./gpu-reference.mjs";
const options={reference:"WebGPURenderer",print:!!process.env.PRINT_TSL_PIXELS,tolerance:0};
await compareScenes("library",{
  simple:[0,6,1],standard:[13,6],maps:Array(13).fill(1),tones:Array(6).fill(1),
  registered:[51,102,153],changed:[204,102,153],node:[77,51,26],untouched:[64,128,191],
},options);
await compareScenes("library",{
  full:[191,128,64],half:[96,64,32],skip:[64,128,191],
},{...options,measure:"output"});
// The reference renderer snapshots custom scalar values at initial conversion.
// Exercise 3cpp's live transfer and cache cleanup against independent known values.
await compareScenes("library",{
  initial:[51,102,153],changed:[204,102,153],reused:[128,102,153],disposed:[1,2],
},{...options,measure:"updates",reference:false});

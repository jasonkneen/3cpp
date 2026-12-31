import {compareScenes} from "./gpu-reference.mjs";
const green=[0,255,0,0,255,0],red=[255,0,0,255,0,0],gray=v=>Array(6).fill(v);
await compareScenes("displacement",{
  raised:green,shift:red,bias:green,scale:red,shared:red,depth:gray(191),flat:gray(128),
  subpixel:gray(143),cutout:[0,0,0,143,143,143],moveMask:gray(143),
  diffuseAlpha:gray(0),moveAlpha:[143,143,143,0,0,0],
},{print:!!process.env.PRINT_DISPLACEMENT,tolerance:1});
const k=[0,0,0],w=[255,255,255],all=[...w,...w,...w];
await compareScenes("displacement",{
  initial:[...w,...w,...k],moved:[...k,...w,...w],cutout:all,filled:[...k,...w,...w],
  position:[...w,...k,...w],maskNode:all,shadowOverride:[...k,...w,...w],colorAlpha:all,
},{measure:"shadows",reference:"WebGPURenderer",print:!!process.env.PRINT_DISPLACEMENT,tolerance:1});
await compareScenes("displacement",{
  initial:[...w,...w,...k],moved:[...k,...w,...w],cutout:all,filled:[...k,...w,...w],
},{measure:"classic",print:!!process.env.PRINT_DISPLACEMENT,tolerance:1});
await compareScenes("displacement",{
  coverage:[204,204,204],override:[102,102,102],node:[51,102,153],
},{measure:"channels",reference:"WebGPURenderer",print:!!process.env.PRINT_DISPLACEMENT,tolerance:1});

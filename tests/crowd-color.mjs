import {compareScenes} from "./gpu-reference.mjs";
const white=Array(8).fill(255), changed=[255,0,64,255,64,128,0,255];
await compareScenes("crowd-color",{
  initial:white,instanced:[255,0,64,255,0,128,255,255],changed,chunks:changed,
  rgba:[64,0,0,255,16,64,0,255],rgb:[255,0,16,255,64,64,0,255],
  hooks:[64,0,255,255,0,128,64,255],reset:white,
},{tolerance:1,print:!!process.env.PRINT_CROWD});

const first=[255,0,32,0,0,0,0,0,0,0,128,64];
await compareScenes("crowd-color",{
  first,next:[0,0,0,0,128,64,255,0,32,0,0,0],again:first,
},{measure:"animated",tolerance:1,print:!!process.env.PRINT_CROWD});

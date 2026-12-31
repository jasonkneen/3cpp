import {compareScenes} from "./gpu-reference.mjs";
const red = [255,0,0,255];
await compareScenes("resident",{
  initial:red, empty:red, nullData:red, clone:red, noImage:red, afterDispose:red,
  resident:[1,1], replaced:[0,255,0,255], released:[2,2,0], blank:[0,0,255,255],
},{reference:false,tolerance:0,print:!!process.env.PRINT_RESIDENT});

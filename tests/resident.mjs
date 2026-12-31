import {compareScenes} from "./gpu-reference.mjs";
const red = [255,0,0,255];
await compareScenes("resident",{
  initial:red, empty:red, nullData:red, clone:red, noImage:red, afterDispose:red,
  bound:[0,255,0,255],sibling:red,newPose:[0,255,0,255],latest:[0,255,0,255],original:[0,255,0,255],shares:[2,0],
  retainedFirst:red,retainedClone:red,latePose:[0,0,255,255],lateOriginal:[0,0,255,255],
  lateSurvivor:[0,0,255,255],lateUploads:[2,0],
  arrived:red,fromBlank:red,fromBlankSurvivor:red,preallocated:[1,0],
  clamped:red,repeated:red,views:[2,0],
  resident:[1,1], replaced:[0,255,0,255], released:[2,2,0], blank:[0,0,255,255],
},{reference:false,tolerance:0,print:!!process.env.PRINT_RESIDENT});

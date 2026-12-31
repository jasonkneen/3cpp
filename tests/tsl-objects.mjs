import {compareScenes} from "./gpu-reference.mjs";
const print = !!process.env.PRINT_OBJECTS;
await compareScenes("tsl-objects",{
  position:[82,110,128],scale:[116,166,149],direction:[199,128,233],view:[82,110,128],
  world:[124,161,126],radii:[144,144,82],model:[51,51,97],modelView:[77,138,255],
  positionEdit:[89,82,74],scaleEdit:[199,133,182],directionEdit:[78,128,245],viewEdit:[89,82,138],
  worldEdit:[135,122,124],radiiEdit:[173,202,143],modelEdit:[51,51,74],modelViewEdit:[38,145,255],
  light:[48,82,207],target:[31,15,51],lightView:[48,82,112],axis:[141,177,244],
  projection:[130,130,0],camera:[128,128,0],cameraNormal:[158,153,191],projected:[243,124,163],
  lightEdit:[77,153,51],targetEdit:[102,26,128],lightViewEdit:[90,146,143],axisEdit:[116,237,63],
  projectionEdit:[128,116,0],cameraEdit:[128,128,0],cameraNormalEdit:[158,153,191],projectedEdit:[243,124,163],
},{reference:"WebGPURenderer",print,tolerance:1});
await compareScenes("tsl-objects",{left:[64,128,38],right:[191,191,29],draws:[1],eye0:[0,0,128],eye1:[255,128,128]},
  {measure:"instances",reference:false,tolerance:0,print});
await compareScenes("tsl-objects",{
  behind:[0,0,0,0,0],facing:[0,255,255,255,0],shifted:[0,0,0,255,255],turn:[0,255,255,255,0],
},{measure:"billboards",reference:"WebGPURenderer",print,tolerance:0});

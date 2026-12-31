import {compareScenes} from "./gpu-reference.mjs";
const print=!!process.env.PRINT_POINT;
const white=[255,255,255], black=[0,0,0], green=[0,255,0];
await compareScenes("point",{
  near:[32],far:[16],ortho:[4],fixed:[4],mapped:[32],shifted:[32],masked:[16],retina:[16],
  mapTL:[0,0,255],mapTR:[255,255,0],mapBL:[255,0,0],mapBR:green,
  shiftTL:green,shiftTR:green,shiftBL:green,shiftBR:green,
  maskTL:black,maskTR:white,maskBL:black,maskBR:white,
},{print,tolerance:1});
await compareScenes("point",{
  node:[32],smaller:[16],uvTL:[68,187,0],uvTR:[195,187,0],uvBL:[68,60,0],uvBR:[195,60,0],
},{print,measure:"nodePoints",reference:false,tolerance:1});

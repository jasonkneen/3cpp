import {compareScenes} from "./gpu-reference.mjs";
const print=!!process.env.PRINT_POINT;
const white=[255,255,255], black=[0,0,0], green=[0,255,0];
await compareScenes("point",{
  near:[32],far:[16],ortho:[4],fixed:[4],mapped:[32],shifted:[32],masked:[16],retina:[16],
  mapTL:[0,0,255],mapTR:[255,255,0],mapBL:[255,0,0],mapBR:green,
  shiftTL:green,shiftTR:green,shiftBL:green,shiftBR:green,
  maskTL:black,maskTR:white,maskBL:black,maskBR:white,
},{print,tolerance:1});
for (const measure of ["nodePoints","indexedPoints"]) {
  const id=measure==="nodePoints" ? 0 : 128;
  await compareScenes("point",{
    node:[32],smaller:[16],uvTL:[68,187,id],uvTR:[195,187,id],uvBL:[68,60,id],uvBR:[195,60,id],
  },{print,measure,reference:false,tolerance:1});
}
await compareScenes("point",{
  bothBL:[64,0,0],bothBR:[191,255,0],bothTL:[64,0,255],bothTR:[191,255,255],
  rightBL:black,rightBR:[191,255,0],rightTL:black,rightTR:[191,255,255],
  updateBL:black,updateBR:[128,255,0],updateTL:black,updateTR:[128,255,255],
},{print,measure:"streams",reference:false,tolerance:1});

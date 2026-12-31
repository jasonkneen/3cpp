import {compareScenes} from "./gpu-reference.mjs";
const options={reference:"WebGPURenderer",tolerance:1,print:!!process.env.PRINT_DEFORM};
const k=[0,0,0],l=[255,64,128],r=[0,128,255],h=[191,128,32];
await compareScenes("deform",{
  manual:[k,l,k,k,r,r,r].flat(),edited:[k,k,l,k,h,h,h].flat(),
  coordinates:[98,131,255,193,130,255],
},{...options,measure:"manual"});
const twice=[k,[66,131,255],k,k,k,[193,131,255],k].flat();
await compareScenes("deform",{
  automatic:[98,131,255,161,131,255],explicit:twice,batch:twice,
},{...options,measure:"copies"});
const initial=[k,[191,159,255],k,k].flat();
await compareScenes("deform",{
  absolute:initial,absoluteAgain:[k,[223,174,255],[223,174,255],k].flat(),
  relative:initial,relativeAgain:[k,k,[255,189,255],[255,189,255]].flat(),
  joint:[k,[191,128,255],k].flat(),jointAgain:[k,k,[255,128,255]].flat(),
  moveJoint:[[64,128,255],k,k].flat(),
},{...options,measure:"poses"});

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

import { compareScenes } from "./gpu-reference.mjs";

const options={print:!!process.env.PRINT_COPY,tolerance:0};
const first=[20,21,22,23],last=[56,57,58,59],black=[0,0,0,255];
await compareScenes("texture-copy",{
  first,last,border:black,cpu:[20,0,0],fromTarget:first,endTarget:last,roundTrip:last,
  unchanged:[0,0,0,0],bound:[1],
},{...options,reference:"WebGPURenderer"});

const red=[255,0,0,255],green=[0,255,0,255],blue=[0,0,255,255],cyan=[0,255,255,255];
await compareScenes("texture-copy",{
  preserved:[1,2],array:green,arrayOutside:blue,volume:red,cube:green,
  mrt:red,mip:red,kept:blue,samples:cyan,generated:cyan,invalid:[1,1,1,1,1,1],
},{...options,measure:"subresources",reference:false});
await compareScenes("texture-copy",{
  float:red,floatGreater:green,uint:red,uintGreater:green,
},{...options,measure:"depth",reference:false});

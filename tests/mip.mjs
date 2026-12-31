import {compareScenes} from "./gpu-reference.mjs";
const red=[255,0,0],green=[0,255,0],blue=[0,0,255],purple=[255,0,255],yellow=[255,255,0],cyan=[0,255,255];
await compareScenes("mip",{
  base:red,level1:green,level2:blue,last:purple,restored:[4,1],
  past:[1],fraction:[1],canvas:[1],crop:[1],lod0:red,lod1:green,lod2:blue,copied:blue,
  screen:[128,64,128],face3:green,face4:blue,faceBase:red,face:[4,1],cameraRestore:[4,1],
  capture:purple,afterCapture:blue,arrayBase:blue,array3:yellow,array1:red,
  slice:[1],volumeBase:cyan,volume1:yellow,volume2:red,
  mrtClear:[0,0,0],mrt0:green,mrt1:red,mrtBase:purple,disposed:[1,0],resized:cyan,
},{reference:false,glExpected:{mrtClear:purple},print:!!process.env.PRINT_MIP,tolerance:1});
const generated={};
for (const samples of [0,4]) for (const phase of [0,1]) for (const x of [2,13])
  generated["frame"+samples+"_"+phase+"_"+x]=phase ? [128,255,0] : [128,0,128];
await compareScenes("mip",generated,{measure:"generated",print:!!process.env.PRINT_MIP,tolerance:1});
await compareScenes("mip",{
  volume10:[128,128,0],volume11:[128,128,255],volume20:[128,128,128],
  array10:red,array11:green,array20:red,
},{measure:"generatedLayers",reference:false,print:!!process.env.PRINT_MIP,tolerance:1});

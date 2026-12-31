import {compareScenes} from "./gpu-reference.mjs";
const red=[255,0,0],green=[0,255,0],clear=[0,0,0,0],left=[0,1,0,0],right=[0,0,1,0];
const expected={
  initial:clear,left,leftPixel:red,right,rightPixel:green,removed:clear,removedPixel:green,
  untested:clear,untestedPixel:green,second:right,secondPixel:green,grouped:clear,groupedPixel:green,disabled:clear,
};
for (const measure of ["measure","msaa","fallback"])
  await compareScenes("occlusion",expected,{reference:false,measure,
    webgpuOnly:measure==="fallback",tolerance:0,print:!!process.env.PRINT_OCC});

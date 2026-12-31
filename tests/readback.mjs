import { compareScenes } from "./gpu-reference.mjs";
const options={compute:true,tolerance:0,print:!!process.env.PRINT_COMPUTE};
await compareScenes("readback",{
  initial:[0,0],full:[3,8,13,18,23,28,33,38],mapped:[1,1,1,64],rejected:[2],
  released:[1,0,1,1,64],range:[8,13,18],plain:[1,23,28,33,38,123],
  tail:[28,33,38],disposed:[1,0,1,0,0],
},{...options,reference:"WebGPURenderer"});
await compareScenes("readback",{
  errors:[2,0],split:[2,3,4,5,6,7,8,9],concurrent:[12283,12284,12285,12286,12287,12288,12289,12290,0,1,2,1],
  empty:[0,1],reused:[1],cleanup:[0,1,0],
},{...options,measure:"compact",reference:false});
await compareScenes("readback",{
  vectors:[1,2,42,43,5,6,7,8,9,10,11,98,99,14,15],scalars:[100,101,202,203,104],
  cleared:[0,0],rejected:[1],retry:[1,2,3,4,5,6,7,8,9,10,11,12,13,14,77],
},{...options,measure:"updateRanges",reference:false});

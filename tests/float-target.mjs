import {compareScenes} from "./gpu-reference.mjs";
const float=[3+1/8192,-.25,.125,1],half=[0x4200,0xb400,0x3000,0x3c00];
await compareScenes("float-target",{
  float:[1,24,...float,...float],half:[1,24,...half,...half],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_BUFFER,tolerance:0});

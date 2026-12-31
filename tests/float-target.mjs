import {compareScenes} from "./gpu-reference.mjs";
const float=[3+1/8192,-.25,.125,1],half=[0x4200,0xb400,0x3000,0x3c00];
await compareScenes("float-target",{
  float:[1,24,...float,...float],half:[1,24,...half,...half],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_BUFFER,tolerance:0});
await compareScenes("float-target",{
  read:[128,128,64,64],shown:[128,0,0,64,0,0],depth:[1,0],mips:[96],copied:[128,64],
},{measure:"red",tolerance:1});

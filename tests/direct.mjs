import { compareScenes } from "./gpu-reference.mjs";

await compareScenes("direct",{
  flags:[1,1,1],identity:[64,128,191,153,102,51],swap:[96,64,32,26,51,77],
  live:[191,128,64,229,77,26],material:[179,128,77,229,77,26],
  background:[179,128,77,178,128,77],srgb:[218,188,149,243,149,89],
  raw:[179,128,77,229,77,26],restored:[77,128,179,26,77,229],
  intermediate:[0],offscreen:[77,128,179],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_TSL_PIXELS,tolerance:1});

await compareScenes("direct",{
  log:[1,2,3,1,2,3,1,2,3,1,2,3,1,3],
  values:[1,32,64,96,1,64,128,191,2,64,128,191],
  offscreen:[51,102,153],restored:[1,1,64,128,191],
},{measure:"lifecycle",reference:false,print:!!process.env.PRINT_TSL_PIXELS,tolerance:0});

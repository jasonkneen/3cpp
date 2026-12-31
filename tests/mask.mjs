import { compareScenes } from "./gpu-reference.mjs";

const left = [0,255,0,255,0,0];
await compareScenes("mask",{
  shader:left,inverse:[255,0,0,0,255,0],off:[0,255,0,0,255,0],
  twice:[0,0,255,255,0,0],last:left,unlocked:[0,0,255,0,255,0],mixed:left,
  native:[128,0,0,64,0,0],nativeInverse:[64,0,0,128,0,0],
  bloom:[255,0,0,64,0,0],clear:[0,0,255,0,0,255],restored:[64,0,0,64,0,0],
},{reference:false,print:process.env.PRINT_MASK_PIXELS});

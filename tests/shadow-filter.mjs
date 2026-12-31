import { compareScenes } from "./gpu-reference.mjs";
const print=!!process.env.PRINT_SHADOW_PIXELS;
await compareScenes("shadow-filter",{
  hard:[0,0,255],front:[255,255,255],pcf:[51,153,255],hardPCF:[0,255,255],
  moments:[252,125,255],far:[0,0,24],near:[255,255,255],
},{print,reference:"WebGPURenderer"});
// The six authored faces hold known depth values. File cube X is flipped.
await compareScenes("shadow-filter",{
  axis:[255,255,0],opposite:[0,0,255],filtered:[255,255,0],far:[0,0,0],bias:[255,255,255],
},{measure:"cube",print,reference:false});

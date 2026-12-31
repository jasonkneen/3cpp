import { compareScenes } from "./gpu-reference.mjs";

const all = [255,255,255,255], right = [0,255,0,255], top = [255,255,0,0];
const union = [0,255,0,0], intersection = [255,255,0,255];
const print = process.env.PRINT_CLIP_PIXELS;
await compareScenes("clipping",{
  off:all,local:right,changed:[0,0,0,0],union,intersection,mixed:[255,0,0,0],
  global:[255,0,255,0],translated:all,perspective:right,shader:top,
  noOverride:right,override:all,wholeShadow:[128,128,128,128],
  clippedShadow:[255,128,255,128],callbacks:[100,100,100],backShadow:all,
},{print});
await compareScenes("clipping",{nested:union,disabled:right,intersection,sibling:all},
  {measure:"groups",reference:"WebGPURenderer",print});

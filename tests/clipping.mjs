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
if (process.env.REQUIRE_CLIP) {
  const distances={hardware:[1]};
  for (const n of [1,2,4,5,8,9,3,0])
    distances["planes"+n]=[...(!n ? all : n===1 ? right : union),n>8 ? 0 : n];
  distances.mixed=[...union,1];
  await compareScenes("clipping",distances,{measure:"distances",reference:false,tolerance:0,print});
}
await compareScenes("clipping",{
  automatic:union,explicit:union,alpha:intersection,edge:[255,255,0,128],vertex:right,moved:[0,0,0,0],
},{measure:"nodes",reference:"WebGPURenderer",print});

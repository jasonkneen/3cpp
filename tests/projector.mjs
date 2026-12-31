import { compareScenes } from "./gpu-reference.mjs";
const print=!!process.env.PRINT_LIGHT_PIXELS;
await compareScenes("projector",{
  spot:[72,36,57],map:[15,73,23],classic:[15,73,23],function:[86,35,54],selected:[86,35,54],
  profile:[42,34,25],twist:[25,20,15],tilt:[22,18,13],wide:[24,33,51],square:[0,0,0],
  edge:[4,10,15],sharp:[15,35,55],behind:[0,0,0],clone:[38,36,57],graph:[38,36,57],
},{reference:"WebGPURenderer",print});
await compareScenes("projector",{
  dim:[15,12,9],bright:[60,48,36],cutoff:[0,0,0],
},{measure:"updates",reference:false,print,tolerance:1});

import { compareScenes } from "./gpu-reference.mjs";
const print=!!process.env.PRINT_SHADOW_PIXELS;
await compareScenes("shadow-graph",{
  raw:[0,0,0],strength:[102,102,102],offset:[255,255,255],override:[64,64,64],selected:[0,0,0],
  open:[114,91,68],context:[46,36,27],other:[114,91,68],bias:[114,91,68],closed:[0,0,0],
  fill:[32,26,19],off:[146,117,88],soft:[32,26,19],softOpen:[146,117,88],
},{print,reference:"WebGPURenderer"});
await compareScenes("shadow-graph",{
  outside:[0,0,0],frozen:[0,0,0],refresh:[255,255,255],filter:[29,23,17],
  replacement:[86,68,51],skip:[114,91,68],disabled:[114,91,68],enabled:[0,0,0],
},{print,measure:"passState",reference:false});

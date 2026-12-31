import { compareScenes } from "./gpu-reference.mjs";
const pair = [255,0,0,0,255,0], left = [255,0,0,0,0,0];
await compareScenes("batched",{
  colors:pair, hidden:[0,0,0,0,255,0], twoRanges:pair, replacement:left, culled:left,
  unculled:left, mirrored:pair, parent:[0,255,0,0,0,0], custom:pair,
  transparent:[64,128,0,0,0,0],singlePass:[64,128,0,0,0,0],many:pair,repeat:pair,
},{print:process.env.PRINT_BATCH_PIXELS});

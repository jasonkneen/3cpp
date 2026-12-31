import { compareScenes } from "./gpu-reference.mjs";
const pair = [255,0,0,0,255,0], left = [255,0,0,0,0,0];
const expected={
  colors:pair, hidden:[0,0,0,0,255,0], twoRanges:pair, replacement:left, culled:left,
  unculled:left, mirrored:pair, parent:[0,255,0,0,0,0], custom:pair,
  transparent:[64,128,0,0,0,0],singlePass:[64,128,0,0,0,0],many:pair,repeat:pair,
};
await compareScenes("batched",expected,{print:process.env.PRINT_BATCH_PIXELS});
const transparent=[85,171,0,0,0,0];
await compareScenes("batched",{...expected,transparent,singlePass:transparent},{
  measure:"defaultAlpha",reference:"WebGPURenderer",webgpuOnly:true,tolerance:0,
});

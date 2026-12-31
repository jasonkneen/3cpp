import { compareScenes } from "./gpu-reference.mjs";
const expected={
  directions:[255,0,0,0,255,0,0,0,255,255,255,0,255,0,255,0,255,255],
  layout:[256,256,128,64,32,16,8],
  hdr:Array(6).fill([255,128,64]).flat(), refresh:Array(6).fill([64,255,128]).flat(),
  cubemap:Array(18).fill(128),
  blur:Array(6).fill([32,96,64]).flat(),half:[191,191,191],float:[96,96,96],
};
await compareScenes("environment",expected,{print:!!process.env.PRINT_ENV_PIXELS});
await compareScenes("environment",expected,{measure:"asynchronous",reference:false,compute:true});

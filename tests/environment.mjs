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
const day={frontRough:[184,121,97],frontMetal:[228,127,52],upRough:[120,112,161],upMetal:[52,102,229]};
const blend={levels:[6],duskfrontRough:[79,49,53],duskfrontMetal:[95,51,33],duskupRough:[56,47,83],duskupMetal:[32,45,114]};
for (const [name,color] of Object.entries(day)) blend["day"+name]=blend["copy"+name]=color;
await compareScenes("environment",blend,{measure:"blended",tolerance:2});
await compareScenes("environment",{
  face0:[255,0,0],face1:[0,255,0],face2:[0,0,255],face3:[255,255,0],face4:[255,0,255],face5:[0,255,255],
},{measure:"facesUncleared"});

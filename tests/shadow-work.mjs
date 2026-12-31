import { compareScenes } from "./gpu-reference.mjs";
const options={reference:false,tolerance:0,print:!!process.env.PRINT_SHADOW_WORK};
await compareScenes("shadow-work",{still:[3],lamps:[3],hidden:[3]},{...options,measure:"walks"});
await compareScenes("shadow-work",{both:[3,3],hides:[3,1],stops:[3,1],removes:[3,1],back:[3,3],next:[3,3]},
  {...options,measure:"changes"});

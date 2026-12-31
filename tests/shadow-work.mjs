import { compareScenes } from "./gpu-reference.mjs";
const options={reference:false,tolerance:0,print:!!process.env.PRINT_SHADOW_WORK};
await compareScenes("shadow-work",{still:[2],lamps:[2],hidden:[2]},{...options,measure:"walks"});
await compareScenes("shadow-work",{both:[3,3],hides:[3,1],stops:[3,1],removes:[3,1],back:[3,3],next:[3,3]},
  {...options,measure:"changes"});
await compareScenes("shadow-work",{still:[0],version:[1],replaced:[1],swappedBack:[1],removed:[1],index:[1],wire:[1],after:[0]},
  {...options,measure:"uploads"});
await compareScenes("shadow-work",{
  proxy:[0,0,180,0,180],called:[1,1],kept:[180,0,180,0,180],moved:[180,180,180,0,180],parts:[1,1,0,0],
},{measure:"wraps",tolerance:1});
await compareScenes("shadow-work",{near:[0],far:[0],changes:[1],left:[1]},{...options,measure:"slices"});
// Worked out with Three's own CSM.
await compareScenes("shadow-work",{
  plain:[208.687,1,600,-55.977,80.629,-134.489,1,416.333,1,600,-67.528,109.555,-268.043,1],
  faded:[41.884,1,600,-31.832,57.281,-43.701,1,441.364,1,600,-82.175,109.815,-251.392,1],
  band:[0,64,128],sharp:[0,0,0],
},{...options,measure:"cascades",tolerance:1});

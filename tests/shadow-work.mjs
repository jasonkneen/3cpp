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
await compareScenes("shadow-work",{first:[1,0,180],bent:[1,180,0],turned:[1]},{measure:"poses",tolerance:1});

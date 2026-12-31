import {compareScenes} from "./gpu-reference.mjs";
const depth=[69,72,75,79,83,88,93,98,105,112,120,130,141,155,171,192];
await compareScenes("ambient-ground",{
  baked:[112,113,114,115,116,117,118,120,122,125,127,130,133,137,142,147],
  half:[181,181,182,182,183,183,184,185,185,187,187,189,190,192,194,197],
  depth,packed:depth,
  raw:[102,191,153,255],custom:[64,115,179,255],changed:[191,153,64,255],
},{tolerance:2,print:!!process.env.PRINT_GROUND});

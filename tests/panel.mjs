import { compareScenes } from "./gpu-reference.mjs";

await compareScenes("panel",{
  selected:[51,31,14],metal:[105,60,27],rough:[43,25,11],move:[49,28,12],resize:[30,17,8],
  rotate:[33,19,8],ignoreScale:[33,19,8],dimmer:[16,9,4],back:[0,0,0],coat:[19,11,6],
  pair:[43,32,73],classic:[56,40,83],mixed:[171,40,83],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_LIGHT_PIXELS});
await compareScenes("panel",{
  fog:[148,63,24],narrow:[102,40,15],rotated:[82,31,11],
},{measure:"volume",reference:"WebGPURenderer",tolerance:1,print:!!process.env.PRINT_LIGHT_PIXELS});

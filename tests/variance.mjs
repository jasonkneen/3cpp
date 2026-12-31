import { compareScenes } from "./gpu-reference.mjs";
const print=!!process.env.PRINT_SHADOW_PIXELS;
await compareScenes("variance",{
  sunInside:[0,0,0],sunNear:[21,17,13],sunEdge:[48,38,29],sunOut:[82,66,49],
  sunVertical:[71,57,42],sunCorner:[87,70,52],sunSharp:[114,91,68],sunWide:[88,70,53],
  sunResize:[85,68,51],sunCenter:[0,0,0],sunLit:[114,91,68],
  spotInside:[75,60,45],spotNear:[78,62,47],spotEdge:[80,64,48],spotOut:[82,66,49],
  spotVertical:[98,78,59],spotCorner:[92,74,55],spotSharp:[0,0,0],spotWide:[107,85,64],
  spotResize:[89,71,54],spotCenter:[23,18,14],spotLit:[114,92,69],
},{print,reference:"WebGPURenderer"});

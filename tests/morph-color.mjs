import {compareScenes} from "./gpu-reference.mjs";
const raw=[51,102,153],base=[26,51,77];
const common={
  absoluteBase:base,absoluteOne:[46,34,40],absoluteTwo:[37,32,32],
  relativeBase:base,relativeOne:[89,89,116],relativeTwo:[102,122,151],rgbBase:base,
};
const options={tolerance:1,print:!!process.env.PRINT_MORPH};
await compareScenes("morph-color",{
  ...common,absoluteNode:[134,83,115],absoluteRaw:raw,relativeNode:[255,159,255],
  relativeRaw:raw,rgbOne:[51,38,45],rgbTwo:[48,41,41],rgbNode:[134,83,191],rgbRaw:raw,
},{...options,reference:"WebGPURenderer"});
await compareScenes("morph-color",{
  ...common,rgbOne:[77,57,67],rgbTwo:[84,73,73],
},{...options,measure:"classic"});

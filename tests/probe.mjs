import { compareScenes } from "./gpu-reference.mjs";

const axes=[0,255,0,255,0,0,0,0,255,255,255,0,255,0,255,0,255,255];
const print=!!process.env.PRINT_PROBE_PIXELS;
await compareScenes("probe",{
  raw:axes,cube:axes,
  smooth:[15,240,23,240,15,23,15,15,240,240,240,15,240,15,232,15,240,232],
  rough:[58,197,87,197,58,87,58,58,197,197,197,58,197,58,168,58,197,168],
  eq:[32,128,224],sharp:[32,128,224],refresh:[255,255,255],restore:[255,0,255],prefiltered:axes,
},{reference:"WebGPURenderer",print});
await compareScenes("probe",{
  map:axes,converted:[32,128,224],context:[240,15,232],withoutSceneMap:[255,0,255],
  material:[255,0,0],scene:[255,0,0],paired:[143,64,239],
},{measure:"maps",reference:"WebGPURenderer",print});

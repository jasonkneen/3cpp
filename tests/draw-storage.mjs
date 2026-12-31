import { compareScenes } from "./gpu-reference.mjs";

// The same compute-written buffers are indexed in vertex and fragment
// shaders. None of the buffers are mapped to the CPU between dispatches.
await compareScenes("draw-storage",{
  first:[0,0,0,153,153,51,153,153,51],
  second:[0,153,51,0,153,51,0,0,0],
  third:[0,0,0,102,153,51,0,0,0],
  host:[1,1],
  fields:[0,0,0,51,102,51,0,0,0],
  before:[0,0,0,51,153,204,0,0,0],
  after:[0,0,0,204,102,51,0,0,0],
},{compute:true,reference:"WebGPURenderer",print:true,tolerance:0});

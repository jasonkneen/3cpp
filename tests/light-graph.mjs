import { compareScenes } from "./gpu-reference.mjs";

const options={reference:"WebGPURenderer",print:!!process.env.PRINT_LIGHT_PIXELS};
await compareScenes("light-graph",{
  mixed:[76,51,38],ambient:[76,0,0],directional:[0,51,0],point:[0,0,38],intensity:[0,0,19],
  cutoff:[0,0,0],pair:[76,51,0],empty:[0,0,0],hemisphere:[19,15,0],spot:[0,51,38],
  outside:[0,0,0],probe:[14,23,13],nodes:[41,20,9],wrappers:[76,51,0],disabled:[0,0,0],
},options);
await compareScenes("light-graph",{
  graph:[102,61,22],backdrop:[77,122,37],override:[102,122,22],
  phong:[30,24,5],shiny:[27,24,6],litBackdrop:[15,12,132],single:[27,0,6],
},{...options,measure:"custom"});
// 3cpp keeps accumulators local even when two lighting contexts contribute
// to one expression. Also exercise list mutation and nested render ownership.
await compareScenes("light-graph",{
  two:[102,122,22],reused:[20,19,3],sources:[20,19,3],changed:[0,19,0],
},{...options,reference:false,measure:"reuse"});

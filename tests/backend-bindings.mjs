import {compareScenes} from "./gpu-reference.mjs";

const options={webgpuOnly:true,reference:"WebGPURenderer",print:!!process.env.PRINT_BUFFER,tolerance:0};
await compareScenes("backend-bindings",{
  shared:[1,2],cached:[1,1,1],first:[128,64,32,255],second:[128,96,32,255],released:[1,1,1,0],
},options);
await compareScenes("backend-bindings",{units:[0,0,1,1],sampled:[1,1],uniform:[4,5,6,7]},
  {...options,measure:"gl"});
await compareScenes("backend-bindings",{swaps:[1,1]},{...options,measure:"replace",reference:false});

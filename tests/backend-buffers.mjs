import { compareScenes } from "./gpu-reference.mjs";

const expected={handle:[1,1],snapshot:[2,3,4],vertex:[1,2,55,55,5,6,0],readback:[1,55,55,5,6,1],
  index:[0,1,7,6,2,3],inter:[1,1,2,3,73,5,6,7,8],storage:[31,81,33,34],uniform:[1],destroyed:[0,0,0,0,0]};
const options={compute:true,reference:"WebGPURenderer",tolerance:0,print:!!process.env.PRINT_BUFFER};
await compareScenes("backend-buffers",expected,options);
await compareScenes("backend-buffers",expected,{...options,measure:"gl",webgpuOnly:true});
const extra={narrow:[11,44,44,14],release:[0],uniform:[1,77,77,4,0]};
await compareScenes("backend-buffers",{...extra,indirect:[33,1,1],padded:[10,20,9,0,9,50,60,0,6]},
  {...options,measure:"extra",reference:false});
await compareScenes("backend-buffers",{...extra,status:[0]},
  {...options,measure:"extraGL",webgpuOnly:true,reference:false});

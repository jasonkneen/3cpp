import {compareScenes} from "./gpu-reference.mjs";

const first=[1,2,3,4,5,6,7,8,9,10,11,12,0,0],second=[2,4,6,8,...first.slice(4)];
const options={reference:"WebGPURenderer",compute:true,tolerance:0,print:!!process.env.PRINT_COMPUTE};
await compareScenes("indirect",{first,second,zero:second,cpu:[0,0,0],gpu:[0,2,1],rejected:[4]},options);
await compareScenes("indirect",{first:[1,2,3,4,5,6,7,8,0,0,0,0],rejected:[1]},
  {...options,reference:false,measure:"validate"});

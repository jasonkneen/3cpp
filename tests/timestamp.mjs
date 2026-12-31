import {compareScenes} from "./gpu-reference.mjs";
const checked=[1,1,1,1,1];
const common={empty:[1,1,1],pixel:[255,0,0],render:checked,ids:[1,1],
  nested:checked,replaced:[1,1,1],off:[1,1]};
const options={reference:false,compute:true,tolerance:0,print:!!process.env.PRINT_TIME};
await compareScenes("timestamp",{...common,value:[22],compute:checked,computeId:[1,1,1]},options);
await compareScenes("timestamp",common,{...options,webgpuOnly:true,measure:"fallback"});

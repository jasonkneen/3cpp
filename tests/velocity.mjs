import {compareScenes} from "./gpu-reference.mjs";
const options={reference:"WebGPURenderer",tolerance:1,print:!!process.env.PRINT_VELOCITY};
const still=[128,128,32,128,128,32];
await compareScenes("velocity",{
  initial:still,objects:[191,128,32,128,32,32],rest:still,pan:[96,143,32,96,143,32],
  zoom:[103,127,32,154,127,32],fixedProjection:still,restored:[104,128,32,104,128,32],
  affine:[142,160,32,140,128,32],newView:still,dolly:[165,129,32,88,129,32],
  rotate:[95,111,32,94,111,32],offset:[192,66,32,159,48,32],local:[159,64,128,159,64,128],
},options);
await compareScenes("velocity",{
  color:[64,128,191],initial:[128,128,64],moved:[64,159,64],still:[128,128,64],
},{...options,measure:"attachments"});

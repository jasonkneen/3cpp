import {compareScenes} from "./gpu-reference.mjs";

const first=[7,10,13,16,19,22],second=[15,22,29,36,43,50],disposed=[0,0,0];
const options={reference:"WebGPURenderer",compute:true,tolerance:0,print:!!process.env.PRINT_BUFFER};
await compareScenes("backend-programs",{first,second,indirect:[31,46,29,36,43,50],disposed},options);
await compareScenes("backend-programs",{first,second,gl:[0,0],disposed},{...options,measure:"gl",webgpuOnly:true});
await compareScenes("backend-programs",{
  first,second:[15,22,13,16,19,22],full:[31,46,29,36,43,50],gl:[0,0],disposed,
},{...options,measure:"extraGL",reference:false,webgpuOnly:true});

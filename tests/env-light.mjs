import { compareScenes } from "./gpu-reference.mjs";
const options={reference:"WebGPURenderer",print:!!process.env.PRINT_LIGHT_PIXELS};
await compareScenes("env-light",{
  basic:[147,98,155],basicNode:[147,98,155],standard:[97,52,75],intensity:[48,28,36],
  swap:[35,44,15],scene:[97,52,75],layer:[82,40,67],changed:[49,80,15],constant:[93,33,42],
  coat:[100,54,80],lightMap:[26,82,46],
},options);

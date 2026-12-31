import { compareScenes } from "./gpu-reference.mjs";
await compareScenes("material-inputs",{
  orm:[112,102,77], color:[42,58,38], emission:[27,90,27], surface:[229,0,64],
  ormChanged:[159,26,77], colorChanged:[12,38,136], emissionChanged:[15,51,15], surfaceChanged:[178,0,64],
  coat:[51,51,204], film:[115,166,128], sheen:[77,51,26], factors:[77,157,64],
  specular:[58,70,38], attenuation:[77,51,26], anisotropy:[51,88,102], normal:[128,128,255],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_MATERIAL});

import { compareScenes } from "./gpu-reference.mjs";

const options={reference:"WebGPURenderer",print:!!process.env.PRINT_LIGHT_PIXELS};
await compareScenes("physical-light",{
  all0:[74,89,54],fill0:[16,61,28],sun0:[55,22,11],point0:[3,6,16],pair0:[58,28,27],
  ao0:[63,52,25],metal0:[47,26,12],overrides0:[64,78,36],all1:[72,86,54],fill1:[16,58,26],
  sun1:[53,21,10],point1:[3,7,17],pair1:[56,28,28],ao1:[60,50,24],metal1:[39,23,11],
  overrides1:[64,77,35],clearcoat:[70,81,38],sheen:[70,83,39],diffuseRoughness:[65,74,34],
  iridescence:[69,83,38],retroreflectivity:[70,83,38],anisotropy:[72,84,39],
},options);

import { compareScenes } from "./gpu-reference.mjs";
const expected = {
  front:[67,28,19], angled:[50,20,14], orthoEdge:[50,20,14], perspectiveEdge:[56,23,16],
  narrow:[38,31,16], fill:[53,55,36], masked:[52,49,32], shifted:[48,33,23],
  packed:[17,42,13], ambient:[10,26,6], emissive:[10,24,5],
};
const print = !!process.env.PRINT_PHONG;
await compareScenes("phong",expected,{print,tolerance:1});
await compareScenes("phong",{...expected, nodes:[21,38,25], nodeEdit:[41,45,11]},
  {measure:"nodePhong",reference:"WebGPURenderer",print,tolerance:1});

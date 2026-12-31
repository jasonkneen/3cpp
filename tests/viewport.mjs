import { compareScenes } from "./gpu-reference.mjs";
const red=[255,0,0], green=[0,255,0], blue=[0,0,255];
const expected={};
for (const [tag,size] of [["",32],["small",16],["target",32],["resized",16]]) {
  const upper=tag ? green : red;
  const mix=tag ? [0,128,128] : [128,0,128];
  for (const side of ["Top","Bottom"]) {
    const top=side==="Top", current=top ? upper : blue, other=top ? blue : upper;
    const safe=size===32 ? [116,top ? 187 : 195,0] : [120,top ? 183 : 199,0];
    const deep=top ? [64,191,64] : [191,64,191];
    const probes={live:current,other,deep,safe,shared:current,mip:mix,opaque:other,texel:current};
    for (const [key,color] of Object.entries(probes)) expected[tag+key+side]=color;
  }
}
const print=!!process.env.PRINT_VIEWPORT;
await compareScenes("viewport",expected,{print,reference:"WebGPURenderer",tolerance:1});

const near=[255,64,0], far=[0,191,255];
const crops={
  passTop:red,passBottom:blue,passRight:red,
  coordsTop:[68,68,0],coordsBottom:[68,195,0],coordsRight:[195,68,0],released:[2],
};
for (const source of ["window","target"]) {
  for (const side of ["Top","Bottom","Right"]) {
    crops[source+side]=near;
    crops[source+"Part"+side]=side==="Top" ? far : near;
  }
}
await compareScenes("viewport",crops,{print,measure:"copies",reference:false,tolerance:1});

import {compareScenes} from "./gpu-reference.mjs";
const derived={
  tangent:[235,140,195],bitangent:[96,248,156],frameT:[235,140,195],frameB:[96,248,156],
  normal:[67,87,232],parallax:[74,105,209],reflect:[28,61,172],refract:[145,139,2],
  worldReflection:[53,64,209],worldRefraction:[97,131,4],map:[126,120,255],
  color:[255,255,255],second:[255,255,255],facing:[255,255,255],noise:[50,54,90],
};
const authored={
  ...derived,tangent:derived.bitangent,bitangent:derived.tangent,parallax:[105,74,209],
  map:[79,157,242],color:[204,64,128],second:[64,191,32],facing:[255,255,96],
};
const tag=(name,group)=>Object.fromEntries(Object.entries(group).map(([k,v])=>[name+k,v]));
await compareScenes("tangent",{
  ...derived,...tag("attr",authored),...tag("again",derived),
  localT:[128,255,128],localB:[255,128,128],sign:[128,255,0],geometryB:[255,128,128],
  worldT:[106,249,158],worldB:[252,144,149],backtangent:[121,10,79],
  backbitangent:[239,99,181],backnormal:derived.normal,backfacing:[0,0,96],bent:[98,144,251],
},{print:!!process.env.PRINT_TANGENT,reference:"WebGPURenderer",tolerance:1});

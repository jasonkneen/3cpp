import { setup } from "./lighting-scenes.js";

export async function measure(T,backend,grab) {
  const {r,S,read,finish}=await setup(T,backend,grab);
  const result={};
  const basic=new T.BasicNodeLibrary();
  const lib=r.library;
  const plain=new T.MeshBasicMaterial({color:new T.Color(.25,.5,.75)});
  result.simple=[basic.materialNodes.size,basic.toneMappingNodes.size,+(basic.fromMaterial(plain)===null)];
  result.standard=[lib.materialNodes.size,lib.toneMappingNodes.size];
  result.maps=[];
  for (const [type,Class] of lib.materialNodes) {
    const source=new T[type]();
    const converted=lib.fromMaterial(source);
    result.maps.push(+(converted instanceof Class && converted.id!==source.id &&
      converted.uuid===source.uuid && converted.type===type.replace("Material","NodeMaterial") &&
      converted.color===source.color && lib.fromMaterial(converted)===converted));
    source.dispose();
    converted.dispose();
  }
  result.tones=[1,2,3,4,6,7].map(mode=>+(typeof lib.getToneMappingFunction(mode)==="function"));
  class Probe extends T.Material {
    constructor() { super(); this.gain=.2; }
    static get type() { return "Probe"; }
  }
  class ProbeNode extends T.MeshBasicNodeMaterial {
    constructor() {
      super();
      this.colorNode=S.vec3(S.materialReference("gain","float"),.4,.6);
    }
  }
  const custom=new Probe();
  custom.type="Probe";
  lib.addMaterial(ProbeNode,custom.type);
  read("registered",custom);
  const replacement=new Probe();
  replacement.type=custom.type;
  replacement.gain=.8;
  read("changed",replacement);
  lib.addToneMapping(S.Fn(([rgb,exposure])=>rgb.bgr.mul(exposure)),81);
  const toned=new T.MeshBasicNodeMaterial({colorNode:S.toneMapping(81,S.float(.5),S.vec4(.2,.4,.6,1))});
  read("node",toned);
  read("untouched",plain);
  for(const o of [custom,replacement,toned]) o.dispose();
  return {...result,...finish()};
}

export async function output(T,backend,grab) {
  const {r,S,read,finish}=await setup(T,backend,grab);
  r.library.addToneMapping(S.Fn(([rgb,exposure])=>rgb.bgr.mul(exposure)),81);
  r.toneMapping=81;
  const m=new T.MeshBasicMaterial({color:new T.Color(.25,.5,.75)});
  read("full",m);
  r.toneMappingExposure=.5;
  read("half",m,false);
  r.toneMapping=T.NoToneMapping;
  read("skip",m);
  return finish();
}

export async function updates(T,backend,grab) {
  const {r,S,read,finish}=await setup(T,backend,grab);
  let count=0;
  class LiveNode extends T.MeshBasicNodeMaterial {
    constructor() {
      super();
      this.colorNode=S.vec3(S.materialReference("gain","float"),.4,.6);
      this.addEventListener("dispose",()=>count++);
    }
  }
  const custom=new T.Material();
  custom.type="Live";
  r.library.addMaterial(LiveNode,custom.type);
  custom.gain=.2;
  read("initial",custom);
  custom.gain=.8;
  read("changed",custom,false);
  custom.dispose();
  const released=count;
  custom.gain=.5;
  read("reused",custom);
  const result=finish();
  return {...result,disposed:[released,count]};
}

// Identical authored nodes run in r187 and every engine shading path.
export async function measure(T,backend,grab) {
  const S=T.TSL;
  const stages=new Set();
  let before=0,updates=0,after=0;
  class Scale extends T.Node {
    constructor(input) { super("float"); this.input=input; }
    getHash() { return "test-shared-scale"; }
    setup(builder) {
      stages.add(builder.getBuildStage());
      return super.setup(builder);
    }
    analyze(builder,output) {
      stages.add(builder.getBuildStage());
      super.analyze(builder,output);
    }
    generate(builder,output) {
      stages.add(builder.getBuildStage());
      const source=this.input.build(builder,"float");
      return builder.format("("+source+" * 0.5)","float",output);
    }
  }
  class Tint extends T.Node {
    constructor(input) {
      super();
      this.input=input;
      this.updateBeforeType=this.updateType=this.updateAfterType="object";
    }
    updateBefore() { before++; }
    update() { updates++; }
    updateAfter() { after++; }
    setup(builder) {
      const first=new Scale(this.input),second=new Scale(S.float(.99));
      const local=S.float(.1).toVar();
      local.addAssign(.2);
      return S.vec4(first,second,local,1);
    }
  }
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const input=S.uniform(.4);
  const m=new T.MeshBasicNodeMaterial({fragmentNode:new Tint(input)});
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),m),scene=new T.Scene().add(mesh);
  const draw=()=>{
    r.render(scene,camera);
    return grab(r,16).slice(544,548);
  };
  const first=draw();
  input.value=.8;
  const changed=draw();
  r.dispose();
  return {first,changed,hooks:[before,updates,after],stages:["setup","analyze","generate"].map(k=>+stages.has(k))};
}

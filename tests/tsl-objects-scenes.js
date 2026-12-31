export async function measure(T,backend,grab) {
  const S = T.TSL, r = new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const view = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z = 3;
  const scene = new T.Scene();
  const m = new T.MeshBasicNodeMaterial(), geo = new T.PlaneGeometry(2,2), mesh = new T.Mesh(geo,m);
  const other = new T.Object3D(), group = new T.Group();
  group.position.set(.18,.21,.25);
  group.add(other);
  other.position.set(.14,.22,.25);
  other.scale.set(.7,1,.9);
  other.rotation.y = .6;
  const sun = new T.DirectionalLight();
  sun.position.set(.19,.32,.81);
  sun.target.position.set(.12,.06,.2);
  scene.add(mesh,group,sun,sun.target);
  mesh.scale.set(1,1,.8);
  mesh.position.z=.3;
  const values = {};
  function read(samples) {
    let node = S.vec3(samples.at(-1)[1]);
    for (let j=samples.length-2;j>=0;j--)
      node=S.uv().x.lessThan((j+1)/8).select(S.vec3(samples[j][1]),node);
    m.outputColorTransform=false;
    m.fragmentNode=S.vec4(node,1);
    m.needsUpdate=true;
    return suffix=>{
      r.render(scene,view);
      const bytes=grab(r,32);
      samples.forEach(([name],i)=>{
        const k=4*(16*32+2+4*i);
        values[name+suffix]=bytes.slice(k,k+3);
      });
    };
  }
  const pack = v=>v.mul(.5).add(.5);
  const at = S.vec4(.2,.2,.1,1);
  const capture = read([
    ["position",S.objectPosition(other)],
    ["scale",S.objectScale(other).mul(.65)],
    ["direction",pack(S.objectDirection(other))],
    ["view",S.objectViewPosition(other).mul(S.vec3(1,1,-.2))],
    ["world",S.objectWorldMatrix(other).mul(at).xyz],
    ["radii",S.vec3(S.objectRadius(other),S.modelRadius,S.modelScale.z).mul(.4)],
    ["model",S.modelWorldMatrix.mul(at).xyz],
    ["modelView",S.vec3(S.modelPosition.z,S.modelViewPosition.z.mul(-.2),S.modelDirection.z)],
  ]);
  capture("");
  group.position.set(.21,.1,.04);
  other.rotation.y=-.4;
  other.scale.set(1.2,.8,1.1);
  mesh.scale.z=1.4;
  mesh.position.z=.15;
  capture("Edit");
  const lights = read([
    ["light",S.lightPosition(sun)],
    ["target",S.lightTargetPosition(sun)],
    ["lightView",S.lightViewPosition(sun).mul(S.vec3(1,1,-.2))],
    ["axis",pack(S.lightTargetDirection(sun))],
    ["projection",S.lightProjectionUV(sun,S.vec3(.2,.1,0))],
    ["camera",S.vec3(S.cameraViewport.zw.div(64),S.float(S.cameraIndex))],
    ["cameraNormal",pack(S.cameraNormalMatrix.mul(S.vec3(.24,.2,.5)))],
    ["projected",pack(S.modelViewProjection.xyz)],
  ]);
  lights("");
  sun.position.set(.3,.6,.2);
  sun.target.position.set(.4,.1,.5);
  view.rotation.z=.09;
  lights("Edit");
  r.dispose();
  return values;
}

export async function instances(T,backend,grab) {
  const S = T.TSL, r = new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const view = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z = 3;
  const m = new T.MeshBasicNodeMaterial(), mesh = new T.InstancedMesh(new T.PlaneGeometry(.42,.7),m,2);
  mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(-.5,0,0));
  mesh.setMatrixAt(1,new T.Matrix4().makeScale(1.5,.75,1).setPosition(.5,0,0));
  mesh.instanceMatrix.needsUpdate=true;
  const scene = new T.Scene().add(mesh);
  const q=S.modelWorldMatrix.mul(S.vec4(.1,.15,0,1));
  m.fragmentNode=S.vec4(S.modelPosition.x.mul(.5).add(.5),S.modelScale.x.mul(.5),q.y,1);
  m.outputColorTransform=false;
  r.render(scene,view);
  const data=grab(r,32);
  const center=x=>data.slice(4*(16*32+x),4*(16*32+x)+3);
  const result={left:center(8),right:center(24),draws:[r.info.render.calls]};
  const a=view.clone(),b=view.clone();
  a.viewport=new T.Vector4(0,0,16,32);
  b.viewport=new T.Vector4(16,0,16,32);
  const perView = new T.MeshBasicNodeMaterial();
  perView.outputColorTransform=false;
  perView.fragmentNode=S.vec4(S.float(S.cameraIndex),S.cameraViewport.x.div(32),S.cameraViewport.z.div(32),1);
  r.render(new T.Scene().add(new T.Mesh(new T.PlaneGeometry(2,2),perView)),new T.ArrayCamera([a,b]));
  const eyes=grab(r,32);
  for (const [key,x] of [["eye0",8],["eye1",24]]) {
    const k=4*(32*16+x);
    result[key]=eyes.slice(k,k+3);
  }
  r.dispose();
  return result;
}

export async function billboards(T,backend,grab) {
  const S=T.TSL, r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const view=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z=3;
  const m=new T.MeshBasicNodeMaterial({color:0xff0000,side:T.DoubleSide});
  const card=new T.Mesh(new T.PlaneGeometry(.8,.8),m);
  card.rotation.y=1.3;
  const bg=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial({color:0x00ff00}));
  bg.position.z=.2;
  const scene=new T.Scene().add(bg,card);
  const values={};
  const sample=name=>{
    r.render(scene,view);
    const data=grab(r,32);
    values[name]=[5,11,16,20,27].map(x=>data[4*(16*32+x)]);
  };
  m.vertexNode=S.billboarding({horizontal:true,vertical:true});
  sample("behind");
  card.position.z=.5;
  sample("facing");
  m.vertexNode=S.billboarding({position:S.vec3(.5,0,.5),horizontal:true,vertical:true});
  m.needsUpdate=true;
  sample("shifted");
  m.vertexNode=S.billboarding({horizontalRotation:true});
  m.needsUpdate=true;
  sample("turn");
  r.dispose();
  return values;
}

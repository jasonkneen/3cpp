// One graph, one geometry, two objects. Replace both live data and the
// attribute objects so a cached program cannot bake in the first mesh.
export async function measure(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(64,64);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL, camera=new T.OrthographicCamera(-1,1,1,-1,1,9);
  camera.position.z=5;
  const scene=new T.Scene(),values={};
  const tex=(r,g,b)=>{
    const t=new T.DataTexture(new Uint8Array([r,g,b,255]),1,1);
    t.needsUpdate=true;
    return t;
  };
  const first=tex(16,32,64), second=tex(224,160,96);
  const state={tile:first,colors:[new T.Vector3(),new T.Vector3(.2,.3,.4)],
    weights:new Float32Array([0,0,0,1,.1,.5,.9,1])};
  const m=new T.MeshBasicNodeMaterial(), plane=new T.PlaneGeometry(1,2);
  const a=new T.Mesh(plane,m),b=new T.Mesh(plane,m);
  a.position.x=-.5;
  b.position.x=.5;
  scene.add(a,b);
  const attr=v=>new T.Float32BufferAttribute(Array(4).fill(v).flat(),v.length);
  function bind(o,x,y,z) {
    o.userData={
      nested:{tint:new T.Vector3(x,y,z)},
      pigment:attr([z,x,y]),
      basis:attr([y,0,0,0,z,0,0,0,x]),
    };
  }
  bind(a,1,.25,.5); bind(b,.5,.75,1);
  const probes=[
    ["object",S.reference("userData.nested.tint","vec3")],
    ["data",S.userData("nested.tint","vec3")],
    ["attribute",S.referenceAttribute("userData.pigment","vec3")],
    ["matrix",S.referenceAttribute("userData.basis","mat3").mul(S.vec3(1))],
    ["colors",S.reference("colors","vec3",state).element(1)],
    ["weights",S.referenceBuffer("weights","vec4",2,state).element(1).rgb],
    ["image",S.reference("tile","texture",state).rgb],
    ["fixed",S.referenceAttribute("userData.pigment","vec3",a)],
  ];
  let output=probes.at(-1)[1];
  for (let i=probes.length-2;i>=0;i--)
    output=S.uv().x.lessThan((i+1)/8).select(probes[i][1],output);
  m.fragmentNode=S.vec4(output,1);
  function frame(tag) {
    r.render(scene,camera);
    const data=grab(r,64);
    for (const [side,x] of [["A",0],["B",32]]) probes.forEach(([key],i)=>{
      const k=4*(32*64+x+4*i+2);
      values[tag+side+key]=data.slice(k,k+3);
    });
  }
  frame("");
  state.tile=second;
  state.colors[1].set(.8,.6,.4);
  state.weights.set([.3,.7,.2,1],4);
  bind(a,.75,1,.5);
  b.userData.nested.tint.set(.6,.5,.4);
  b.userData.pigment.array.set(Array(4).fill([.6,.3,.9]).flat());
  b.userData.pigment.needsUpdate=true;
  frame("edit");
  plane.dispose(); m.dispose(); first.dispose(); second.dispose(); r.dispose();
  return values;
}

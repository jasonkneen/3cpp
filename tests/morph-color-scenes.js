export function classic(T,backend,grab) {
  return compare(T,backend,grab,false);
}
export function measure(T,backend,grab) {
  return compare(T,backend,grab,true);
}
async function compare(T,backend,grab,nodes) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(32,32);
  const scene=new T.Scene(),view=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z=3;
  scene.background=new T.Color(0);
  const S=T.TSL, result={};
  const Material=nodes ? T.MeshBasicNodeMaterial : T.MeshBasicMaterial;
  function sample(name) {
    r.inspector?.nodeFrame.update();
    r.render(scene,view);
    const bytes=grab(r,32),i=4*(16*32+16);
    result[name]=bytes.slice(i,i+3);
  }
  for (const [name,relative,rgba] of [["absolute",false,true],["relative",true,true],["rgb",false,false]]) {
    const geometry=new T.PlaneGeometry(2,2);
    const make=(...values)=>new T.Float32BufferAttribute(Array(4).fill(values).flat(),values.length);
    geometry.setAttribute("color",make(.2,.4,.6,.5));
    const base=()=>relative ? make(0,0,0) : geometry.attributes.position.clone();
    geometry.morphAttributes.position=[base(),base()];
    const target=(x,y,z,a)=>rgba ? make(x,y,z,a) : make(x,y,z);
    geometry.morphAttributes.color=[target(.6,.2,.1,.4),target(.1,.5,.5,.25)];
    geometry.morphTargetsRelative=relative;
    const mat=new Material({vertexColors:true,transparent:true});
    const mesh=new T.Mesh(geometry,mat);
    scene.add(mesh);
    sample(name+"Base");
    mesh.morphTargetInfluences[0]=.5;
    sample(name+"One");
    mesh.morphTargetInfluences[1]=.25;
    sample(name+"Two");
    if (nodes) {
      mat.transparent=false;
      const val=S.morphColor(S.vec4(.8,.4,.1,.75));
      mat.fragmentNode=S.vec4(val.r,val.g,val.a,1);
      mat.needsUpdate=true;
      sample(name+"Node");
      mat.fragmentNode=S.vec4(S.vertexColor().rgb,1);
      mat.needsUpdate=true;
      sample(name+"Raw");
    }
    scene.remove(mesh);
    geometry.dispose();
    mat.dispose();
  }
  r.dispose();
  return result;
}

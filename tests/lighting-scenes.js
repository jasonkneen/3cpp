export async function setup(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  const S=T.TSL;
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(32,32);
  const scene=new T.Scene(),view=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z=4;
  const geometry=new T.PlaneGeometry(2,2);
  const mat=new T.MeshLambertNodeMaterial({color:new T.Color(.5,.4,.3)});
  const mesh=new T.Mesh(geometry,mat);
  scene.add(mesh);
  const result={};
  function read(name,material=mesh.material,rebuild=true) {
    mesh.material=material;
    if (rebuild) material.needsUpdate=true;
    r.inspector?.nodeFrame.update();
    r.render(scene,view);
    const at=4*(32*16+16);
    result[name]=grab(r,32).slice(at,at+3);
  }
  function finish() {
    geometry.dispose();
    mat.dispose();
    if (mesh.material!==mat) mesh.material.dispose();
    r.dispose();
    return result;
  }
  return {r,S,scene,view,mesh,mat,read,finish};
}
export async function indirect(T,backend,grab) {
  const {r,S,mat,scene,read,finish}=await setup(T,backend,grab);
  const ambient=new T.AmbientLight(0xffffff,Math.PI*.8);
  scene.add(ambient);
  read("initial");
  const k=S.uniform(.75);
  mat.aoNode=k;
  read("custom");
  mat.contextNode=S.builtinAOContext(S.float(.5));
  read("ao");
  k.value=.25;
  read("animated",mat,false);
  mat.aoNode=null;
  read("context");
  const tex=new T.DataTexture(new Uint8Array([128,0,0,255]),1,1);
  tex.needsUpdate=true;
  mat.aoMap=tex;
  read("map");
  mat.aoNode=S.float(.8);
  read("override");
  mat.aoMap=null;
  mat.aoNode=null;
  mat.contextNode=S.builtinGIContext(S.float(.5),S.vec3(.4,.2,.1).mul(Math.PI));
  read("gi");
  mat.transparent=true;
  read("transparent");
  mat.transparent=false;
  const sun=new T.DirectionalLight(0xffffff,Math.PI*.2);
  sun.position.set(0,0,2);
  scene.add(sun);
  read("sun");
  mat.contextNode=null;
  r.contextNode=S.builtinAOContext(S.float(.25));
  read("renderer");
  const basic=new T.MeshBasicNodeMaterial({color:mat.color});
  read("basic",basic);
  basic.colorNode=S.vec3(.4,.8,.2);
  read("colored");
  tex.dispose();
  return finish();
}

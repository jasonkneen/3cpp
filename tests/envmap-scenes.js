const faces=[[255,0,0],[0,255,0],[0,0,255],[255,255,0],[255,0,255],[0,255,255]];
function solid(T,color,w=16,h=16) {
  const data=new Uint8Array(w*h*4);
  for (let i=0;i<w*h;i++) data.set([...color,255],i*4);
  const t=new T.DataTexture(data,w,h);
  t.magFilter=t.minFilter=T.LinearFilter;
  t.needsUpdate=true;
  return t;
}
export async function measure(T,backend,grab) {
  const r=new T[backend]({preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(32,32);
  const view=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z=3;
  const cube=new T.CubeTexture(faces.map(c=>solid(T,c)));
  cube.needsUpdate=true;
  const eq=solid(T,[32,128,224],64,32);
  eq.mapping=T.EquirectangularReflectionMapping;
  const spec=solid(T,[64,0,0]);
  const mat=new T.MeshBasicMaterial({color:new T.Color(.4,.5,.6),envMap:cube});
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),mat);
  const scene=new T.Scene().add(mesh,new T.AmbientLight(0xffffff,Math.PI));
  const result={};
  function read(name,recompile=true) {
    if (recompile) mesh.material.needsUpdate=true;
    r.render(scene,view);
    const k=4*(16*32+16);
    result[name]=grab(r,32).slice(k,k+3);
  }
  read("multiply");
  mat.combine=T.MixOperation;
  read("mix");
  mat.reflectivity=.25;
  read("partial",false);
  mat.combine=T.AddOperation;
  read("add");
  mat.combine=T.MixOperation;
  mat.reflectivity=1;
  mat.specularMap=spec;
  read("specular");
  mat.specularMap=null;
  mat.envMapRotation.y=Math.PI/2;
  read("turn");
  mat.envMapRotation.y=-Math.PI/2;
  read("reverse",false);
  mat.envMapRotation.y=0;
  cube.mapping=T.CubeRefractionMapping;
  read("refract");
  cube.mapping=T.CubeReflectionMapping;
  mat.envMap=eq;
  mat.reflectivity=.5;
  read("equirect");
  for (let i=0;i<eq.image.data.length;i+=4) {
    const x=(i/4)%64;
    eq.image.data.set(x<32 ? [8,96,160] : [208,32,64],i);
  }
  eq.needsUpdate=true;
  mat.reflectivity=1;
  const hemisphere=eq.clone();
  hemisphere.needsUpdate=true;
  mat.envMap=hemisphere;
  read("positive");
  const opposite=hemisphere.clone();
  opposite.mapping=T.EquirectangularRefractionMapping;
  opposite.needsUpdate=true;
  mat.envMap=opposite;
  read("negative");
  mat.envMap=null;
  read("off");
  hemisphere.dispose();
  opposite.dispose();
  for (const name of ["MeshLambertMaterial","MeshPhongMaterial"]) {
    mesh.material=new T[name]({color:new T.Color(.4,.5,.6),envMap:cube,reflectivity:.5,combine:T.MixOperation});
    read(name);
    mesh.material.specularMap=spec;
    read(name+"Map");
    mesh.material.dispose();
  }
  for (const o of [mat,mesh.geometry,cube,spec,eq,r]) o.dispose();
  return result;
}

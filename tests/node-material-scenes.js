export async function measure(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL, scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=2;
  const source=new T.MeshBasicNodeMaterial();
  source.userData.tint=new T.Color(0xff0000);
  const color=S.materialReference("userData.tint","color");
  source.colorNode=color;
  const a=new T.NodeMaterialInstance(source),b=a.clone();
  b.userData.tint.set(0x00ff00);
  const geometry=new T.PlaneGeometry(1,2);
  const left=new T.Mesh(geometry,a),right=new T.Mesh(geometry,b);
  left.position.x=-.5;
  right.position.x=.5;
  scene.add(left,right);
  const result={};
  function read(name) {
    r.render(scene,camera);
    const p=grab(r,16);
    result[name]=[4,12].flatMap(x=>p.slice(4*(128+x),4*(128+x)+3));
  }
  read("original");
  a.userData.tint.set(0x0000ff);
  read("live");
  source.colorNode=S.vec3(1).sub(color);
  source.needsUpdate=true;
  read("replaced");
  result.identity=[+(a.nodeMaterial===source),+(a.colorNode===source.colorNode),
    +(b.colorNode===source.colorNode),+(a.version===source.version),+(a.uuid!==b.uuid),
    +(source.userData.tint.r===1),+(a.customProgramCacheKey()===b.customProgramCacheKey())];
  for (const resource of [geometry,a,b,source,r]) resource.dispose();
  return result;
}

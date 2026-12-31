export async function measure(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL,scene=new T.Scene();
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  scene.background=new T.Color(0xffffff);
  const material=new T.MeshToonNodeMaterial({color:0});
  const ball=new T.Mesh(new T.SphereGeometry(.45,48,32),material);
  scene.add(ball);
  const color=S.uniform(new T.Color(1,.25,0)),thickness=S.uniform(.15);
  const pass=S.toonOutlinePass(scene,camera,color,thickness);
  const pipeline=new T.RenderPipeline(r,pass.getTextureNode());
  pipeline.outputColorTransform=false;
  const result={};
  function read(name,points,width=64) {
    r.setSize(width,width);
    r.inspector?.nodeFrame.update();
    pipeline.render();
    const pixels=grab(r,width);
    result[name]=points.flatMap(x=>{
      const at=4*((width>>1)*width+x);
      return pixels.slice(at,at+3);
    });
  }
  read("base",[10,15,19,32,44,48,53]);
  color.value.setRGB(0,.5,1);
  thickness.value=.22;
  read("update",[11,14,20,32,46,51,55]);
  read("resize",[24,30,48,98,106],128);
  const basic=new T.MeshBasicMaterial({color:0});
  ball.material=basic;
  read("excluded",[12,16,32,48]);
  ball.material=new T.MeshToonMaterial({color:0});
  read("classic",[12,16,32,48]);
  ball.material.dispose();
  ball.material=material;
  material.positionNode=S.positionLocal.add(S.vec3(.25,0,0));
  material.needsUpdate=true;
  read("moved",[12,20,25,32,53,58,63]);
  material.positionNode=S.positionLocal.add(S.vec3(-.25,0,0));
  material.needsUpdate=true;
  read("replaced",[4,11,32,42,48]);
  for (const o of [material,basic,ball.geometry,pipeline,pass,r]) o.dispose();
  return result;
}

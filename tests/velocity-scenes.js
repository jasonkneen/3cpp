async function start(T,backend) {
  const S=T.TSL,r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(64,64);
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,20);
  camera.position.z=3;
  const m=new T.MeshBasicNodeMaterial(),g=new T.PlaneGeometry(1.5,2);
  const result={};
  function draw(view=camera) {
    r.inspector?.nodeFrame.update();
    r.render(scene,view);
  }
  function close() { m.dispose();g.dispose();r.dispose(); }
  return {S,r,scene,camera,m,g,result,draw,close};
}
export async function measure(T,backend,grab) {
  const {S,r,scene,camera,m,g,result,draw,close}=await start(T,backend);
  const a=new T.Mesh(g,m),b=new T.Mesh(g,m);
  a.position.x=-.75;
  b.position.x=.75;
  scene.add(a,b);
  const motion=S.velocity;
  m.fragmentNode=S.vec4(motion.add(.5),.125,1);
  function read(key,view=camera) {
    draw(view);
    const bytes=grab(r,64);
    result[key]=[16,48].flatMap(x=>bytes.slice(4*(32*64+x),4*(32*64+x)+3));
  }
  read("initial");
  a.position.x+=.25;
  b.position.y-=.375;
  read("objects");
  read("rest");
  camera.position.set(.125,-.0625,3);
  read("pan");
  camera.zoom=1.25;
  camera.updateProjectionMatrix();
  read("zoom");
  motion.setProjectionMatrix(camera.projectionMatrix.clone());
  camera.setViewOffset(64,64,3,0,64,64);
  read("fixedProjection");
  motion.setProjectionMatrix(null);
  read("restored");
  a.rotation.z=.35;
  b.scale.x=.78;
  read("affine");
  const perspective=new T.PerspectiveCamera(50,1,.1,10);
  perspective.position.z=2;
  read("newView",perspective);
  perspective.position.z=2.6;
  read("dolly",perspective);
  perspective.lookAt(.15,.08,0);
  read("rotate",perspective);
  m.positionNode=S.positionLocal.add(S.vec3(.125,-.25,0));
  m.needsUpdate=true;
  read("offset");
  m.fragmentNode=S.vec4(S.positionLocal.sub(S.positionPrevious).add(.5),1);
  m.needsUpdate=true;
  read("local");
  close();
  return result;
}

async function targets(T,r,S) {
  const target=new T.RenderTarget(64,64,{count:2});
  target.textures[0].name="output";
  target.textures[1].name="velocity";
  r.setRenderTarget(target);
  r.setMRT(S.mrt({output:S.output,velocity:S.vec4(S.velocity.add(.5),.25,1)}));
  async function read(x,index=1) {
    const out=r.isWebGPURenderer ? await r.readRenderTargetPixelsAsync(target,x,32,1,1,index) :
      await r.readRenderTargetPixelsAsync(target,x,32,1,1,new Uint8Array(4),0,index);
    return Array.from(out.slice(0,3));
  }
  function release() { r.setMRT(null);r.setRenderTarget(null);target.dispose(); }
  return {read,release};
}
export async function attachments(T,backend) {
  const {S,r,scene,camera,m,g,result,draw,close}=await start(T,backend);
  const mesh=new T.Mesh(g,m);
  m.color.setRGB(.25,.5,.75);
  scene.add(mesh);
  const {read,release}=await targets(T,r,S);
  draw();
  result.color=await read(32,0);
  result.initial=await read(32);
  mesh.position.y=.125;
  camera.position.x=.25;
  draw();
  result.moved=await read(32);
  draw();
  result.still=await read(32);
  release();
  close();
  return result;
}

export async function streams(T,backend) {
  const {S,r,scene,m,g,result,draw,close}=await start(T,backend);
  const {read,release}=await targets(T,r,S);
  const set=(o,i,x,y,z=0)=>o.setMatrixAt(i,new T.Matrix4().makeTranslation(x,y,z));
  const pair=async key=>{
    draw();
    result[key]=[...await read(16),...await read(48)];
  };
  g.scale(.55,.75,1);
  const instances=new T.InstancedMesh(g,m,2);
  instances.frustumCulled=false;
  set(instances,0,-.5,0);
  set(instances,1,.5,0);
  instances.instanceMatrix.needsUpdate=true;
  scene.add(instances);
  await pair("first");
  set(instances,0,-.375,.125);
  set(instances,1,.3125,.25);
  instances.instanceMatrix.needsUpdate=true;
  await pair("moved");
  await pair("rest");
  instances.position.y=-.125;
  await pair("parent");
  scene.remove(instances);
  instances.dispose();
  const batch=new T.BatchedMesh(4,32,48,m);
  const gi=batch.addGeometry(g);
  const l=batch.addInstance(gi),h=batch.addInstance(gi);
  set(batch,l,-.5,0,.5);
  set(batch,h,.5,0,0);
  scene.add(batch);
  await pair("batch");
  set(batch,l,-.375,.125,0);
  set(batch,h,.3125,.25,.5);
  await pair("reorder");
  await pair("settled");
  scene.remove(batch);
  batch.dispose();

  const indices=[],weights=[];
  for (let i=0;i<g.attributes.position.count;i++) {
    indices.push(0,1,0,0);
    weights.push(.25,.75,0,0);
  }
  g.setAttribute("skinIndex",new T.Uint16BufferAttribute(indices,4));
  g.setAttribute("skinWeight",new T.Float32BufferAttribute(weights,4));
  const root=new T.Bone(),joint=new T.Bone();
  root.add(joint);
  const skeleton=new T.Skeleton([root,joint]);
  const skinned=new T.SkinnedMesh(g,m);
  skinned.add(root);
  skinned.bind(skeleton);
  skinned.frustumCulled=false;
  scene.add(skinned);
  draw();
  draw();
  result.bind=await read(32);
  joint.position.y=.25;
  root.position.x=-.125;
  draw();
  result.bones=await read(32);
  draw();
  result.posed=await read(32);
  joint.position.y=0;
  root.position.x=0;
  draw();
  result.reset=await read(32);
  skeleton.dispose();
  release();
  close();
  return result;
}

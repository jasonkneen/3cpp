function start(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,1,5);
  camera.position.z=3;
  const result={};
  async function init() { await r.init?.();r.setSize(64,64); }
  function read(name,points=[16,48]) {
    r.render(scene,camera);
    const frame=grab(r,64);
    result[name]=points.flatMap(x=>frame.slice(4*(32*64+x),4*(32*64+x)+3));
  }
  function data(...pixels) {
    const texture=new T.DataTexture(new Uint8Array(pixels),pixels.length/4,1);
    texture.needsUpdate=true;
    return texture;
  }
  return {r,init,scene,camera,result,read,data};
}
export async function measure(T,backend,grab) {
  const {r,scene,init,result,read,data}=start(T,backend,grab);
  await init();
  const geometry=new T.PlaneGeometry(2,2);
  const other=geometry.attributes.uv.clone();
  for (let i=0;i<other.count;i++) other.setXY(i,.75,.5);
  geometry.setAttribute("uv1",other);
  const height=data(0,255,0,255,255,0,0,255);
  height.channel=1;
  const shared={displacementMap:height,displacementScale:1,displacementBias:0};
  const material=new T.MeshStandardMaterial({...shared,color:0,emissive:0x00ff00});
  const mesh=new T.Mesh(geometry,material);
  const wall=new T.Mesh(geometry,new T.MeshBasicMaterial({color:0xff0000}));
  wall.position.z=.5;
  scene.add(mesh,wall);
  read("raised");
  height.offset.x=-.5;
  read("shift");
  material.displacementBias=.75;
  read("bias");
  height.offset.x=0;
  material.displacementScale=-.5;
  read("scale");
  material.displacementScale=1;
  material.displacementBias=0;
  material.alphaMap=height;
  material.alphaTest=.5;
  material.needsUpdate=true;
  read("shared");
  scene.remove(wall);
  const depth=mesh.material=new T.MeshDepthMaterial(shared);
  read("depth");
  height.offset.x=-.5;
  read("flat");
  depth.displacementBias=.25;
  read("subpixel");
  const mask=data(255,0,255,255,0,255,255,0);
  depth.alphaMap=mask;
  depth.alphaTest=.5;
  depth.needsUpdate=true;
  read("cutout");
  mask.offset.x=.5;
  read("moveMask");
  depth.alphaMap=null;
  depth.map=mask;
  depth.needsUpdate=true;
  read("diffuseAlpha");
  mask.offset.x=0;
  read("moveAlpha");
  for (const value of [mask,height,material,depth,geometry,wall.material,r]) value.dispose();
  return result;
}

export async function shadows(T,backend,grab) {
  return shadowViews(T,backend,grab,true);
}
export async function classic(T,backend,grab) {
  return shadowViews(T,backend,grab,false);
}
async function shadowViews(T,backend,grab,nodes) {
  const {r,init,scene,result,read,data}=start(T,backend,grab);
  await init();
  const S=T.TSL, height=data(255,0,0,255);
  const mask=data(255,255,255,255);
  const Material=nodes ? T.MeshStandardNodeMaterial : T.MeshStandardMaterial;
  const Shadow=nodes ? T.ShadowNodeMaterial : T.ShadowMaterial;
  const m=new Material({displacementMap:height,displacementScale:.25,side:T.DoubleSide,
    alphaMap:mask,alphaTest:.5});
  const box=new T.Mesh(new T.PlaneGeometry(.42,.56),m);
  box.position.x=.5;
  box.castShadow=true;
  const base=new T.Mesh(new T.PlaneGeometry(2,2),new Shadow());
  base.receiveShadow=true;
  scene.background=new T.Color(0xffffff);
  const sun=new T.DirectionalLight(0xffffff,Math.PI);
  sun.position.set(3,0,3);
  sun.castShadow=true;
  sun.shadow.mapSize.set(512,512);
  Object.assign(sun.shadow.camera,{left:-1.3,right:1.3,top:1.3,bottom:-1.3,far:20});
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun,sun.target,box,base);
  r.shadowMap.enabled=true;
  function render(name) {
    r.inspector?.nodeFrame.update();
    read(name,[16,32,40]);
  }
  render("initial");
  m.displacementScale=1;
  render("moved");
  mask.image.data[nodes ? 0 : 1]=0;
  mask.needsUpdate=true;
  render("cutout");
  mask.image.data.fill(255,0,3);
  mask.needsUpdate=true;
  render("filled");
  if (nodes) {
    m.alphaMap=null;
    m.displacementMap=null;
    m.positionNode=S.positionLocal.add(S.vec3(0,0,.5));
    m.needsUpdate=true;
    render("position");
    m.maskNode=S.uv().x.lessThan(.1);
    m.needsUpdate=true;
    render("maskNode");
    m.maskShadowNode=S.uv().x.greaterThan(.1);
    m.castShadowPositionNode=S.positionLocal.add(S.vec3(0,0,1));
    m.needsUpdate=true;
    render("shadowOverride");
    m.colorNode=S.vec4(1,1,1,0);
    m.needsUpdate=true;
    render("colorAlpha");
  }
  for(const resource of [box.geometry,m,base.geometry,base.material,sun.shadow,height,mask,r]) resource.dispose();
  return result;
}

export async function channels(T,backend,grab) {
  const {r,scene,init,result,read,data}=start(T,backend,grab);
  await init();
  const mask=data(51,102,153,204);
  const mat=new T.MeshBasicNodeMaterial({alphaMap:mask,color:0,transparent:true});
  scene.background=new T.Color(0xffffff);
  const plane=new T.Mesh(new T.PlaneGeometry(2,2),mat);
  scene.add(plane);
  read("coverage",[16]);
  mat.opacityNode=T.TSL.float(.6);
  mat.needsUpdate=true;
  read("override",[16]);
  mat.opacityNode=null;
  mat.transparent=false;
  mat.fragmentNode=T.TSL.vec4(T.TSL.vec3(T.TSL.materialOpacity),1);
  mat.needsUpdate=true;
  read("node",[16]);
  mat.dispose();
  plane.geometry.dispose();
  mask.dispose();
  r.dispose();
  return result;
}

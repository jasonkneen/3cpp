async function setup(T,backend,grab) {
  const r = new T[backend]({preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace = T.LinearSRGBColorSpace;
  const size = 32;
  r.setSize(size,size);
  const scene = new T.Scene(), camera = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z = 4;
  const geometry = new T.PlaneGeometry(2,2);
  const material = new T.MeshBasicMaterial({color:0xff0000});
  const mesh = new T.Mesh(geometry,material);
  scene.add(mesh);
  const x = new T.Plane(new T.Vector3(1,0,0),0);
  const y = new T.Plane(new T.Vector3(0,1,0),0);
  function read(source=scene,view=camera,channel=0) {
    r.render(source,view);
    const pixels = grab(r,size);
    return [[8,8],[24,8],[8,24],[24,24]].map(([x,y])=>pixels[(y*size+x)*4+channel]);
  }
  return {r,scene,camera,mesh,material,geometry,x,y,read};
}
export async function measure(T,backend,grab) {
  const {r,scene,camera,mesh,material,geometry,x,y,read} = await setup(T,backend,grab);
  const result = {};
  material.clippingPlanes = [x];
  result.off = read();
  r.localClippingEnabled = true;
  result.local = read();
  x.constant = -1;
  result.changed = read();
  x.constant = 0;
  material.clippingPlanes.push(y);
  result.union = read();
  material.clipIntersection = true;
  result.intersection = read();
  r.clippingPlanes = [new T.Plane(new T.Vector3(-1,0,0),0)];
  result.mixed = read();
  r.localClippingEnabled = false;
  result.global = read();
  r.clippingPlanes = [];
  r.localClippingEnabled = true;
  material.clippingPlanes = [x];
  material.clipIntersection = false;
  camera.position.x = mesh.position.x = .75;
  result.translated = read();
  camera.position.x = mesh.position.x = 0;
  const perspective = new T.PerspectiveCamera(45,1,.1,10);
  perspective.position.z = 2;
  result.perspective = read(scene,perspective);
  mesh.material = new T.ShaderMaterial({
    clipping:true,clippingPlanes:[y],
    vertexShader:`#include <clipping_planes_pars_vertex>
void main(){
  vec4 mvPosition=modelViewMatrix * vec4(position,1.);
  gl_Position=projectionMatrix * mvPosition;
  #include <clipping_planes_vertex>
}`,
    fragmentShader:`#include <clipping_planes_pars_fragment>
void main(){
  #include <clipping_planes_fragment>
  gl_FragColor=vec4(1.);
}`,
  });
  result.shader = read();
  mesh.material = material;
  material.allowOverride = false;
  scene.overrideMaterial = new T.MeshBasicMaterial({color:0x00ff00});
  result.noOverride = read();
  material.allowOverride = true;
  result.override = read(scene,camera,1);
  scene.overrideMaterial = null;

  const light = new T.DirectionalLight(0xffffff,Math.PI);
  light.position.set(0,0,4);
  light.castShadow = true;
  light.shadow.mapSize.set(32,32);
  Object.assign(light.shadow.camera,{left:-1,right:1,top:1,bottom:-1,near:0,far:8});
  light.shadow.camera.updateProjectionMatrix();
  mesh.castShadow = true;
  material.shadowSide = T.FrontSide;
  scene.add(light,light.target);
  r.shadowMap.type = T.BasicShadowMap;
  r.shadowMap.enabled = true;
  let before = 0, after = 0, regular = 0;
  mesh.onBeforeShadow = (renderer,o,view,shadow,g,m)=>{
    if (renderer===r && o===mesh && view===camera && shadow===light.shadow.camera &&
        g===geometry && m.side===T.FrontSide) ++before;
  };
  mesh.onAfterShadow = () => ++after;
  mesh.onBeforeRender = () => ++regular;
  const sample = new T.Mesh(geometry,new T.MeshBasicMaterial());
  const depthScene = new T.Scene().add(sample);
  const shadow = () => {
    r.render(scene,camera);
    sample.material.map = light.shadow.map.depthTexture;
    return read(depthScene);
  };
  result.wholeShadow = shadow();
  material.clipShadows = true;
  result.clippedShadow = shadow();
  result.callbacks = [before,after,regular].map(v=>v*50);
  material.shadowSide = T.BackSide;
  result.backShadow = shadow();
  return result;
}
export async function groups(T,backend,grab) {
  const {scene,mesh,material,geometry,x,y,read} = await setup(T,backend,grab);
  const outer = new T.ClippingGroup(), inner = new T.ClippingGroup();
  outer.clippingPlanes.push(x);
  inner.clippingPlanes.push(y);
  scene.add(outer);
  outer.add(new T.Group().add(inner));
  inner.add(mesh);
  const result = {nested:read()};
  inner.enabled = false;
  result.disabled = read();
  inner.enabled = true;
  outer.clipIntersection = inner.clipIntersection = true;
  result.intersection = read();
  const shared = new T.Mesh(geometry,material);
  shared.scale.set(.5,.5,1);
  shared.position.set(-.5,-.5,0);
  scene.add(shared);
  result.sibling = read();
  return result;
}

export async function distances(T,backend,grab) {
  const {r,scene,mesh,material,geometry,x,y,read}=await setup(T,backend,grab);
  const result={};
  const group=new T.ClippingGroup();
  scene.add(group);
  group.add(mesh);
  const supported=r.backend?.isWebGPUBackend ? r.hasFeature("clip-distances") :
    r.backend?.isMetalBackend || r.backend?.name==="Metal" ||
      !!r.getContext()?.getExtension?.("WEBGL_clip_cull_distance");
  result.hardware=[+!!supported];
  for (const n of [1,2,4,5,8,9,3,0]) {
    group.clippingPlanes=Array.from({length:n},(_,i)=>i===0 ? x : y);
    const pixels=read();
    const count=r.properties.get(material).currentProgram.hardwareClippingPlanes;
    result["planes"+n]=[...pixels,count];
  }
  const inner=new T.ClippingGroup();
  inner.clipIntersection=true;
  inner.clippingPlanes.push(y,new T.Plane(new T.Vector3(0,0,1),-.5));
  group.clippingPlanes.push(x);
  group.add(inner);
  inner.add(mesh);
  result.mixed=[...read(),r.properties.get(material).currentProgram.hardwareClippingPlanes];
  if (!r.backend.isWebGPUBackend && r.backend.name!=="Metal" && supported) {
    const gl=r.getContext();
    for (let i=0;i<8;i++) if (gl.isEnabled(0x3000+i))
      throw Error("Leaked GL clip distance "+i);
  }
  geometry.dispose();
  material.dispose();
  r.dispose();
  return result;
}

export async function nodes(T,backend,grab) {
  const {r,scene,mesh,geometry,x,y,read}=await setup(T,backend,grab);
  const S=T.TSL, group=new T.ClippingGroup(), mat=new T.MeshBasicNodeMaterial();
  scene.add(group);
  group.add(mesh);
  mesh.material=mat;
  group.clippingPlanes.push(x,y);
  const result={automatic:read()};
  mat.colorNode=S.Fn(()=>{
    S.clipping().toStack();
    return S.vec3(1,0,0);
  })();
  mat.needsUpdate=true;
  result.explicit=read();
  group.clipIntersection=true;
  mat.colorNode=null;
  mat.outputNode=S.Fn(()=>{
    S.clippingAlpha().toStack();
    return S.vec4(S.vec3(S.diffuseColor.a),1);
  })();
  mat.needsUpdate=true;
  result.alpha=read();
  x.constant=-.53125;
  result.edge=read();
  x.constant=0;
  group.clipIntersection=false;
  mat.outputNode=null;
  group.clippingPlanes=[x];
  mat.colorNode=null;
  mat.positionNode=S.Fn(()=>{
    S.hardwareClipping().toStack();
    return S.positionLocal;
  })();
  mat.needsUpdate=true;
  result.vertex=read();
  x.constant=-.7;
  result.moved=read();
  geometry.dispose();
  mat.dispose();
  r.dispose();
  return result;
}

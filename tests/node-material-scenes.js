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

export async function variants(T,backend,grab) {
  const S=T.TSL,result={}, r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(64,64);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const angle=S.uniform(0),scale=S.uniform(new T.Vector2(1,1));
  const origin=S.uniform(new T.Vector3());
  const spriteMat=new T.SpriteNodeMaterial({rotationNode:angle,scaleNode:scale,positionNode:origin,
    colorNode:S.vec3(1,0,0)});
  const scene=new T.Scene(),group=new T.Group(),sprite=new T.Sprite(spriteMat);
  scene.add(group);
  group.add(sprite);
  sprite.scale.set(.75,.375,1);
  sprite.center.set(0,.5);
  group.rotation.y=Math.PI/3;
  function frame(c=camera) {
    r.render(scene,c);
    return grab(r,64);
  }
  function bounds(name,c) {
    const pixels=frame(c);
    let x0=64,y0=64,x1=-1,y1=-1,total=0;
    for (let y=0;y<64;++y) for (let x=0;x<64;++x) if (pixels[4*(64*y+x)]>127) {
      x0=Math.min(x,x0); x1=Math.max(x,x1);
      y0=Math.min(y,y0); y1=Math.max(y,y1);
      total++;
    }
    result[name]=[x0,y0,x1,y1,total];
  }
  bounds("anchored");
  angle.value=Math.PI/2;
  bounds("rotated");
  scale.value.set(.5,2);
  bounds("scaled");
  origin.value.x=-.5;
  bounds("offset");
  origin.value.x=0;
  angle.value=0;
  scale.value.set(1,1);
  sprite.center.set(.5,.5);
  const perspective=new T.PerspectiveCamera(90,1,.1,10);
  perspective.position.z=2;
  bounds("near",perspective);
  spriteMat.sizeAttenuation=false;
  bounds("fixed",perspective);
  perspective.position.z=4;
  bounds("far",perspective);
  sprite.material=new T.SpriteMaterial({sizeAttenuation:false});
  bounds("classic",perspective);
  scene.remove(group);
  const dash=S.uniform(.25),gap=S.uniform(.25),offset=S.uniform(0),factor=S.uniform(1);
  const dashed=new T.LineDashedNodeMaterial({
    dashSizeNode:dash,gapSizeNode:gap,offsetNode:offset,dashScaleNode:factor,
    colorNode:S.vec3(0,1,0),
  });
  const geometry=new T.BufferGeometry().setFromPoints([
    new T.Vector3(-1,1/64,0),new T.Vector3(1,1/64,0)]);
  const line=new T.Line(geometry,dashed);
  line.computeLineDistances();
  scene.add(line);
  function pattern(name) {
    const pixels=frame();
    result[name]=Array.from({length:16},(_,i)=>{
      const x=i*4+1;
      return +[30,31,32,33].some(y=>pixels[4*(y*64+x)+1]>127);
    });
  }
  pattern("dash");
  offset.value=.25;
  pattern("inverse");
  factor.value=2;
  pattern("dense");
  dash.value=.125;
  gap.value=.375;
  factor.value=1;
  offset.value=0;
  pattern("short");
  line.material=new T.LineDashedNodeMaterial({dashOffset:.25,dashSize:.25,gapSize:.25});
  pattern("defaults");
  scene.remove(line);
  scene.background=new T.Color(0xffffff);
  const opacity=S.uniform(.5);
  const receiver=new T.Mesh(new T.PlaneGeometry(2,2),
    new T.ShadowNodeMaterial({colorNode:S.vec3(1,0,0),opacityNode:opacity}));
  receiver.receiveShadow=true;
  const caster=new T.Mesh(new T.BoxGeometry(.5,.5,.5),new T.MeshBasicMaterial());
  caster.position.set(.5,0,1);
  caster.castShadow=true;
  const sun=new T.DirectionalLight(0xffffff,Math.PI);
  sun.position.set(1,0,1);
  sun.castShadow=true;
  sun.shadow.mapSize.set(256,256);
  sun.shadow.camera.far=20;
  scene.add(receiver,caster,sun,sun.target);
  r.shadowMap.enabled=true;
  function shadow(name) {
    // The test requests several renders in one event-loop turn. Advance the
    // frame to invalidate the once-per-frame shadow pass after a scene edit.
    r.inspector.nodeFrame.update();
    const pixels=frame();
    result[name]=[16,30].flatMap(y=>pixels.slice(4*(y*64+16),4*(y*64+16)+3));
  }
  shadow("half");
  opacity.value=1;
  shadow("solid");
  caster.visible=false;
  shadow("open");
  for (const res of [spriteMat,sprite.geometry,sprite.material,dashed,geometry,line.material,
    receiver.material,receiver.geometry,caster.material,caster.geometry,sun.shadow,r]) res.dispose();
  return result;
}

export async function scattering(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL, result={}, scene=new T.Scene();
  const view=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z=2;
  const sun=new T.DirectionalLight(0xffffff,.8);
  sun.position.set(.04,0,-1);
  const m=new T.MeshSSSNodeMaterial({color:0x224422,roughness:.7});
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),m);
  scene.add(mesh,sun);
  const read=name=>{
    r.render(scene,view);
    const bytes=grab(r,32);
    result[name]=[8,24].flatMap(x=>bytes.slice(4*(16*32+x),4*(16*32+x)+3));
  };
  read("off");
  const tint=S.uniform(new T.Color(.75,.25,.1));
  m.thicknessColorNode=tint;
  m.needsUpdate=true;
  read("backlit");
  tint.value.setRGB(.4,.7,.15);
  sun.position.set(.6,0,-1);
  read("oblique");
  m.thicknessPowerNode=S.float(4);
  m.thicknessScaleNode=S.float(6);
  m.thicknessDistortionNode=S.float(.25);
  m.thicknessAttenuationNode=S.uniform(.2);
  m.thicknessAmbientNode=S.float(.05);
  m.thicknessColorNode=S.uv().x.mul(tint);
  m.needsUpdate=true;
  read("gradient");
  sun.position.set(.15,.4,1);
  read("lit");
  sun.visible=false;
  const lamp=new T.PointLight(0xffffff,.75,4,2);
  lamp.position.set(0,0,-1);
  scene.add(lamp);
  read("point");
  m.thicknessAttenuationNode.value=.1;
  read("attenuated");
  m.thicknessColorNode=null;
  m.needsUpdate=true;
  read("disabled");
  mesh.geometry.dispose();
  m.dispose();
  r.dispose();
  return result;
}

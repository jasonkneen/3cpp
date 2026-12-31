export async function measure(T,backend,grab) {
  const r = new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL, {vec3,vec4,vec2,float}=S;
  const ortho = new T.OrthographicCamera(-1,1,1,-1,.25,10);
  const perspective = new T.PerspectiveCamera(Math.atan(1/3)*360/Math.PI,1,.25,10);
  ortho.position.z=perspective.position.z=3;
  const m = new T.MeshBasicNodeMaterial(), mesh=new T.Mesh(new T.PlaneGeometry(2,2),m);
  const scene = new T.Scene().add(mesh);
  const values = {};
  function group(list) {
    let node = list.at(-1)[1];
    for (let j=list.length-2;j>=0;j--)
      node=S.uv().x.lessThan((j+1)/8).select(list[j][1],node);
    m.outputColorTransform=false;
    m.fragmentNode=vec4(node,1);
    m.needsUpdate=true;
    return (suffix,camera,x=0,w=32)=>{
      r.render(scene,camera);
      const bytes=grab(r,32);
      list.forEach(([name],i)=>{
        const k=4*(13*32+x+Math.floor((i+.5)*w/8));
        values[name+suffix]=bytes.slice(k,k+3);
      });
    };
  }
  const clip = S.clipSpace;
  const screen=group([
    ["screen",vec3(S.screenUV,S.screenDPR.mul(.5))],
    ["size",vec3(S.screenSize.div(50),S.viewportSize.x.div(50))],
    ["coord",vec3(S.screenCoordinate.div(32),S.viewportSize.y.div(50))],
    ["origin",vec3(S.viewport.xy.div(32),.25)],
    ["uv",vec3(S.viewportUV,.5)],
    ["pixel",vec3(S.viewportCoordinate.div(32),.75)],
    ["clip",vec3(S.getScreenPositionFromClip(clip),clip.z.div(clip.w))],
    ["project",vec3(S.getScreenPosition(S.positionView,S.cameraProjectionMatrix),1)],
  ]);
  screen("",ortho);
  r.setViewport(4,6,24,20);
  screen("Inset",ortho,4,24);
  r.setViewport(0,0,32,32);
  const fromDepth = S.getViewPosition(S.screenUV,S.depth,S.cameraProjectionMatrixInverse);
  const fit = S.getParallaxCorrectNormal(vec3(.2,.1,.8),vec3(2,3,1),vec3(.1,.1,0));
  const shading=group([
    ["depth",vec3(S.depth,S.linearDepth(),S.linearDepth(float(.5)))],
    ["rebuild",fromDepth.mul(vec3(.5,.5,-.25)).add(vec3(.5,.5,0))],
    ["sky",vec3(float(S.isBackgroundDepth(float(1))),float(S.isBackgroundDepth(float(.998))),
      S.projectionDepth(float(.33),S.cameraNear,S.cameraFar))],
    ["fog",vec3(S.rangeFogFactor(float(1),float(5)),S.densityFogFactor(float(.3)),
      S.exponentialHeightFogFactor(float(.24),float(.9)))],
    ["parallax",fit.mul(.4).add(.5)],
    ["log",vec3(S.viewZToLogarithmicDepth(float(-2),float(.1),float(12)),
      S.logarithmicDepthToViewZ(float(.5),float(.1),float(10)).negate().div(4),.5)],
    ["ortho",vec3(S.viewZToReversedOrthographicDepth(float(-3),float(.25),float(10)),
      S.orthographicDepthToViewZ(float(.6),float(.25),float(10)).mul(-.1),.5)],
    ["perspective",vec3(S.viewZToReversedPerspectiveDepth(float(-3),float(.25),float(10)),
      S.perspectiveDepthToViewZ(float(.6),float(.25),float(10)).negate(),.5)],
  ]);
  shading("",ortho);
  shading("Perspective",perspective);
  r.dispose();
  return values;
}

export async function depthPass(T,backend,grab) {
  const r = new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL, camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const geometry=new T.PlaneGeometry(2,2), base=new T.MeshBasicMaterial({color:0x00ff00});
  const m=new T.MeshBasicNodeMaterial({color:0xff0000});
  const quad=new T.Mesh(geometry,m);
  const bg=new T.Mesh(geometry,base);
  bg.position.z=-.5;
  const scene=new T.Scene().add(bg,quad);
  const values={};
  function render(name) {
    r.render(scene,camera);
    const data=grab(r,32);
    for (const [suffix,x] of [["Left",10],["Right",24]]) {
      const k=4*(32*16+x);
      values[name+suffix]=data.slice(k,k+3);
    }
  }
  m.depthNode=S.uniform(.85);
  m.maskNode=S.uv().x.lessThan(.5);
  render("far");
  m.depthNode.value=.15;
  render("near");
  m.outputNode=S.fog(S.vec3(0,.5,1),S.float(.25));
  m.needsUpdate=true;
  render("fog");
  const depthTexture=new T.DepthTexture(32,32);
  const target=new T.RenderTarget(32,32,{depthTexture});
  const sloped=new T.Mesh(new T.PlaneGeometry(4,4),base);
  sloped.rotation.y=.3;
  const blocker=new T.Mesh(new T.PlaneGeometry(1,2),base);
  blocker.position.set(.5,0,1);
  r.setRenderTarget(target);
  r.render(new T.Scene().add(sloped,blocker),camera);
  r.setRenderTarget(null);
  const normal=new T.MeshBasicNodeMaterial();
  normal.fragmentNode=S.vec4(S.getNormalFromDepth(S.screenUV,depthTexture,S.cameraProjectionMatrixInverse).mul(.5).add(.5),1);
  normal.outputColorTransform=false;
  quad.material=normal;
  scene.remove(bg);
  render("recovered");
  const data=grab(r,32);
  for (const x of [15,16]) {
    const k=4*(16*32+x);
    values["edge"+x]=data.slice(k,k+3);
  }
  target.dispose();
  r.dispose();
  return values;
}

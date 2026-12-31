function pixel(r,grab) { return grab(r,16).slice(544,548); }
async function start(T,backend,options={}) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true,alpha:true,...options});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(16,16);
  r.setClearColor(0x000000,1);
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicNodeMaterial());
  scene.add(mesh);
  const result={};
  function render(name,m,grab) {
    mesh.material=m;
    r.render(scene,camera);
    result[name]=pixel(r,grab);
  }
  function end() { mesh.geometry.dispose();r.dispose();return result; }
  return {r,mesh,scene,camera,result,render,end};
}
export async function measure(T,backend,grab) {
  const S=T.TSL,{scene,render,end}=await start(T,backend);
  class Tint extends T.MeshBasicNodeMaterial {
    setupOutput(builder,color) {
      const c=super.setupOutput(builder,color);
      return S.vec4(c.bgr.mul(S.vec3(.5,1,.5)),c.a);
    }
  }
  class ColoredFog extends T.MeshBasicNodeMaterial {
    setupFog(builder,c) { return S.vec4(super.setupFog(builder,c).rgb.mul(.5),c.a); }
  }
  class Opacity extends T.MeshBasicNodeMaterial {
    setupPremultipliedAlpha(builder,c) { return super.setupPremultipliedAlpha(builder,c).bgra; }
  }
  const tint=new Tint({color:new T.Color(.2,.4,.8)});
  render("basic",tint,grab);
  tint.outputNode=S.output.bgra;
  tint.needsUpdate=true;
  render("output",tint,grab);
  tint.contextNode=S.context({getOutput:(value,builder)=>S.vec4(value.rgb.mul(.5),value.a)});
  tint.needsUpdate=true;
  render("context",tint,grab);
  tint.fragmentNode=S.vec4(.8,.4,.2,1);
  tint.needsUpdate=true;
  render("fragment",tint,grab);
  const blend=new Opacity({color:new T.Color(.8,.2,.4),opacity:.5,premultipliedAlpha:true,transparent:true});
  render("premul",blend,grab);
  const haze=new ColoredFog({color:new T.Color(.2,.4,.8),fog:true});
  render("override",haze,grab);
  scene.fog=new T.Fog(0xff0000,1,5);
  render("distance",haze,grab);
  scene.fog=null;
  scene.fogNode=S.fog(S.vec3(0,1,0),S.float(.25));
  render("scene",new ColoredFog({color:new T.Color(.2,.4,.8),fog:true}),grab);
  render("bypass",new ColoredFog({color:new T.Color(.2,.4,.8),fog:false}),grab);
  return end();
}

export async function depth(T,backend,grab) {
  const S=T.TSL,{r,mesh,scene,camera,result,render,end}=await start(T,backend);
  const green=new T.Mesh(mesh.geometry,new T.MeshBasicNodeMaterial({color:0x00ff00}));
  green.position.z=-.5;
  green.renderOrder=1;
  scene.add(green);
  class Offset extends T.MeshBasicNodeMaterial {
    setupDepth(builder) {
      if (!builder.camera?.isOrthographicCamera || builder.object!==mesh || builder.scene!==scene)
        throw Error("Missing depth hook context");
      super.setupDepth(builder);
      S.depth.assign(S.uv().x).toStack();
    }
  }
  const offset=new Offset({color:0xff0000});
  offset.depthNode=S.float(.1);
  render("far",offset,grab);
  result.near=grab(r,16).slice(528,532);
  const plain=new T.MeshBasicNodeMaterial();
  plain.fragmentNode=S.Fn(()=>{
    S.depth.assign(S.float(.8)).toStack();
    return S.vec4(1,0,0,1);
  })();
  render("fragment",plain,grab);
  const depthTexture=new T.DepthTexture(16,16);
  const target=new T.RenderTarget(16,16,{depthTexture});
  target.texture.name="output";
  const inspect=new T.MeshBasicNodeMaterial();
  inspect.fragmentNode=S.vec4(S.texture(depthTexture).rrr,1);
  scene.remove(green);
  const m=new T.MeshBasicNodeMaterial();
  function sample(name) {
    mesh.material=m;
    r.setRenderTarget(target);
    r.setMRT(S.mrt({output:S.output,depth:S.float(.75)}));
    r.render(scene,camera);
    r.setMRT(null);
    r.setRenderTarget(null);
    render(name,inspect,grab);
  }
  sample("mrt");
  m.depthNode=S.float(.25);
  m.needsUpdate=true;
  sample("override");
  target.dispose();
  return end();
}

export async function logDepth(T,backend,grab) {
  const S=T.TSL,{r,mesh,scene,camera,render,end}=await start(T,backend,{logarithmicDepthBuffer:true});
  const depthTexture=new T.DepthTexture(16,16);
  const target=new T.RenderTarget(16,16,{depthTexture});
  const inspect=new T.MeshBasicNodeMaterial();
  inspect.fragmentNode=S.vec4(S.texture(depthTexture).rrr,1);
  const m=mesh.material;
  function sample(name,view) {
    mesh.material=m;
    r.setRenderTarget(target);
    r.render(scene,view);
    r.setRenderTarget(null);
    render(name,inspect,grab);
  }
  sample("ortho",camera);
  const perspective=new T.PerspectiveCamera(60,1,.1,10);
  perspective.position.z=3;
  sample("perspective",perspective);
  m.depthNode=S.float(.125);
  m.needsUpdate=true;
  sample("custom",perspective);
  target.dispose();
  return end();
}

export async function vertex(T,backend,grab) {
  const S=T.TSL,{r,mesh,scene,camera,result,end}=await start(T,backend);
  mesh.geometry.scale(.28,.28,1);
  function sample(key,m) {
    mesh.material=m;
    r.render(scene,camera);
    const pixels=grab(r,16);
    result[key]=[4,8,12].flatMap(x=>pixels.slice(512+x*4,514+x*4));
  }
  class Position extends T.MeshBasicNodeMaterial {
    customProgramCacheKey() { return "Position"+super.customProgramCacheKey(); }
    setupPosition(builder) {
      const value=super.setupPosition(builder);
      S.positionLocal.addAssign(S.vec3(.5,0,0));
      return value;
    }
  }
  class View extends T.MeshBasicNodeMaterial {
    customProgramCacheKey() { return "View"+super.customProgramCacheKey(); }
    setupPositionView(builder) {
      return super.setupPositionView(builder).sub(S.vec3(.5,0,0));
    }
  }
  class Clip extends T.MeshBasicNodeMaterial {
    customProgramCacheKey() { return "Clip"+super.customProgramCacheKey(); }
    setupModelViewProjection(builder) {
      return super.setupModelViewProjection(builder).add(S.vec4(.5,0,0,0));
    }
  }
  class Vertex extends T.MeshBasicNodeMaterial {
    customProgramCacheKey() { return "Vertex"+super.customProgramCacheKey(); }
    setupVertex(builder) {
      return super.setupVertex(builder).sub(S.vec4(.5,0,0,0));
    }
  }
  const local=new Position();
  sample("position",local);
  local.positionNode=S.positionLocal.sub(S.vec3(.5,0,0));
  local.needsUpdate=true;
  sample("combined",local);
  const view=new View();
  view.colorNode=S.vec3(S.positionView.x.add(.5),S.positionLocal.x.add(.5),0);
  sample("view",view);
  sample("clip",new Clip());
  const v=new Vertex();
  sample("vertex",v);
  v.vertexNode=S.cameraProjectionMatrix.mul(S.vec4(S.positionView,1));
  v.needsUpdate=true;
  sample("explicit",v);
  const projected=new T.MeshBasicNodeMaterial();
  projected.vertexNode=S.modelViewProjection.add(S.vec4(.5,0,0,0));
  projected.colorNode=S.vec3(S.clipSpace.x.add(.1),S.modelViewProjection.x.add(.1),0);
  sample("clipSpace",projected);
  const geo=new T.MeshBasicNodeMaterial();
  geo.geometryNode=S.Fn(()=>{ S.positionLocal.addAssign(S.vec3(.5,0,0)); })();
  sample("geometry",geo);
  return end();
}

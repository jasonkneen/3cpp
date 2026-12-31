function pixel(r,grab) { return grab(r,16).slice(544,548); }
async function start(T,backend,options={}) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true,alpha:true,...options});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(16,16);
  r.setClearColor(0x000000,1);
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=3;
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),new (T.MeshBasicNodeMaterial ?? T.MeshBasicMaterial)());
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

export async function pointSprite(T,backend,grab) {
  const S=T.TSL,{r,mesh,scene,camera,result,end}=await start(T,backend);
  scene.remove(mesh);
  const m=new T.PointsNodeMaterial({size:8,color:0xff0000});
  m.positionNode=S.vec3(0);
  const sprite=new T.Sprite(m);
  scene.add(sprite);
  function read(key,view=camera) {
    r.render(scene,view);
    const pixels=grab(r,16);
    let count=0,x0=16,x1=-1,y0=16,y1=-1;
    for(let y=0;y<16;y++) for(let x=0;x<16;x++) {
      if (pixels[(y*16+x)*4]<100) continue;
      count++;
      x0=Math.min(x0,x);
      x1=Math.max(x1,x);
      y0=Math.min(y0,y);
      y1=Math.max(y1,y);
    }
    result[key]=[count,x0,y0,x1,y1];
  }
  read("pixels");
  m.size=4;
  read("live");
  m.sizeNode=S.vec2(8,4);
  m.needsUpdate=true;
  read("wide");
  m.rotationNode=S.float(Math.PI/2);
  m.scaleNode=S.vec2(.5,2);
  m.needsUpdate=true;
  read("rotated");
  const perspective=new T.PerspectiveCamera(60,1,.1,10);
  perspective.position.z=4;
  const attenuated=new T.PointsNodeMaterial({size:4,color:0xff0000,sizeAttenuation:true});
  attenuated.positionNode=S.vec3(0);
  sprite.material=attenuated;
  read("perspective",perspective);
  attenuated.sizeAttenuation=false;
  attenuated.needsUpdate=true;
  read("fixed",perspective);
  class Offset extends T.PointsNodeMaterial {
    setupVertexSprite(builder) {
      return super.setupVertexSprite(builder).add(S.vec4(.5,0,0,0));
    }
  }
  const shifted=new Offset({size:4,color:0xff0000});
  shifted.positionNode=S.vec3(0);
  sprite.material=shifted;
  read("offset");
  const many=new T.PointsNodeMaterial({size:2,color:0xff0000});
  const origins=new T.InstancedBufferAttribute(new Float32Array([-.625,0,0,0,0,0,.625,0,0]),3);
  many.positionNode=S.instancedBufferAttribute(origins,"vec3");
  sprite.material=many;
  sprite.count=3;
  r.info.reset();
  read("instances");
  result.draws=[r.info.render.drawCalls ?? r.info.render.calls];
  sprite.count=0;
  read("empty");
  sprite.geometry.dispose();
  return end();
}

export async function normals(T,backend,grab) {
  const S=T.TSL,{scene,render,end}=await start(T,backend);
  const show=n=>S.vec4(n.mul(.5).add(.5),1);
  const mapped=new T.MeshStandardNodeMaterial();
  mapped.normalNode=S.vec3(.6,0,.8);
  mapped.fragmentNode=show(S.normalView);
  render("view",mapped,grab);
  mapped.fragmentNode=show(S.normalWorld);
  mapped.needsUpdate=true;
  render("world",mapped,grab);
  mapped.fragmentNode=show(S.normalViewGeometry);
  mapped.needsUpdate=true;
  render("geometry",mapped,grab);
  class Tilt extends T.MeshStandardNodeMaterial {
    setupNormal(builder) {
      return super.setupNormal(builder).add(S.vec3(0,.75,0)).normalize();
    }
  }
  const tilt=new Tilt();
  tilt.fragmentNode=show(S.normalView);
  render("override",tilt,grab);
  const nested=new Tilt();
  nested.normalNode=S.normalView.xzy;
  nested.fragmentNode=show(S.normalView);
  render("nested",nested,grab);
  class Coat extends T.MeshPhysicalNodeMaterial {
    setupClearcoatNormal(builder) {
      return super.setupClearcoatNormal(builder).xzy;
    }
  }
  const coat=new Coat({clearcoat:1});
  coat.clearcoatNormalNode=S.vec3(.6,0,.8);
  coat.fragmentNode=show(S.clearcoatNormalView);
  render("coat",coat,grab);
  const light=new T.DirectionalLight(0xffffff,Math.PI);
  light.position.set(0,0,3);
  scene.add(light);
  const diffuse=new T.MeshLambertNodeMaterial({color:new T.Color(.5,.25,.125)});
  diffuse.normalNode=S.vec3(0,.8,.6);
  render("direct",diffuse,grab);
  diffuse.lightsNode=S.lights([light]);
  diffuse.needsUpdate=true;
  render("graph",diffuse,grab);
  const normalPaint=new T.MeshNormalNodeMaterial();
  normalPaint.normalNode=S.vec3(.6,0,.8);
  render("packed",normalPaint,grab);
  return end();
}

export async function surface(T,backend,grab) {
  const S=T.TSL,{scene,render,end}=await start(T,backend);
  const settings={color:new T.Color(.8,.4,.2)};
  class Tint extends T.MeshBasicNodeMaterial {
    customProgramCacheKey() { return "Tint"+super.customProgramCacheKey(); }
    setupDiffuseColor(builder) {
      super.setupDiffuseColor(builder);
      S.diffuseColor.rgb.mulAssign(S.vec3(.25,1,.5));
    }
  }
  class Replace extends T.MeshBasicNodeMaterial {
    customProgramCacheKey() { return "Replace"+super.customProgramCacheKey(); }
    setupDiffuseColor() { S.diffuseColor.assign(S.vec4(.1,.2,.3,1)); }
  }
  class Variants extends Tint {
    customProgramCacheKey() { return "Variants"+super.customProgramCacheKey(); }
    setupVariants(builder) {
      super.setupVariants(builder);
      S.diffuseColor.assign(S.diffuseColor.bgra);
    }
  }
  class Out extends T.MeshBasicNodeMaterial {
    customProgramCacheKey() { return "Out"+super.customProgramCacheKey(); }
    setupOutgoingLight(builder) { return super.setupOutgoingLight(builder).bgr.mul(.5); }
  }
  const base=new Tint(settings);
  render("base",base,grab);
  base.colorNode=S.vec4(.4,.3,.6,.5);
  base.opacityNode=S.float(.5);
  base.transparent=true;
  base.needsUpdate=true;
  render("transparent",base,grab);
  base.alphaTestNode=S.float(.3);
  base.needsUpdate=true;
  render("cut",base,grab);
  render("replace",new Replace({...settings,opacity:.1,alphaTest:.7}),grab);
  render("variant",new Variants(settings),grab);
  const out=new Out(settings);
  render("light",out,grab);
  out.backdropNode=S.vec3(.8,.2,0);
  out.backdropAlphaNode=S.float(.25);
  out.needsUpdate=true;
  render("backdrop",out,grab);
  out.emissiveNode=S.vec3(.1,.2,.3);
  out.needsUpdate=true;
  render("emission",out,grab);
  out.fragmentNode=S.vec4(.1,.2,.3,1);
  out.needsUpdate=true;
  render("fragment",out,grab);
  const lamp=new T.DirectionalLight(0xffffff,Math.PI*.5);
  lamp.position.set(0,0,1);
  scene.add(lamp);
  const lit=new T.MeshLambertNodeMaterial(settings);
  lit.backdropNode=S.vec3(.4,0,.6);
  lit.backdropAlphaNode=S.float(.5);
  render("lit",lit,grab);
  class Adjust extends T.MeshLambertNodeMaterial {
    customProgramCacheKey() { return "Adjust"+super.customProgramCacheKey(); }
    setupLighting(builder) {
      return super.setupLighting(builder).bgr.mul(.5);
    }
  }
  const adjust=new Adjust(settings);
  adjust.emissiveNode=S.vec3(.1,.05,.2);
  render("lighting",adjust,grab);
  return end();
}

export async function specular(T,backend,grab) {
  const S=T.TSL,{scene,render,end}=await start(T,backend);
  const settings={color:new T.Color(.6,.3,.2),metalness:.25,roughness:.6};
  class Standard extends T.MeshStandardNodeMaterial {
    customProgramCacheKey() { return "Standard"+super.customProgramCacheKey(); }
    setupSpecular() {
      super.setupSpecular();
      S.specularColor.mulAssign(S.vec3(.5,1,.25));
      S.specularColorBlended.mulAssign(S.vec3(.5,1,.25));
      S.specularF90.assign(.4);
    }
  }
  class Physical extends T.MeshPhysicalNodeMaterial {
    customProgramCacheKey() { return "Physical"+super.customProgramCacheKey(); }
    setupVariants(builder) {
      super.setupVariants(builder);
      S.roughness.mulAssign(.5);
      S.diffuseContribution.mulAssign(.5);
      S.clearcoat.mulAssign(.5);
    }
  }
  class Phong extends T.MeshPhongNodeMaterial {
    customProgramCacheKey() { return "Phong"+super.customProgramCacheKey(); }
    setupVariants(builder) {
      super.setupVariants(builder);
      S.shininess.addAssign(2);
      S.specularColor.mulAssign(.5);
    }
  }
  const standard=new Standard(settings);
  const physical=new Physical({...settings,ior:1.7,clearcoat:.8,clearcoatRoughness:.3,
    specularColor:new T.Color(.7,.8,.9),specularIntensity:.75});
  const phong=new Phong({color:settings.color,shininess:6,specular:new T.Color(.3,.2,.1)});
  function output(name,material,color) {
    material.outputNode=S.vec4(color,1);
    material.needsUpdate=true;
    render(name,material,grab);
  }
  output("standard",standard,S.vec3(S.specularColor.r.mul(10),S.specularColorBlended.g,S.specularF90));
  output("physical",physical,S.vec3(S.roughness,S.diffuseContribution.r,S.clearcoat));
  output("fresnel",physical,S.vec3(S.specularColor.r.mul(10),S.specularColorBlended.g,S.specularF90));
  output("phong",phong,S.vec3(S.shininess.mul(.1),S.specularColor.rg));
  const lamp=new T.DirectionalLight(0xffffff,.8);
  lamp.position.set(.25,0,1);
  scene.add(lamp);
  for (const [name,m] of Object.entries({standard,physical,phong})) {
    m.outputNode=null;
    m.needsUpdate=true;
    render(name+"Lit",m,grab);
    m.lightsNode=S.lights([lamp]);
    m.needsUpdate=true;
    render(name+"Graph",m,grab);
  }
  return end();
}

// Shadow materials must offer the anchors of Three's depth and distance
// shaders, spelled the same way, so edits written for them still apply.
export async function depthHooks(T,backend) {
  const {r,mesh,scene,camera,result,end}=await start(T,backend);
  const target=new T.WebGLRenderTarget(16,16);
  const vertex=["common","uv_pars_vertex","displacementmap_pars_vertex","morphtarget_pars_vertex","skinning_pars_vertex",
    "clipping_planes_pars_vertex","uv_vertex","begin_vertex","morphtarget_vertex","skinning_vertex",
    "displacementmap_vertex","project_vertex","clipping_planes_vertex"];
  const fragment=["common","uv_pars_fragment","map_pars_fragment","alphamap_pars_fragment","alphatest_pars_fragment",
    "alphahash_pars_fragment","clipping_planes_pars_fragment","clipping_planes_fragment","map_fragment",
    "alphamap_fragment","alphatest_fragment","alphahash_fragment"];
  const count=(text,names)=>names.filter(name=>text.includes("#include <"+name+">")).length;
  mesh.geometry.scale(.4,1,1);
  r.setRenderTarget(target);
  r.setClearColor(0x000000,0);
  for (const [name,Material] of [["depth",T.MeshDepthMaterial],["distance",T.MeshDistanceMaterial]]) {
    const m=mesh.material=new Material();
    // Three reads the distance range from the light of its shadow pass.
    if (name==="distance") {
      if (m.uniforms) Object.assign(m,{nearDistance:-1,farDistance:2});
      else r.properties.get(m).light={matrixWorld:new T.Matrix4(),shadow:{camera:{near:-1,far:2}}};
    }
    m.onBeforeCompile=shader=>{
      result[name+"Anchors"]=[count(shader.vertexShader,vertex),count(shader.fragmentShader,fragment),
        +shader.vertexShader.includes("void main() {"),+shader.fragmentShader.includes("void main() {")];
      shader.uniforms.hookShift={value:.5};
      shader.vertexShader=shader.vertexShader
        .replace("#include <common>","#include <common>\nuniform float hookShift;varying vec3 hookPosition;\nvec3 shifted(){return position+vec3(hookShift,0.,0.);}")
        .replace("#include <begin_vertex>","vec3 transformed=shifted();\nhookPosition=transformed;");
      shader.fragmentShader=shader.fragmentShader
        .replace("#include <common>","#include <common>\nvarying vec3 hookPosition;")
        .replace("void main() {","void main() {\nif(hookPosition.x>.5)discard;");
    };
    r.clear();
    r.render(scene,camera);
    // The quad moves right by half the view and loses its right half.
    const row=await r.readRenderTargetPixelsAsync(target,0,8,16,1,...(backend==="WebGLRenderer" ? [new Uint8Array(64)] : []));
    result[name]=[3,9,11,13].map(x=>row[4*x]+row[4*x+1]+row[4*x+2]>0 ? 1 : 0);
  }
  r.setRenderTarget(null);
  target.dispose();
  return end();
}

export async function shadowHooks(T,backend,grab) {
  const {r,mesh:floor,scene,camera,result,end}=await start(T,backend);
  r.shadowMap.enabled=true;
  floor.material=new T.MeshLambertMaterial();
  floor.receiveShadow=true;
  const light=new T.DirectionalLight(0xffffff,Math.PI);
  light.position.set(0,0,5);
  light.castShadow=true;
  light.shadow.mapSize.set(64,64);
  Object.assign(light.shadow.camera,{left:-1,right:1,top:1,bottom:-1,near:.1,far:10});
  light.shadow.camera.updateProjectionMatrix();
  const caster=new T.Mesh(new T.PlaneGeometry(.8,2),new T.MeshBasicMaterial({colorWrite:false,depthWrite:false,side:T.DoubleSide}));
  caster.position.z=1;
  caster.castShadow=true;
  const depth=caster.customDepthMaterial=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking});
  depth.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader
      .replace("#include <common>","#include <common>\nvec3 moved(){return position+vec3(.5,0.,0.);}")
      .replace("#include <begin_vertex>","vec3 transformed=moved();");
  };
  scene.add(light,caster);
  r.render(scene,camera);
  const pixels=grab(r,16);
  result.shadow=[2,6,11,14].map(x=>pixels[(8*16+x)*4]>128 ? 1 : 0);
  return end();
}

// One material drawn by a plain mesh, a morphed mesh and copies with and
// without colours needs a program for each. Drawing one must not discard the
// others, and a value set through the last hook call reaches all of them.
export async function variants(T,backend,grab) {
  const {r,mesh:plain,scene,camera,result,end}=await start(T,backend);
  const g=plain.geometry.scale(.2,1,1);
  const m=plain.material=new T.MeshBasicMaterial();
  let builds=0,last,strength="1.";
  m.onBeforeCompile=shader=>{
    builds++;
    last=shader;
    shader.uniforms.hookTint={value:new T.Color(0,1,0)};
    shader.fragmentShader=shader.fragmentShader
      .replace("#include <common>","#include <common>\nuniform vec3 hookTint;")
      .replace("#include <opaque_fragment>","outgoingLight=hookTint*"+strength+";\n#include <opaque_fragment>");
  };
  m.customProgramCacheKey=()=>strength;
  const shape=g.clone();
  shape.morphAttributes.position=[g.attributes.position.clone()];
  const morphed=new T.Mesh(shape,m);
  const copies=new T.InstancedMesh(g,m,1),colored=new T.InstancedMesh(g,m,1);
  for (const o of [copies,colored]) o.setMatrixAt(0,new T.Matrix4());
  colored.setColorAt(0,new T.Color(1,1,1));
  const objects=[plain,morphed,copies,colored];
  let programs=[],values=[];
  objects.forEach((o,i)=>{
    o.position.x=-.75+.5*i;
    o.onAfterRender=()=>{
      const p=r.properties.get(m);
      programs.push(p.currentProgram);
      values.push(+(p.uniforms.hookTint===last.uniforms.hookTint));
    };
    scene.add(o);
  });
  const frame=()=>{
    builds=0;
    programs=[];
    values=[];
    r.render(scene,camera);
    const pixels=grab(r,16);
    return [2,6,10,14].flatMap(x=>pixels.slice((8*16+x)*4,(8*16+x)*4+3));
  };
  frame();
  const first=programs;
  result.first=[builds,new Set(first).size];
  result.still=[frame(),frame()].map(()=>builds);
  result.programs=[...programs.map((p,i)=>+(p===first[i])),...values];
  last.uniforms.hookTint.value.set(0,0,1);
  result.live=frame();
  last.uniforms.hookTint={value:new T.Color(1,0,0)};
  result.replaced=frame();
  result.reused=[builds];
  strength=".5";
  m.needsUpdate=true;
  result.edited=frame();
  result.rebuilt=[builds,new Set(programs).size];
  frame();
  result.settled=[builds];
  return end();
}

// The same for node materials, whose programs also depend on the geometry's
// attributes, the render target's outputs and the version of each output graph.
export async function graphVariants(T,backend,grab) {
  const S=T.TSL,{r,mesh,scene,camera,result,end}=await start(T,backend);
  const g=mesh.geometry.scale(.4,1,1),m=mesh.material;
  let builds=0;
  m.onBeforeCompile=()=>{ builds++; };
  const mark=S.attribute("mark","float");
  m.colorNode=S.vec3(S.uv().x.mul(0).add(1),mark,0);
  g.setAttribute("mark",new T.Float32BufferAttribute([1,1,1,1],1));
  const other=new T.Mesh(g.clone(),m);
  other.geometry.setAttribute("extra",new T.Float32BufferAttribute([1,1,1,1],1));
  mesh.position.x=-.5;
  other.position.x=.5;
  scene.add(other);
  const target=new T.RenderTarget(16,16,{count:2});
  target.textures[0].name="output";
  target.textures[1].name="mask";
  const level=S.uniform(.5);
  const one=S.mrt({output:S.output,mask:S.vec4(level)}),two=S.mrt({output:S.output,mask:S.vec4(1)});
  const show=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicNodeMaterial());
  show.material.colorNode=S.texture(target.textures[1]).rgb;
  const view=new T.Scene().add(show);
  let mask;
  function frame() {
    builds=0;
    for (const outputs of [one,two,one]) {
      r.setRenderTarget(target);
      r.setMRT(outputs);
      r.render(scene,camera);
    }
    r.setMRT(null);
    r.setRenderTarget(null);
    r.render(scene,camera);
    const count=builds;
    r.render(view,camera);
    mask=grab(r,16).slice((8*16+4)*4,(8*16+4)*4+3);
    return count;
  }
  frame();
  result.still=[frame(),frame()];
  result.mask=mask;
  one.outputs.mask=S.vec4(.25);
  one.needsUpdate=true;
  result.changed=[Math.min(1,frame()),frame()];
  result.changedMask=mask;
  m.colorNode=S.vec3(0,0,1);
  m.needsUpdate=true;
  result.edited=[Math.min(1,frame()),frame()];
  r.render(scene,camera);
  result.color=grab(r,16).slice((8*16+4)*4,(8*16+4)*4+3);
  target.dispose();
  return end();
}

// Hooks that edit Three's own chunk text, such as an atlas remap, replace the
// include. The engine must then sample through that text and not once more.
export async function chunkHooks(T,backend,grab) {
  const {scene,render,end}=await start(T,backend);
  const light=new T.DirectionalLight(0xffffff,2);
  light.position.set(.6,.4,1);
  scene.add(light);
  const pack=(...pixels)=>{
    const t=new T.DataTexture(new Uint8Array(pixels.flatMap(p=>[...p,255])),2,2);
    t.needsUpdate=true;
    return t;
  };
  // Only the first texel is inside the remapped quarter of each texture.
  const map=pack([204,128,51],[255,0,255],[255,0,255],[255,0,255]);
  const surface=pack([0,153,102],[0,255,255],[0,255,255],[0,255,255]);
  const normal=pack([192,128,230],[0,128,128],[0,128,128],[0,128,128]);
  const settings={map,roughnessMap:surface,metalnessMap:surface,normalMap:normal,normalScale:new T.Vector2(.8,.5)};
  const m=new T.MeshStandardMaterial({...settings,color:0xeeddcc,roughness:.9,metalness:.7});
  const replaced=(edit,keys)=>shader=>{
    shader.fragmentShader=shader.fragmentShader.replace("#include <common>",
      "#include <common>\nvec2 atlasUv(vec2 uv){return .25+uv*.01;}");
    for (const [chunk,uv] of keys)
      shader.fragmentShader=shader.fragmentShader.replace("#include <"+chunk+">",()=>edit(T.ShaderChunk[chunk],uv));
  };
  const keys=[["map_fragment","vMapUv"],["normal_fragment_maps","vNormalMapUv"],
    ["roughnessmap_fragment","vRoughnessMapUv"],["metalnessmap_fragment","vMetalnessMapUv"]];
  m.onBeforeCompile=replaced((text,uv)=>text.replaceAll(", "+uv+" )",", atlasUv("+uv+") )"),keys);
  render("atlas",m,grab);
  const one=new T.MeshBasicMaterial({map});
  one.onBeforeCompile=replaced(()=>"diffuseColor.rgb*=.5;",[keys[0]]);
  render("dropped",one,grab);
  const mixed=new T.MeshStandardMaterial({color:0xeeddcc,roughnessMap:surface,normalMap:normal});
  mixed.onBeforeCompile=replaced(()=>"float roughnessFactor=.4;",[keys[2]]);
  mixed.normalMap.repeat.set(.1,.1);
  render("mixed",mixed,grab);
  return end();
}

export async function cubeVertex(T,backend,grab) {
  const {mesh,scene,result,r,end}=await start(T,backend);
  scene.remove(mesh);
  const camera=new T.PerspectiveCamera(90,1,.1,10);
  const m=new T.ShaderMaterial({vertexShader:T.ShaderChunk.cube_vert,side:T.BackSide,depthTest:false,
    fragmentShader:"varying vec3 vWorldDirection;void main(){gl_FragColor=vec4(normalize(vWorldDirection)*.5+.5,1.);}"});
  const box=new T.Mesh(new T.BoxGeometry(5,5,5),m);
  box.rotation.y=.3;
  scene.add(box);
  r.render(scene,camera);
  const pixels=grab(r,16);
  result.corner=pixels.slice(0,4);
  result.center=pixels.slice((8*16+8)*4,(8*16+8)*4+4);
  return end();
}

// Hooks guard their own samples with Three's feature macros and read its map
// names. Each keeps the include, so the engine still samples the map as well.
export async function mapNames(T,backend,grab) {
  const {scene,render,end}=await start(T,backend);
  const light=new T.DirectionalLight(0xffffff,2);
  light.position.set(.6,.4,1);
  scene.add(light);
  // The transform picks the second texel. Without it hooks see the first.
  const pack=(...pixels)=>{
    const t=new T.DataTexture(new Uint8Array(pixels.flatMap(p=>[...p,255])),2,2);
    t.repeat.set(.1,.1);
    t.offset.set(.6,.1);
    t.needsUpdate=true;
    return t;
  };
  const other=[255,255,255];
  const map=pack([0,0,0],[204,128,51],other,other);
  const add=(chunk,text,head="")=>shader=>{
    shader.fragmentShader=shader.fragmentShader.replace("void main() {",head+"\nvoid main() {")
      .replace("#include <"+chunk+">","#include <"+chunk+">\n"+text);
  };
  const basic=new T.MeshBasicMaterial({map});
  basic.onBeforeCompile=add("color_fragment",
    "#ifdef USE_MAP\ndiffuseColor.rgb*=texture2D( map, vMapUv ).gbr;\n#endif");
  basic.customProgramCacheKey=()=>"map";
  render("map",basic,grab);
  const helper=new T.MeshBasicMaterial({map});
  helper.onBeforeCompile=add("color_fragment","diffuseColor.rgb=mapped().brg;","vec3 mapped(){return texture2D( map, vMapUv ).rgb;}");
  helper.customProgramCacheKey=()=>"helper";
  render("helper",helper,grab);
  const plain=new T.MeshBasicMaterial({color:0x336699});
  plain.onBeforeCompile=add("color_fragment","#ifdef USE_MAP\ndiffuseColor.rgb=vec3(1.);\n#endif");
  render("plain",plain,grab);
  const lit=new T.MeshStandardMaterial({color:0x000000,emissive:0xffffff,
    emissiveMap:pack([0,0,0],[102,51,26],other,other),
    roughnessMap:pack([0,0,0],[0,128,0],other,other),metalnessMap:pack([0,0,0],[0,0,204],other,other),
    aoMap:pack([0,0,0],[77,0,0],other,other),alphaMap:pack([0,0,0],[0,230,0],other,other),
    normalMap:pack([0,0,0],[128,128,255],other,other)});
  lit.onBeforeCompile=add("emissivemap_fragment",`
#ifdef USE_EMISSIVEMAP
  totalEmissiveRadiance+=texture2D( emissiveMap, vEmissiveMapUv ).gbr;
#endif
#if defined( USE_ROUGHNESSMAP ) && defined( USE_METALNESSMAP )
  totalEmissiveRadiance.r+=.25*texture2D( roughnessMap, vRoughnessMapUv ).g;
  totalEmissiveRadiance.g+=.25*texture2D( metalnessMap, vMetalnessMapUv ).b;
#endif
#if defined( USE_AOMAP ) && defined( USE_ALPHAMAP )
  totalEmissiveRadiance.b+=.5*texture2D( aoMap, vAoMapUv ).r*texture2D( alphaMap, vAlphaMapUv ).g;
#endif
#if defined( USE_NORMALMAP ) && defined( USE_NORMALMAP_TANGENTSPACE )
  totalEmissiveRadiance.b+=.25*texture2D( normalMap, vNormalMapUv ).b;
#endif`);
  render("lit",lit,grab);
  return end();
}

// A material's own defines switch parts of its hooks on, as Three does.
export async function hookDefines(T,backend,grab) {
  const {render,end}=await start(T,backend);
  for (const [name,Type] of [["basic",T.MeshBasicMaterial],["standard",T.MeshStandardMaterial]]) {
    const m=new Type({color:name==="basic" ? 0xffffff : 0x000000});
    m.defines={...m.defines,PATTERN:2,PAINTED:"",OFF:false,USE_COLOR:""};
    m.vertexColors=true;
    m.onBeforeCompile=shader=>{
      shader.vertexShader=shader.vertexShader.replace("#include <common>","#include <common>\nvarying float vDefined;")
        .replace("#include <begin_vertex>","#include <begin_vertex>\nvDefined=0.;\n#if PATTERN == 2\nvDefined=.5;\n#endif");
      shader.fragmentShader=shader.fragmentShader.replace("#include <common>","#include <common>\nvarying float vDefined;")
        .replace("#include <opaque_fragment>",`outgoingLight=vec3(0.,0.,vDefined);
#ifdef PAINTED
  outgoingLight.r=.25*float(PATTERN);
#endif
#ifdef OFF
  outgoingLight.g=1.;
#endif
#include <opaque_fragment>`);
    };
    render(name,m,grab);
  }
  return end();
}

// The places Three's lit materials offer after the surface colour is known.
export async function fragmentAnchors(T,backend,grab) {
  const {scene,render,end}=await start(T,backend);
  const sun=new T.DirectionalLight(0xffeedd,2);
  sun.position.set(.6,.4,1);
  const lamp=new T.PointLight(0x88aaff,3);
  lamp.position.set(-.5,.5,1);
  scene.add(sun,lamp,new T.AmbientLight(0x99aacc,1));
  function draw(name,Type,edits,settings) {
    const m=new Type({color:0xaa8866,...settings});
    m.onBeforeCompile=shader=>{
      for (const [chunk,text] of edits)
        shader.fragmentShader=shader.fragmentShader.replace("#include <"+chunk+">",()=>text);
    };
    m.customProgramCacheKey=()=>name;
    render(name,m,grab);
  }
  const after=(chunk,text)=>[chunk,"#include <"+chunk+">\n"+text], before=(chunk,text)=>[chunk,text+"\n#include <"+chunk+">"];
  const Standard=T.MeshStandardMaterial,Lambert=T.MeshLambertMaterial;
  draw("cut",T.MeshBasicMaterial,[after("clipping_planes_fragment","if(gl_FragCoord.x>4.)discard;")]);
  draw("dither",T.MeshBasicMaterial,[after("dithering_fragment","gl_FragColor=vec4(gl_FragColor.gbr*.5,1.);")]);
  draw("opaque",Standard,[after("opaque_fragment","gl_FragColor.rgb=gl_FragColor.brg;")]);
  draw("tilted",Standard,[after("normal_fragment_begin","normal=normalize(normal+vec3(.7,0.,0.));nonPerturbedNormal=normal;")]);
  const steady="float faceDirection=1.;\nvec3 normal=vec3(0.,.6,.8);\nvec3 nonPerturbedNormal=normal;";
  draw("steady",Lambert,[["normal_fragment_begin",steady]]);
  draw("steadyFlat",Lambert,[["normal_fragment_begin",steady]],{flatShading:true});
  // Edits of the chunk's own text, such as a baked shadow on the sun alone.
  const chunk=T.ShaderChunk.lights_fragment_begin
    .replace(/(getDirectionalLightInfo\(\s*directionalLight\s*,\s*directLight\s*\)\s*;)/g,"$1\n  directLight.color *= .25;")
    .replace(/(getDirectionalLightInfo\(\s*directionalLights\[0\]\s*,\s*directLight\s*\)\s*;)/g,"$1\n  directLight.color *= .25;");
  draw("sunOnly",Standard,[["lights_fragment_begin",chunk]]);
  draw("ambientOnly",Lambert,[after("lights_fragment_begin","irradiance=irradiance.brg*2.;")]);
  const gathered=`reflectedLight.directDiffuse*=.5;reflectedLight.directSpecular*=2.;
#if defined( RE_IndirectDiffuse )
  irradiance=irradiance*.5+vec3(.9,.3,0.);iblIrradiance+=vec3(0.,.4,.1);
#endif
#if defined( RE_IndirectSpecular )
  radiance+=vec3(.2,.4,.8);
#endif`;
  draw("gathered",Standard,[before("lights_fragment_end",gathered)],{roughness:.6,metalness:.5});
  draw("gatheredLambert",Lambert,[before("lights_fragment_end",gathered)]);
  draw("coat",T.MeshPhysicalMaterial,[before("lights_fragment_end",
    "clearcoatSpecularDirect*=.25;clearcoatRadiance+=vec3(.9,.6,0.);")],{clearcoat:1,clearcoatRoughness:.4});
  draw("reflected",Standard,[after("normal_fragment_maps","normal=normalize(normal+vec3(0.,.7,0.));"),
    after("aomap_fragment",`reflectedLight.indirectDiffuse=reflectedLight.indirectDiffuse.gbr+vec3(.1,0.,0.);
      reflectedLight.indirectSpecular+=vec3(0.,.1,0.);
      totalEmissiveRadiance+=geometryNormal*.2+geometryViewDir*vec3(.0,.0,.1);`)]);
  return end();
}

// Skinning follows begin_vertex, so hooks there see and move the bind pose.
export async function vertexAnchors(T,backend,grab) {
  const {scene,mesh,camera,r,result,end}=await start(T,backend);
  scene.remove(mesh);
  const g=new T.PlaneGeometry(1,1);
  const index=[],weight=[];
  for (let i=0;i<4;i++) { index.push(0,1,0,0);weight.push(.25,.75,0,0); }
  g.setAttribute("skinIndex",new T.Uint16BufferAttribute(index,4));
  g.setAttribute("skinWeight",new T.Float32BufferAttribute(weight,4));
  const shifted=g.attributes.position.clone();
  for (let i=0;i<4;i++) shifted.setX(i,shifted.getX(i)+.5);
  function draw(name,m,hook,{skinned=true,morph=false}={}) {
    const geometry=morph ? g.clone() : g;
    if (morph) geometry.morphAttributes.position=[shifted];
    m.onBeforeCompile=hook;
    m.customProgramCacheKey=()=>name;
    const o=skinned ? new T.SkinnedMesh(geometry,m) : new T.Mesh(geometry,m);
    if (skinned) {
      const bones=[new T.Bone(),new T.Bone()];
      o.add(...bones);
      o.bind(new T.Skeleton(bones));
      // Both bones turn a quarter, so x becomes y and the normal tips over.
      for (const b of bones) b.rotation.z=Math.PI/2;
      bones[0].position.x=bones[1].position.x=.25;
    }
    if (morph) { o.updateMorphTargets();o.morphTargetInfluences[0]=1; }
    scene.add(o);
    r.render(scene,camera);
    scene.remove(o);
    result[name]=grab(r,16);
  }
  const probe=(anchor,value)=>shader=>{
    shader.vertexShader="varying vec3 vProbe;\n"+shader.vertexShader.replace("#include <"+anchor+">","#include <"+anchor+">\nvProbe="+value+";");
    shader.fragmentShader="varying vec3 vProbe;\n"+shader.fragmentShader.replace("#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\ntotalEmissiveRadiance=vProbe+.5;");
  };
  const lit=()=>new T.MeshLambertMaterial({color:0x000000});
  // One pixel right of the turned plane's centre tells x from y.
  const at=(name,x,y)=>{ const p=result[name];result[name]=p.slice((y*16+x)*4,(y*16+x)*4+3); };
  draw("bind",lit(),probe("begin_vertex","position"));
  draw("began",lit(),probe("begin_vertex","transformed"));
  draw("skinned",lit(),probe("skinning_vertex","transformed"));
  draw("normal",lit(),probe("defaultnormal_vertex","transformedNormal*.25+normal*.125"));
  draw("weights",lit(),probe("skinning_vertex",`vec3(-.5);
#ifdef USE_SKINNING
  vProbe=vec3(dot(skinWeight,1.-step(.5,abs(skinIndex-1.))),.0,.0)-.25;
#endif
`));
  draw("rigid",lit(),probe("skinning_vertex",`vec3(0.);
#ifdef USE_SKINNING
  vProbe=vec3(.5);
#endif
`),{skinned:false});
  draw("morphBegan",lit(),probe("begin_vertex","transformed"),{morph:true,skinned:false});
  draw("morphed",lit(),probe("morphtarget_vertex","transformed"),{morph:true,skinned:false});
  for (const name of ["bind","began","skinned","normal","weights","rigid"]) at(name,11,9);
  for (const name of ["morphBegan","morphed"]) at(name,13,9);
  // Moving the bind pose along x moves the turned mesh along y.
  const shift=shader=>{ shader.vertexShader=shader.vertexShader.replace("#include <begin_vertex>","#include <begin_vertex>\ntransformed.x+=.5;"); };
  const extent=name=>{
    const p=result[name],box=[16,16,-1,-1];
    for (let y=0;y<16;y++) for (let x=0;x<16;x++) if (p[(y*16+x)*4]+p[(y*16+x)*4+1]+p[(y*16+x)*4+2]>8) {
      box[0]=Math.min(box[0],x);box[1]=Math.min(box[1],y);box[2]=Math.max(box[2],x);box[3]=Math.max(box[3],y);
    }
    result[name]=box;
  };
  draw("moved",new T.MeshBasicMaterial(),shift);
  draw("movedDepth",new T.MeshDepthMaterial({depthPacking:T.BasicDepthPacking}),shift);
  extent("moved");extent("movedDepth");
  return end();
}

// The scene's environment also gives Lambert and Phong surfaces ambient light.
export async function litByEnvironment(T,backend,grab) {
  const {scene,render,end}=await start(T,backend);
  const env=new T.DataTexture(new Uint8Array(Array.from({length:32*16},()=>[204,128,64,255]).flat()),32,16);
  env.mapping=T.EquirectangularReflectionMapping;
  env.colorSpace=T.LinearSRGBColorSpace;
  env.needsUpdate=true;
  scene.environment=env;
  scene.environmentIntensity=.75;
  const color=new T.Color(.8,.9,1);
  render("lambert",new T.MeshLambertMaterial({color}),grab);
  render("phong",new T.MeshPhongMaterial({color,specular:0x000000}),grab);
  render("toon",new T.MeshToonMaterial({color}),grab);
  render("basic",new T.MeshBasicMaterial({color}),grab);
  render("standard",new T.MeshStandardMaterial({color}),grab);
  const light=new T.AmbientLight(0xffffff,.5);
  scene.add(light);
  render("added",new T.MeshLambertMaterial({color}),grab);
  scene.remove(light);
  scene.environment=null;
  render("removed",new T.MeshLambertMaterial({color}),grab);
  return end();
}

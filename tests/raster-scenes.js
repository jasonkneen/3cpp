export async function measure(T,backend,grab) {
  const r = new T[backend]({alpha:false,antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace = T.LinearSRGBColorSpace;
  const size = 32;
  r.setSize(size,size);
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z = 4;
  const material = (x,y,z) => new T.MeshBasicMaterial({color:new T.Color().setRGB(x,y,z)});
  const plane = new T.PlaneGeometry(2,2);
  const bg = new T.Mesh(plane,material(.2,.4,.6));
  const fg = new T.Mesh(plane,material(.8,.5,.3));
  const scene = new T.Scene().add(bg,fg);
  const m = fg.material;
  bg.renderOrder = -1;
  fg.position.z = 1;
  const result = {};
  function check(name) {
    r.render(scene,camera);
    // Read the WebGL drawing buffer directly. drawImage unpremultiplies
    // transparent pixels even when blending was explicitly disabled.
    const gl = r.getContext?.();
    if (gl?.readPixels) {
      const rgba = new Uint8Array(4);
      gl.readPixels(size/2,size/2,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      result[name] = Array.from(rgba.subarray(0,3));
      return;
    }
    const offset = 4*(size/2*size+size/2);
    result[name] = grab(r,size).slice(offset,offset+3);
  }
  for (const depth of ["Never","Always","Less","LessEqual","Equal","GreaterEqual","Greater","NotEqual"]) {
    fg.position.z = 0;
    m.depthFunc = T[depth+"Depth"];
    check("same"+depth);
    fg.position.z = 1;
    check("near"+depth);
  }
  m.depthFunc = T.LessDepth;
  fg.position.z = 0;
  m.polygonOffset = true;
  m.polygonOffsetUnits = -128;
  check("biased");
  m.polygonOffsetUnits = 128;
  check("unbiased");
  m.polygonOffset = false;
  fg.position.z = 1;
  m.depthFunc = T.LessEqualDepth;
  bg.material.colorWrite = false;
  fg.position.z = -1;
  check("depthOnly");
  fg.position.z = 1;
  bg.material.colorWrite = true;
  m.colorWrite = false;
  check("hidden");
  m.colorWrite = true;
  // The opaque variant in the reference renderer fixes alpha to 1.
  m.transparent = true;
  m.needsUpdate = true;
  m.depthWrite = false;
  m.opacity = .5;
  for (const mode of ["No","Normal","Additive"]) {
    m.blending = T[mode+"Blending"];
    check(mode);
  }
  m.premultipliedAlpha = true;
  m.needsUpdate = true;
  for (const mode of ["Normal","Additive","Subtractive","Multiply"]) {
    m.blending = T[mode+"Blending"];
    check("premul"+mode);
  }
  m.premultipliedAlpha = false;
  m.needsUpdate = true;
  m.blending = T.CustomBlending;
  m.blendSrc = m.blendDst = T.OneFactor;
  m.blendSrcAlpha = T.ZeroFactor;
  m.blendDstAlpha = T.OneFactor;
  m.blendEquationAlpha = T.AddEquation;
  for (const equation of ["Add","Subtract","ReverseSubtract","Min","Max"]) {
    m.blendEquation = T[equation+"Equation"];
    check(equation);
  }
  m.blendEquation = T.AddEquation;
  m.blendSrc = T.ConstantColorFactor;
  m.blendDst = T.OneMinusConstantColorFactor;
  m.blendColor.setRGB(.25,.5,.75);
  check("colorA");
  m.blendColor.setRGB(.75,.25,.5);
  check("colorB");
  m.blendSrc = T.ConstantAlphaFactor;
  m.blendDst = T.OneMinusConstantAlphaFactor;
  m.blendAlpha = .25;
  check("alpha");
  bg.visible = false;
  fg.visible = false;
  r.setClearColor(new T.Color().setRGB(.3,.6,.9));
  check("clear");
  for (const v of [plane,bg.material,m]) v.dispose();
  r.dispose();
  return result;
}

export async function sides(T,backend,grab) {
  const r=new T[backend]({alpha:false,preserveDrawingBuffer:true,antialias:false});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(16,16);
  const g=new T.BufferGeometry();
  g.setAttribute("position",new T.Float32BufferAttribute([
    -1,-1,0, 1,-1,0, 0,1,0,  -1,-1,0, 0,1,0, 1,-1,0,
  ],3));
  g.setAttribute("color",new T.Float32BufferAttribute([
    1,0,0, 1,0,0, 1,0,0,  0,0,1, 0,0,1, 0,0,1,
  ],3));
  const m=new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true,transparent:true,
    depthWrite:false,opacity:.5});
  const scene=new T.Scene(), mesh=new T.Mesh(g,m), camera=new T.OrthographicCamera(-1,1,1,-1,.1,20);
  camera.position.z=4;
  scene.add(mesh);
  const result={};
  let before=0,after=0;
  mesh.onBeforeRender=()=>++before;
  mesh.onAfterRender=()=>++after;
  function read(name) {
    before=after=0;
    r.render(scene,camera);
    result[name]=grab(r,16).slice(544,547);
    result[name+"Passes"]=[r.info.render.calls,before,after,m.side];
  }
  read("double");
  mesh.scale.x=-1;
  read("mirror");
  m.forceSinglePass=true;
  read("single");
  m.forceSinglePass=false;
  m.side=T.BackSide;
  read("back");
  m.side=T.FrontSide;
  read("front");
  scene.fog=new T.Fog(0x00ff00,0,2);
  m.fog=true; m.needsUpdate=true;
  read("fog");
  m.fog=false; m.needsUpdate=true;
  read("clear");
  g.dispose(); m.dispose(); r.dispose();
  return result;
}

export async function coverage(T,backend) {
  const r=new T[backend]();
  await r.init?.();
  const target=new T.WebGLRenderTarget(16,16,{samples:4});
  r.setRenderTarget(target);
  r.setClearColor(0xff0000,1);
  const scene=new T.Scene(), view=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z=2;
  const material=new T.MeshBasicMaterial({color:0x00ff00,opacity:0});
  const plane=new T.PlaneGeometry(2,2);
  scene.add(new T.Mesh(plane,material));
  const values={};
  async function render(name) {
    r.render(scene,view);
    r.setRenderTarget(null);
    const data=r.isWebGPURenderer ? await r.readRenderTargetPixelsAsync(target,7,7,1,1) :
      await r.readRenderTargetPixelsAsync(target,7,7,1,1,new Uint8Array(4));
    values[name]=Array.from(data.slice(0,3));
    r.setRenderTarget(target);
  }
  await render("disabled");
  material.alphaToCoverage=true;
  material.needsUpdate=true;
  await render("none");
  material.opacity=1;
  await render("full");
  plane.dispose();material.dispose();target.dispose();r.dispose();
  return values;
}

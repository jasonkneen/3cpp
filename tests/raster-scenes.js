export async function measure(T,backend,grab) {
  const r = new T[backend]({antialias:false,preserveDrawingBuffer:true});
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

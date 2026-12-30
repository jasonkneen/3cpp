// Each read samples the centre of both halves. Comparing foreground and
// background together catches a disabled stencil test as well as a failed draw.
export async function measure(T,backend,grab) {
  const r = new T[backend]({stencil:true,preserveDrawingBuffer:true});
  await r.init?.();
  r.autoClear = false;
  r.outputColorSpace = T.LinearSRGBColorSpace;
  const size = 32, result = {};
  r.setSize(size,size);
  r.setClearColor(0,1);
  const camera = new T.OrthographicCamera(-1,1,1,-1,0,8);
  camera.position.z = 4;
  const mesh = new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial());
  const scene = new T.Scene().add(mesh);
  function draw(options,left = false,z = 0) {
    mesh.material = new T.MeshBasicMaterial({depthWrite:false,...options});
    mesh.scale.x = left ? .5 : 1;
    mesh.position.set(left ? -.5 : 0,0,z);
    r.render(scene,camera);
    mesh.material.dispose();
  }
  function check(key) {
    const bytes = grab(r,size);
    result[key] = [size/4,3*size/4].flatMap(x=>{
      const start = (size*size/2+x)*4;
      return bytes.slice(start,start+3);
    });
  }
  function mask(ref,options={},left=true,z=0) {
    draw({stencilWrite:true,stencilRef:ref,colorWrite:false,
      stencilZPass:T.ReplaceStencilOp,...options},left,z);
  }
  function paint(ref,func=T.EqualStencilFunc,options={}) {
    draw({color:0xff0000,stencilWrite:true,stencilFunc:func,stencilRef:ref,...options});
  }
  for (const fn of ["Never","Less","Equal","LessEqual","Greater","GreaterEqual","Always","NotEqual"]) {
    r.clear();
    mask(4);
    paint(4,T[fn+"StencilFunc"]);
    check(fn);
  }
  for (const [op,old,next] of [
    ["Zero",13,0],["Replace",13,77],["Keep",13,13],["Invert",13,242],
    ["Increment",13,14],["Decrement",13,12],["IncrementWrap",255,0],
    ["DecrementWrap",0,255],["IncrementClamp",255,255],["DecrementClamp",0,0],
  ]) {
    r.clear();
    mask(65,{},false);
    mask(old);
    mask(77,{stencilZPass:T[op.replace("Clamp","")+"StencilOp"]});
    paint(next);
    check(op);
  }
  r.clear();
  mask(15);
  mask(0xa0,{stencilWriteMask:0xf0},false);
  paint(0x0f,T.EqualStencilFunc,{stencilFuncMask:0x0f});
  check("bits");
  paint(0xa0,T.EqualStencilFunc,{color:0x00ff00});
  check("preserved");
  r.clear();
  mask(6,{stencilFunc:T.NeverStencilFunc,stencilFail:T.ReplaceStencilOp});
  paint(6);
  check("failed");
  r.clear();
  draw({colorWrite:false,depthWrite:true},false,1);
  mask(27,{stencilZFail:T.ReplaceStencilOp,stencilZPass:T.ZeroStencilOp});
  r.clearDepth();
  paint(27);
  check("zfail");
  r.clearColor();
  paint(27,T.EqualStencilFunc,{color:0x00ff00});
  check("colorOnly");
  draw({color:0x0000ff});
  check("disabled");
  r.clear();
  mask(3,{},false);
  r.setScissor(0,0,size/2,size);
  r.setScissorTest(true);
  r.clearStencil();
  r.setScissorTest(false);
  paint(3);
  check("scissor");
  r.clearStencil();
  paint(0,T.EqualStencilFunc,{color:0x00ff00});
  check("stencilOnly");
  const depth = new T.DepthTexture(size,size,T.UnsignedInt248Type);
  depth.format = T.DepthStencilFormat;
  for (const [name,options] of [["target",{}],["msaa",{samples:4}],["packed",{depthTexture:depth}]]) {
    const target = new T.WebGLRenderTarget(size,size,{stencilBuffer:true,...options});
    r.setRenderTarget(target);
    r.clear();
    mask(9,{depthWrite:true});
    paint(9);
    r.setRenderTarget(null);
    r.clear();
    draw({map:target.texture});
    check(name);
    if (options.depthTexture) {
      r.clear();
      draw({map:depth});
      check("depthSample");
    }
    target.dispose();
  }
  return result;
}

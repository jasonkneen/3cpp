export async function measure(T,backend,grab) {
  const n=64;
  const r=new T[backend]({preserveDrawingBuffer:true,antialias:false});
  await r.init?.();
  r.setSize(n,n);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.PerspectiveCamera(55,1,.1,50);
  camera.position.set(0,2,4);
  camera.lookAt(0,0,0);
  const scene=new T.Scene();
  const paint=new T.MeshBasicMaterial({color:new T.Color(.8,.6,.4)});
  const ground=new T.Mesh(new T.PlaneGeometry(120,120),paint);
  ground.rotation.x=-Math.PI/2;
  const box=new T.Mesh(new T.BoxGeometry(2,2,2),paint);
  box.position.y=1;
  const line=new T.Line(new T.BufferGeometry().setFromPoints([
    new T.Vector3(-2,.25,1.1),new T.Vector3(2,.25,1.1),
  ]),new T.LineBasicMaterial());
  scene.add(ground,box,line);
  const ssao=new T.SSAOPass(scene,camera,n,n,32);
  ssao.kernelRadius=1.5;
  ssao.minDistance=.0001;
  const sao=new T.SAOPass(scene,camera,new T.Vector2(n,n));
  sao.params.saoKernelRadius=14;
  sao.params.saoBlurRadius=3;
  sao.params.saoBlurStdDev=2;
  const out={}, saved=new T.WebGLRenderTarget(8,8);
  const sample=(pixels,x,y)=>pixels[4*(y*n+x)];
  function render(pass,output) {
    if (pass.params) pass.params.output=output;
    else pass.output=output;
    pass.renderToScreen=true;
    pass.render(r,null,null);
    if (r.getRenderTarget()!==saved) throw Error("Ambient pass changed active target");
    r.setRenderTarget(null);
    const pixels=grab(r,n);
    r.setRenderTarget(saved);
    return pixels;
  }
  try {
    r.setClearColor(0x102030,.75);
    r.setRenderTarget(saved);
    for (const [key,pass] of [["ssao",ssao],["sao",sao]]) {
      const flags=pass.constructor.OUTPUT, debug=flags.SSAO ?? flags.SAO;
      box.visible=false;
      const flat=render(pass,debug);
      out[key+"Flat"]=[Math.min(...flat),Math.max(...flat)];
      if (out[key+"Flat"][0]!==255) throw Error(key+" self-occlusion on flat ground");
      box.visible=true;
      const pixels=render(pass,debug);
      const lineSamples=Array.from({length:24},(_,i)=>sample(pixels,32,40+i));
      out[key+"Contact"]=lineSamples;
      out[key+"State"]=[+(r.getRenderTarget()===saved),+line.visible,+!scene.overrideMaterial,
        +r.autoClear,Math.round(100*r.getClearAlpha())];
      const normals=render(pass,flags.Normal);
      out[key+"Normal"]=normals.slice(4*(58*n+32),4*(58*n+33));
      if (pass===ssao) {
        const filtered=render(pass,flags.Blur);
        out.blur=Array.from({length:8},(_,i)=>sample(filtered,32,40+2*i));
        const depth=render(pass,flags.Depth);
        out.depth=[sample(depth,32,18),sample(depth,32,58)];
        ssao.kernelRadius=0;
      } else {
        sao.params.saoIntensity=0;
        sao.params.saoBlur=false;
      }
      pass.setSize(32,32);
      const off=render(pass,debug);
      out[key+"Off"]=[Math.min(...off),pass.normalRenderTarget.width];
    }
    ssao.output=T.SSAOPass.OUTPUT.Default;
    ssao.kernelRadius=1.5;
    line.visible=false;
    r.setRenderTarget(null);
    const composer=new T.EffectComposer(r,new T.WebGLRenderTarget(n,n));
    composer.addPass(new T.RenderPass(scene,camera));
    composer.addPass(ssao);
    try {
      composer.render();
      const shown=grab(r,n);
      const rgb=(bytes,y)=>Array.from(bytes.slice(4*(y*n+32),4*(y*n+32)+3));
      out.composite=[...rgb(shown,40),...rgb(shown,58)];
      composer.renderToScreen=false;
      composer.render();
      const gpu=backend==="WebGPURenderer";
      const stored=await r.readRenderTargetPixelsAsync(composer.readBuffer,0,0,n,n,
        gpu ? 0 : new Uint8Array(n*n*4));
      out.offscreen=[...rgb(stored,gpu ? 40 : 23),...rgb(stored,gpu ? 58 : 5)];
    } finally {
      composer.dispose();
    }
    return out;
  } finally {
    for (const obj of [saved,ssao,sao,paint,ground.geometry,box.geometry,line.geometry,line.material]) obj.dispose();
    r.dispose();
  }
}

// Large outdoor depth ranges amplify quantization near the horizon. The
// unoccluded half-space should remain clear even at grazing camera angles.
export async function distance(T,backend,grab) {
  const r=new T[backend]({preserveDrawingBuffer:true,antialias:false});
  await r.init?.();
  const n=96;
  r.setSize(n,n);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.PerspectiveCamera(68,1,.01,2000);
  const scene=new T.Scene();
  const ground=new T.Mesh(new T.PlaneGeometry(4000,4000),new T.MeshBasicMaterial());
  ground.rotation.x=-Math.PI/2;
  ground.position.set(300,0,-150);
  scene.add(ground);
  const a=new T.SSAOPass(scene,camera,n,n,24);
  const b=new T.SAOPass(scene,camera,new T.Vector2(n,n));
  a.output=T.SSAOPass.OUTPUT.SSAO;
  a.kernelRadius=3;
  a.minDistance=0;
  b.params.output=T.SAOPass.OUTPUT.SAO;
  b.params.saoKernelRadius=20;
  b.params.saoBlur=false;
  const out={};
  try {
    for (const [key,pass] of [["sphere",a],["spiral",b]]) {
      pass.renderToScreen=true;
      const values=[];
      for (const [near,height,range] of [[.1,1.6,4],[.01,1.6,12],[.01,15,90],[.005,60,240]]) {
        camera.near=near;
        camera.position.set(300,height,-150);
        camera.lookAt(300,0,-150-range);
        camera.updateProjectionMatrix();
        pass.render(r,null,null);
        const pixels=grab(r,n);
        let min=255, dark=0;
        for (let i=0;i<pixels.length;i+=4) {
          min=Math.min(min,pixels[i]);
          if (pixels[i]<254) dark++;
        }
        values.push(min,dark);
      }
      out[key]=values;
    }
    return out;
  } finally {
    ground.material.dispose();ground.geometry.dispose();a.dispose();b.dispose();r.dispose();
  }
}

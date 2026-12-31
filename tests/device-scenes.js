// Exercise the public renderer with each concrete backend, including the
// WebGL2 path of WebGPURenderer. Sampling the canvas catches wrong surfaces.
export async function measure(T,unused,grab) {
  const results={};
  for (const [name,gl,explicit] of [["webgpu",false,false],["forced",true,false],
    ["injectedGL",true,true],["injectedGPU",false,true]]) {
    const canvas=document.createElement("canvas");
    const options={canvas,alpha:true,forceWebGL:gl,preserveDrawingBuffer:true};
    const Backend=gl ? T.WebGLBackend : T.WebGPUBackend;
    const instance=explicit ? new Backend(options) : null;
    const renderer=explicit ? new T.Renderer(instance,options) : new T.WebGPURenderer(options);
    const before=renderer.initialized;
    renderer.setSize(32,32);
    renderer.outputColorSpace=T.LinearSRGBColorSpace;
    await Promise.all([renderer.init(),renderer.init()]);
    const backend=renderer.backend,context=renderer.getContext();
    results[name+"Backend"]=[
      +before,+renderer.initialized,+renderer.hasInitialized(),+(renderer instanceof T.Renderer),
      +(backend instanceof T.Backend),+(backend instanceof Backend),+(backend.renderer===renderer),
      +(backend.getDomElement()===canvas),+(!instance||backend===instance),
      +(context===canvas.getContext(gl?"webgl2":"webgpu")),+(backend.getContext()===context),
      renderer.coordinateSystem,backend.coordinateSystem,...backend.getDrawingBufferSize().toArray(),
    ];
    const caps=backend.capabilities;
    results[name+"Limits"]=[
      +(renderer.getMaxAnisotropy()===caps.getMaxAnisotropy()),
      +(caps.getUniformBufferLimit()===(gl ? context.getParameter(context.MAX_UNIFORM_BLOCK_SIZE) :
        backend.device.limits.maxUniformBufferBindingSize)),
      +(renderer.hasCompatibility(T.Compatibility.TEXTURE_COMPARE)),
      +(renderer.getOutputBufferType()===T.HalfFloatType),renderer.samples,renderer.getClearAlpha(),
      +(!gl||caps instanceof T.WebGLCapabilities),+(!gl||backend.gl===context),
      +(renderer.hasFeature("texture-compression-s3tc")===
        (gl ? !!context.getExtension("WEBGL_compressed_texture_s3tc") : backend.device.features.has("texture-compression-bc"))),
      +(renderer.currentSamples===0),
    ];
    const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
    camera.position.z=2;
    const mesh=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicNodeMaterial({color:0xff0000}));
    scene.add(mesh);
    renderer.setClearColor(0x00ff00,.5);
    const clear=backend.getClearColor();
    results[name+"Clear"]=[clear.r,clear.g,clear.b,clear.a].map(v=>Math.round(v*100));
    renderer.setClearAlpha(1);
    renderer.render(scene,camera);
    const pixels=grab(renderer,32);
    results[name+"Draw"]=[...pixels.slice(0,4),...pixels.slice(2112,2116)];
    const target=new T.RenderTarget(4,4);
    renderer.setRenderTarget(target);
    renderer.toneMapping=T.ACESFilmicToneMapping;
    renderer.outputColorSpace=T.SRGBColorSpace;
    const state=()=>[+(renderer.currentColorSpace===T.SRGBColorSpace),+(renderer.currentToneMapping===T.ACESFilmicToneMapping),
      +renderer.needsFrameBufferTarget,+renderer.isOutputTarget];
    results[name+"Target"]=state();
    renderer.setRenderTarget(null);
    results[name+"Target"].push(...state());
    target.dispose();
    mesh.geometry.dispose();mesh.material.dispose();
    renderer.dispose();
  }
  return results;
}

export async function fallback(T,unused,grab) {
  const options={alpha:false,preserveDrawingBuffer:true};
  let attempts=0;
  class Unavailable extends T.Backend {
    async init() { throw Error("device unavailable"); }
  }
  const r=new T.Renderer(new Unavailable(options),{...options,getFallback:error=>{
    if (error.message==="device unavailable") attempts++;
    return new T.WebGLBackend(options);
  }});
  r.setSize(16,16);
  await Promise.all([r.init(),r.init()]);
  r.setClearColor(0xff00ff);
  await r.clearAsync();
  const result={fallback:[attempts,+(r.backend instanceof T.WebGLBackend),+(r.domElement===r.getContext().canvas),
    ...grab(r,16).slice(0,4)]};
  result.async=[+(await r.hasFeatureAsync("texture-compression-s3tc")===r.hasFeature("texture-compression-s3tc"))];
  r.dispose();
  const automatic=new T.WebGPURenderer({adapter:{features:new Set(),limits:{},
    async requestDevice() { throw Error("device unavailable"); }}});
  await automatic.init();
  result.auto=[+(automatic.backend instanceof T.WebGLBackend),+(automatic.getContext()===automatic.domElement.getContext("webgl2")),
    +automatic.capabilities.isWebGL2,automatic.coordinateSystem];
  automatic.dispose();
  const device=await (await navigator.gpu.requestAdapter()).requestDevice();
  const canvas=document.createElement("canvas"),context=canvas.getContext("webgpu");
  const external=new T.WebGPURenderer({device,canvas,context,alpha:false});
  external.setSize(16,16);
  await external.init();
  external.setClearColor(0x00ffff);
  await external.clearAsync();
  result.external=[+(external.backend.device===device),+(external.getContext()===context),
    ...grab(external,16).slice(0,4)];
  external.dispose();
  await device.queue.onSubmittedWorkDone();
  return result;
}

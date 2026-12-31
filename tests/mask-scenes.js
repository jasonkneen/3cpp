// Exercise both C++-batched passes and custom shader passes. The canvas
// deliberately has no stencil attachment of its own.
export async function measure(T,backend,grab) {
  const renderer = new T[backend]({preserveDrawingBuffer:true});
  await renderer.init?.();
  renderer.outputColorSpace = T.LinearSRGBColorSpace;
  const size = 32, result = {};
  renderer.setSize(size,size);
  const view = new T.OrthographicCamera(-1,1,1,-1,.1,5);
  view.position.z = 2;
  const scene = new T.Scene(), shape = new T.Scene();
  const base = new T.MeshBasicMaterial({color:0xff0000});
  const quad = new T.Mesh(new T.PlaneGeometry(2,2),base);
  scene.add(quad);
  const maskMat = new T.MeshBasicMaterial({depthTest:false});
  const region = new T.Mesh(quad.geometry,maskMat);
  region.position.x = -.5;
  region.scale.x = .5;
  shape.add(region);
  const composer = new T.EffectComposer(renderer);
  const mask = new T.MaskPass(shape,view), clear = new T.ClearMaskPass();
  const shift = new T.ShaderPass({
    uniforms:{tDiffuse:{value:null}},
    vertexShader:T.CopyShader.vertexShader,
    fragmentShader:`uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main(){vec4 c=texture2D(tDiffuse,vUv);gl_FragColor=vec4(c.brg,c.a);}`,
  });
  const render = new T.RenderPass(scene,view);
  const output = new T.OutputPass(), fxaa = new T.FXAAPass(), smaa = new T.SMAAPass(size,size);
  const copy = new T.ShaderPass(T.CopyShader);
  function chain(...passes) {
    composer.passes.length = 0;
    for (const p of passes) composer.addPass(p);
  }
  function check(key) {
    composer.render(.016);
    const bytes = grab(renderer,size);
    result[key] = [size/4,3*size/4].flatMap(x=>{
      const i = (size*size/2+x)*4;
      return bytes.slice(i,i+3);
    });
  }
  chain(render,mask,shift,clear,output);
  check("shader");
  mask.inverse = true;
  check("inverse");
  mask.inverse = false;
  mask.enabled = false;
  check("off");
  mask.enabled = true;
  chain(render,mask,shift,shift,clear,copy);
  check("twice");
  chain(render,mask,shift);
  check("last");
  chain(render,mask,shift,clear,shift);
  check("unlocked");
  chain(render,mask,fxaa,smaa,shift,clear,output);
  check("mixed");
  base.color.setRGB(.25,0,0);
  renderer.toneMapping = T.LinearToneMapping;
  renderer.toneMappingExposure = 2;
  chain(render,mask,output);
  check("native");
  mask.inverse = true;
  check("nativeInverse");
  mask.inverse = false;
  renderer.toneMapping = T.NoToneMapping;
  renderer.toneMappingExposure = 1;
  const bloom = new T.UnrealBloomPass(new T.Vector2(size,size),1,0,0);
  chain(render,mask,bloom,clear,output);
  check("bloom");
  chain(new T.ClearPass(0x0000ff,1),copy);
  check("clear");
  class Interrupt extends T.Pass {
    render(r,w,read,delta,active) {
      if (!active) throw Error("No active mask");
      throw Error("Intentional interruption");
    }
  }
  const saved = new T.WebGLRenderTarget(4,4);
  renderer.setRenderTarget(saved);
  chain(render,mask,new Interrupt());
  try {
    composer.render();
    throw Error("Pass did not run");
  } catch (error) {
    if (error.message!=="Intentional interruption") throw error;
  }
  if (renderer.getRenderTarget()!==saved || !renderer.autoClear || renderer._composerMask ||
      maskMat.stencilWrite || !maskMat.depthWrite || !maskMat.colorWrite)
    throw Error("Mask state leaked into subsequent renders");
  renderer.setRenderTarget(null);
  chain(render,copy);
  check("restored");
  composer.dispose();
  for (const pass of [bloom,smaa,shift,copy,output,fxaa]) pass.dispose();
  saved.dispose();
  return result;
}

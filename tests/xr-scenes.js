// Drive the XR session lifecycle deterministically. The projection, two eye
// passes, framebuffer resolve, and pixel reads all use the actual GPU.
export async function measure(T,backend,grab,forceWebGL=false) {
  const r = new T[backend]({antialias:false,preserveDrawingBuffer:true,forceWebGL});
  await r.init?.();
  r.setSize(16,16);
  const context=r.getContext();
  const gl=context instanceof WebGL2RenderingContext ? context : null;
  if (!!gl !== (forceWebGL || backend==="WebGLRenderer")) throw Error("Wrong XR context");
  const controller = r.xr.getController(0), hand = r.xr.getHand(0);
  const events = [];
  for (const type of ["connected","select","disconnected"])
    controller.addEventListener(type,e => events.push(e.type));
  const session = new EventTarget();
  let next, pending = 0;
  const input = {handedness:"right",targetRaySpace:{}};
  const layer = {
    framebufferWidth:32,framebufferHeight:32,
    getViewport:v=>({x:v.eye === "left" ? 0 : 16,y:0,width:16,height:32}),
  };
  let texture;
  if (gl) {
    layer.framebuffer = gl.createFramebuffer();
    texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,32,32);
    gl.bindFramebuffer(gl.FRAMEBUFFER,layer.framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  const reference = {};
  Object.assign(session,{
    inputSources:[input],visibilityState:"visible",renderState:{baseLayer:layer},
    requestReferenceSpace:async()=>reference,
    updateRenderState(fields) { Object.assign(this.renderState,fields); },
    requestAnimationFrame(cb) { next = cb; return ++pending; },
    cancelAnimationFrame() { pending = 0; next = null; },
  });
  const pose = {transform:{matrix:new T.Matrix4().makeTranslation(0,0,3).toArray()}};
  const camera = new T.PerspectiveCamera(45,1,.1,10);
  const views = ["left","right"].map(eye=>({eye, ...pose, projectionMatrix:camera.projectionMatrix.toArray()}));
  const frame = {session,getPose:()=>pose,getViewerPose:()=>({...pose,views})};
  const scene = new T.Scene();
  for (const [i,color] of [0xff0000,0x00ff00].entries()) {
    const mesh = new T.Mesh(new T.PlaneGeometry(3,3),new T.MeshBasicMaterial({color}));
    mesh.layers.set(i+1);
    scene.add(mesh);
  }
  r.xr.enabled = true;
  await r.xr.setSession(session);
  let active;
  r.setAnimationLoop((time,xrFrame)=>{
    active = time===123 && r.xr.getFrame()===frame && xrFrame===frame &&
      r.xr.getReferenceSpace()===reference && controller.visible && !hand.visible;
    r.render(scene,camera);
  });
  next(123,frame);
  const select = new Event("select");
  Object.assign(select,{inputSource:input,frame});
  session.dispatchEvent(select);
  const pixels = new Uint8Array(32*32*4);
  if (gl) {
    gl.bindFramebuffer(gl.FRAMEBUFFER,layer.framebuffer);
    gl.readPixels(0,0,32,32,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.deleteFramebuffer(layer.framebuffer);
    gl.deleteTexture(texture);
  } else pixels.set(grab(r,32));
  const pixel = x=>Array.from(pixels.slice(4*(16*32+x),4*(16*32+x)+3));
  r.setAnimationLoop(null);
  session.dispatchEvent(new Event("end"));
  const restored = pending===0 && !controller.visible && !r.xr.getSession() &&
    !r.xr.getFrame() && !r.xr.isPresenting && r.domElement.width===16;
  r.dispose();
  return {active,events,restored,left:pixel(8),right:pixel(24)};
}

export const forced=(T,backend,grab)=>measure(T,backend,grab,true);

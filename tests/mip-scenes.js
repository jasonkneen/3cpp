export async function measure(T,backend,grab) {
  const r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const S=T.TSL, values={}, targets=[];
  const keep=t=>{ targets.push(t); return t; };
  const opts={minFilter:T.LinearMipmapNearestFilter,generateMipmaps:false};
  const plane=keep(new T.WebGLRenderTarget(16,8,opts));
  function clear(t,face,level,color) {
    r.setRenderTarget(t,face,level);
    r.setClearColor(color,1);
    r.clear();
  }
  async function read(name,t,face=0,level=0,index=0) {
    const x=Math.max(0,(t.width>>level)-1),y=Math.max(0,(t.height>>level)-1);
    const data=new Uint8Array(4);
    const out=r.isWebGPURenderer ? await r.readRenderTargetPixelsAsync(t,x,y,1,1,index,face,level)
      : await r.readRenderTargetPixelsAsync(t,x,y,1,1,data,face,index,level);
    values[name]=Array.from(out.slice(0,3));
  }
  function invalid(name,fn) {
    let ok=false;
    try { fn(); } catch (e) { ok=e instanceof RangeError; }
    values[name]=[+ok];
  }
  const mat=new T.MeshBasicNodeMaterial(), quad=new T.QuadMesh(mat);
  mat.outputColorTransform=false;
  const draw=node=>{
    mat.fragmentNode=node;
    mat.needsUpdate=true;
    quad.render(r);
  };
  clear(plane,0,0,0xff0000);
  clear(plane,0,2,0x0000ff);
  clear(plane,0,1,0x00ff00);
  clear(plane,0,4,0xff00ff);
  await read("base",plane);
  await read("level1",plane,0,1);
  await read("level2",plane,0,2);
  await read("last",plane,0,4);
  values.restored=[r.getActiveMipmapLevel(),+(r.getRenderTarget()===plane)];
  invalid("past",()=>r.setRenderTarget(plane,0,5));
  invalid("fraction",()=>r.setRenderTarget(plane,0,1.5));
  invalid("canvas",()=>r.setRenderTarget(null,0,1));
  const copy=new T.FramebufferTexture(4,2);
  r.setRenderTarget(plane,0,2);
  invalid("crop",()=>r.copyFramebufferToTexture(copy,new T.Vector2(1,0)));
  r.copyFramebufferToTexture(copy);
  function sample(name,texture,level) {
    r.setRenderTarget(null);
    draw(S.texture(texture,S.uv()).level(level));
    const data=grab(r,16);
    values[name]=data.slice(4*120,4*120+3);
  }
  sample("lod0",plane.texture,0);
  sample("lod1",plane.texture,1);
  sample("lod2",plane.texture,2);
  sample("copied",copy,0);
  r.setRenderTarget(plane,0,1);
  draw(S.vec4(S.screenSize.div(16),S.viewportSize.x.div(16),1));
  await read("screen",plane,0,1);
  const cube=keep(new T.WebGLCubeRenderTarget(8,opts));
  clear(cube,3,0,0xff0000);
  clear(cube,3,1,0x00ff00);
  clear(cube,4,1,0x0000ff);
  await read("face3",cube,3,1);
  await read("face4",cube,4,1);
  await read("faceBase",cube,3);
  values.face=[r.getActiveCubeFace(),r.getActiveMipmapLevel()];
  const camera=new T.CubeCamera(.1,10,cube);
  camera.activeMipmapLevel=2;
  const scene=new T.Scene();
  scene.background=new T.Color(0xff00ff);
  camera.update(r,scene);
  values.cameraRestore=[r.getActiveCubeFace(),r.getActiveMipmapLevel()];
  await read("capture",cube,1,2);
  await read("afterCapture",cube,4,1);
  const array=keep(new T.WebGLArrayRenderTarget(8,8,4,opts));
  clear(array,3,0,0x0000ff);
  clear(array,3,2,0xffff00);
  clear(array,1,2,0xff0000);
  await read("arrayBase",array,3);
  await read("array3",array,3,2);
  await read("array1",array,1,2);
  const volume=keep(new T.RenderTarget3D(8,8,4,opts));
  clear(volume,3,0,0x00ffff);
  clear(volume,1,1,0xffff00);
  clear(volume,0,2,0xff0000);
  invalid("slice",()=>r.setRenderTarget(volume,2,1));
  await read("volumeBase",volume,3);
  await read("volume1",volume,1,1);
  await read("volume2",volume,0,2);
  const mrt=keep(new T.WebGLRenderTarget(8,8,{...opts,count:2}));
  clear(mrt,0,0,0xff00ff);
  await read("mrtClear",mrt,0,0,1);
  // Seed the same nonzero marker on both renderers. An uninitialized or
  // discarded base level must not pass merely because it reads back black.
  draw(S.outputStruct(S.vec4(0,0,1,1),S.vec4(1,0,1,1)));
  r.setRenderTarget(mrt,0,1);
  draw(S.outputStruct(S.vec4(0,1,0,1),S.vec4(1,0,0,1)));
  await read("mrt0",mrt,0,1);
  await read("mrt1",mrt,0,1,1);
  await read("mrtBase",mrt,0,0,1);
  r.setRenderTarget(plane,0,2);
  plane.setSize(8,8);
  values.disposed=[+(r.getRenderTarget()===null),r.getActiveMipmapLevel()];
  clear(plane,0,3,0x00ffff);
  await read("resized",plane,0,3);
  for (const t of targets) t.dispose();
  copy.dispose(); quad.dispose(); mat.dispose(); r.dispose();
  return values;
}

export async function generated(T,backend,grab) {
  const r=new T[backend]({preserveDrawingBuffer:true,antialias:false});
  await r.init?.();
  r.setSize(16,16);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const view=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  view.position.z=2;
  const values={};
  const geometry=new T.PlaneGeometry(2,2);
  const vertexShader="varying vec2 st;void main(){st=uv;gl_Position=vec4(position,1.);}";
  const write=new T.ShaderMaterial({vertexShader,uniforms:{phase:{value:0}},
    fragmentShader:`varying vec2 st; uniform float phase;
      void main(){float b=step(.5,st.x);gl_FragColor=vec4(1.-b,phase,b*(1.-phase),1.);}`});
  const read=new T.ShaderMaterial({vertexShader,uniforms:{src:{value:null}},
    fragmentShader:"varying vec2 st;uniform sampler2D src;void main(){gl_FragColor=textureLod(src,st,3.);}"});
  const mesh=new T.Mesh(geometry,write), scene=new T.Scene().add(mesh);
  for (const samples of [0,4]) {
    const target=new T.WebGLRenderTarget(8,8,{samples,minFilter:T.LinearMipmapLinearFilter,generateMipmaps:true});
    read.uniforms.src.value=target.texture;
    for (const phase of [0,1]) {
      r.setRenderTarget(target);
      mesh.material=write;
      write.uniforms.phase.value=phase;
      r.render(scene,view);
      r.setRenderTarget(null);
      mesh.material=read;
      r.render(scene,view);
      const data=grab(r,16);
      for (const x of [2,13]) {
        const offset=4*(8*16+x);
        values["frame"+samples+"_"+phase+"_"+x]=data.slice(offset,offset+3);
      }
    }
    target.dispose();
  }
  read.dispose();write.dispose();geometry.dispose();r.dispose();
  return values;
}
export async function generatedLayers(T,backend) {
  const r=new T[backend]({preserveDrawingBuffer:true,antialias:false});
  await r.init?.();
  r.setSize(8,8);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const values={}, scene=new T.Scene(), view=new T.PerspectiveCamera();
  for (const [key,Ctor] of [["volume",T.RenderTarget3D],["array",T.WebGLArrayRenderTarget]]) {
    const target=new Ctor(4,4,4,{minFilter:T.LinearMipmapLinearFilter,generateMipmaps:true});
    for (let face=0;face<4;face++) {
      r.setRenderTarget(target,face);
      scene.background=new T.Color([0xff0000,0x00ff00,0x0000ff,0xffffff][face]);
      r.render(scene,view);
    }
    for (const [level,face] of [[1,0],[1,1],[2,0]]) {
      const out=r.isWebGPURenderer ? await r.readRenderTargetPixelsAsync(target,0,0,1,1,0,face,level) :
        await r.readRenderTargetPixelsAsync(target,0,0,1,1,new Uint8Array(4),face,0,level);
      values[key+level+face]=Array.from(out.slice(0,3));
    }
    target.dispose();
  }
  r.dispose();
  return values;
}

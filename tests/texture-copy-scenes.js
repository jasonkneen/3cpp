async function setup(T,backend) {
  const r=new T[backend]({antialias:false});
  await r.init?.();
  r.setSize(8,8);
  const keep=[], result={};
  const use=t=>{keep.push(t);return t;};
  function clear(t,face=0,level=0,color=0) {
    r.setRenderTarget(t,face,level);
    r.setClearColor(color,1);
    r.clear();
  }
  async function read(name,t,x,y,face=0,index=0,level=0) {
    const data=r.isWebGPURenderer ?
      await r.readRenderTargetPixelsAsync(t,x,y,1,1,index,face,level) :
      await r.readRenderTargetPixelsAsync(t,x,y,1,1,new Uint8Array(4),face,index,level);
    result[name]=Array.from(data.slice(0,4));
  }
  const box=(x,y,w,h)=>new T.Box2(new T.Vector2(x,y),new T.Vector2(x+w,y+h));
  const layers=(z,n,w=4,h=4)=>new T.Box3(new T.Vector3(0,0,z),new T.Vector3(w,h,z+n));
  const at=(x,y,z)=>z===undefined ? new T.Vector2(x,y) : new T.Vector3(x,y,z);
  const finish=()=>{
    r.setRenderTarget(null);
    for (const item of keep) item.dispose();
    r.dispose();
    return result;
  };
  return {r,clear,read,result,use,box,layers,at,finish};
}

// A non-symmetric pattern makes a different origin, a stale upload or a
// mistaken second flip observable at both ends of the copy.
export async function measure(T,backend) {
  const {r,clear,read,result,use,box,at,finish}=await setup(T,backend);
  const bytes=Uint8Array.from({length:4*4*4},(_,i)=>i);
  const src=use(new T.DataTexture(bytes,4,4));
  const to=use(new T.DataTexture(new Uint8Array(64),4,4));
  src.needsUpdate=to.needsUpdate=true;
  const target=use(new T.WebGLRenderTarget(8,8));
  const out=use(new T.WebGLRenderTarget(4,4));
  clear(out); clear(target);
  r.copyTextureToTexture(src,to,box(1,1,2,3),at(0,0));
  r.copyTextureToTexture(to,target.texture,box(0,0,2,3),at(3,2));
  await read("first",target,3,2);
  await read("last",target,4,4);
  await read("border",target,2,3);
  result.cpu=[bytes[20],to.image.data[0],to.image.data[39]];
  r.copyTextureToTexture(target.texture,out.texture,box(3,2,2,3),at(2,1));
  await read("fromTarget",out,2,1);
  await read("endTarget",out,3,3);
  r.copyTextureToTexture(out.texture,to,box(2,1,2,3),at(2,0));
  r.copyTextureToTexture(to,target.texture);
  await read("roundTrip",target,3,2);
  await read("unchanged",target,0,3);
  result.bound=[+(r.getRenderTarget()===target)];
  return finish();
}

export async function subresources(T,backend) {
  const {r,clear,read,result,use,box,layers,at,finish}=await setup(T,backend);
  const a=use(new T.WebGLArrayRenderTarget(4,4,4,{depthBuffer:false}));
  const cube=use(new T.WebGLCubeRenderTarget(4,{depthBuffer:false}));
  const volume=use(new T.WebGL3DRenderTarget(4,4,4,{depthBuffer:false}));
  const arrayData=use(new T.DataArrayTexture(null,4,4,4));
  const volumeData=use(new T.Data3DTexture(null,4,4,4));
  const empty=use(new T.DataTexture(null,4,4));
  const capture=use(new T.FramebufferTexture(4,4));
  const mrt=use(new T.WebGLRenderTarget(8,8,{count:2}));
  const src=use(new T.WebGLRenderTarget(8,8,{samples:4}));
  const dest=use(new T.WebGLRenderTarget(8,8));
  clear(a,0,0,0x0000ff);
  clear(a,1,0,0xff0000);
  clear(a,2,0,0x00ff00);
  r.copyTextureToTexture(a.texture,arrayData,layers(1,2),at(0,0,2));
  r.copyTextureToTexture(arrayData,volumeData,layers(2,2),at(0,0,1));
  r.copyTextureToTexture(volumeData,volume.texture,layers(1,2),at(0,0,0));
  r.copyTextureToTexture(volume.texture,cube.texture,layers(0,2),at(0,0,3));
  r.copyTextureToTexture(cube.texture,a.texture,layers(4,1),at(0,0,3));
  result.preserved=[+(r.getRenderTarget()===a),r.getActiveCubeFace()];
  await read("array",a,1,0,3);
  await read("arrayOutside",a,0,2,0);
  await read("volume",volume,3,0,0);
  await read("cube",cube,1,2,4);
  r.copyTextureToTexture(cube.texture,empty,layers(3,1));
  r.copyTextureToTexture(empty,capture);
  clear(mrt,0,1,0x0000ff);
  r.copyTextureToTexture(capture,mrt.textures[1],null,null,0,1);
  r.copyTextureToTexture(mrt.textures[1],dest.texture,null,null,1,1);
  r.copyTextureToTexture(dest.texture,dest.texture,box(1,1,2,2),null,1,2);
  await read("mrt",mrt,1,1,0,1,1);
  await read("mip",dest,1,1,0,0,2);
  await read("kept",mrt,0,2,0,0,1);
  clear(src,0,0,0x00ffff);
  src.scissor.set(0,0,1,1);
  src.scissorTest=true;
  r.setRenderTarget(src);
  r.copyTextureToTexture(src.texture,dest.texture);
  r.setRenderTarget(null);
  await read("samples",dest,7,7);
  const automatic=use(new T.WebGLRenderTarget(8,8,{generateMipmaps:true,
    minFilter:T.LinearMipmapNearestFilter}));
  r.copyTextureToTexture(dest.texture,automatic.texture);
  await read("generated",automatic,0,0,0,0,3);
  const invalid=fn=>{
    try { fn(); return 0; } catch(e) { return +(e instanceof RangeError || e instanceof TypeError); }
  };
  result.invalid=[
    invalid(()=>r.copyTextureToTexture(dest.texture,empty,box(7,0,2,2))),
    invalid(()=>r.copyTextureToTexture(empty,dest.texture,null,at(4,5))),
    invalid(()=>r.copyTextureToTexture(a.texture,volumeData,layers(1,4))),
    invalid(()=>r.copyTextureToTexture(empty,dest.texture,null,null,0,4)),
    invalid(()=>r.copyTextureToTexture(empty,dest.texture,null,at(0.5,0))),
    invalid(()=>r.copyTextureToTexture(empty,dest.texture,null,{})),
  ];
  return finish();
}

export async function depth(T,backend) {
  const {r,clear,read,use,finish}=await setup(T,backend);
  r.autoClear=false;
  const scene=new T.Scene(), view=new T.OrthographicCamera(-1,1,1,-1,0,8);
  view.position.z=4;
  const geometry=use(new T.PlaneGeometry(2,2));
  const mat=use(new T.MeshBasicMaterial({color:0x00ff00,depthWrite:false}));
  scene.add(new T.Mesh(geometry,mat));
  for (const [name,type] of [["float",T.FloatType],["uint",T.UnsignedIntType]]) {
    const target=()=>use(new T.WebGLRenderTarget(4,4,{depthTexture:new T.DepthTexture(4,4,type)}));
    const a=target(), b=target();
    r.setClearDepth(0.25);
    clear(a);
    r.setClearDepth(1);
    clear(b,0,0,0xff0000);
    r.copyTextureToTexture(a.depthTexture,b.depthTexture);
    r.render(scene,view);
    await read(name,b,2,2);
    mat.depthFunc=T.GreaterDepth;
    r.render(scene,view);
    await read(name+"Greater",b,2,2);
    mat.depthFunc=T.LessDepth;
  }
  return finish();
}

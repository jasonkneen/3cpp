// Include values outside [0,1] and a fractional mantissa that would be lost
// by routing FloatType through a half-float intermediate.
export async function measure(T,backend) {
  const r=new T[backend]({antialias:false});
  await r.init?.();
  r.setSize(16,16);
  const out={};
  for (const [name,type,ArrayType] of [["float",T.FloatType,Float32Array],["half",T.HalfFloatType,Uint16Array]]) {
    const t=new T.WebGLRenderTarget(9,7,{type,depthBuffer:false,minFilter:T.NearestFilter,magFilter:T.NearestFilter});
    const v=type===T.FloatType ? 3+1/8192 : 3;
    r.setRenderTarget(t);
    r.setClearColor(new T.Color().setRGB(v,-.25,.125),1);
    r.clear();
    const gpu=r.isWebGPURenderer, dst=new ArrayType(24);
    const buffer=await r.readRenderTargetPixelsAsync(t,1,2,3,2,...(gpu ? [] : [dst]));
    out[name]=[+(buffer instanceof ArrayType),buffer.length,...buffer.slice(0,4),...buffer.slice(-4)];
    if (r.backend?.gpuTextureHandle || r.backend?.readTexture && r.backend.isMetalBackend) {
      const key=r._map(t.texture,true);
      if (r.backend.gpuTextureHandle) {
        const handle=r.backend.gpuTextureHandle(key);
        if (handle.width!==9 || handle.height!==7 || handle.format!==(name==="half" ? "rgba16float" : "rgba32float"))
          throw Error("Unexpected GPU allocation");
      } else {
        const bytes=r.backend.readTexture(key,1,2,3,2,0,4,name==="half" ? 1 : 2);
        if (bytes.length!==buffer.length || bytes.some((x,i)=>x!==buffer[i])) throw Error("Texture handle read failed");
      }
    }
    if (!gpu) {
      const sync=new ArrayType(24);
      r.readRenderTargetPixels(t,1,2,3,2,sync);
      if (sync.some((x,i)=>x!==buffer[i])) throw Error("Async and sync disagree");
    }
    r.setRenderTarget(null);
    t.dispose();
  }
  r.dispose();
  return out;
}
// A target of one byte a pixel, with a depth texture that is read afterwards.
export async function red(T,backend,grab) {
  const r=new T[backend]({canvas:document.createElement("canvas"),antialias:false});
  await r.init?.();
  r.setSize(8,8,false);
  r.outputColorSpace=T.LinearSRGBColorSpace;
  const camera=new T.OrthographicCamera(-1,1,1,-1,0,2), scene=new T.Scene();
  camera.position.z=1;
  const half=(x,value,z)=>{
    const m=new T.Mesh(new T.PlaneGeometry(1,2),new T.MeshBasicMaterial({color:new T.Color().setRGB(value,1,1)}));
    m.position.set(x,0,z);
    scene.add(m);
    return m;
  };
  half(-.5,128/255,.9);
  half(.5,64/255,-.9);
  const t=new T.WebGLRenderTarget(8,8,{format:T.RedFormat,type:T.UnsignedByteType,
    minFilter:T.NearestFilter,magFilter:T.NearestFilter,depthTexture:new T.DepthTexture(8,8)});
  r.setRenderTarget(t);
  r.render(scene,camera);
  const bytes=new Uint8Array(16), given=await r.readRenderTargetPixelsAsync(t,2,3,4,1,...(r.isWebGLRenderer ? [bytes] : []));
  const out={read:[...given.slice(0,4)]};
  r.setRenderTarget(null);
  const view=new T.Scene(), sheet=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial());
  view.add(sheet);
  const show=map=>{
    sheet.material.map=map;
    sheet.material.needsUpdate=true;
    r.render(view,camera);
    return grab(r,8);
  };
  const at=(b,x)=>[...b.slice(4*(8*4+x),4*(8*4+x)+3)];
  let b=show(t.texture);
  out.shown=[...at(b,1),...at(b,6)];
  b=show(t.depthTexture);
  out.depth=[+(b[4*33]<40),+(b[4*38]<40)];
  const small=new T.WebGLRenderTarget(8,8,{format:T.RedFormat,generateMipmaps:true,
    minFilter:T.NearestMipmapNearestFilter,magFilter:T.NearestFilter});
  r.setRenderTarget(small);
  r.render(scene,camera);
  r.setRenderTarget(null);
  sheet.scale.setScalar(1/8);
  out.mips=[Math.max(...show(small.texture).filter((_,i)=>i%4===0))];
  sheet.scale.setScalar(1);
  const twin=t.clone();
  r.initRenderTarget(twin);
  r.copyTextureToTexture(t.texture,twin.texture);
  b=show(twin.texture);
  out.copied=[at(b,1)[0],at(b,6)[0]];
  r.dispose();
  return out;
}

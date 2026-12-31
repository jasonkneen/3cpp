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

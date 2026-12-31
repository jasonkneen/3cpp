export async function measure(T,backend,grab) {
  const S=T.TSL,r=new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.outputColorSpace=T.LinearSRGBColorSpace;
  r.setSize(16,16);
  const mat=new T.MeshBasicNodeMaterial(),quad=new T.QuadMesh(mat);
  const result={};
  function draw(key,value) {
    mat.fragmentNode=S.vec4(value.rgb,1);
    mat.needsUpdate=true;
    quad.render(r);
    result[key]=grab(r,16).slice(544,547);
  }
  const data=new Uint8Array([21,30,43,255,62,73,82,255,114,125,135,255,203,215,227,255]);
  const tex=new T.DataTexture(data,2,2);
  tex.minFilter=tex.magFilter=T.LinearFilter;
  tex.needsUpdate=true;
  class Remap extends T.TextureNode {
    setupUV(builder,p) { return super.setupUV(builder,p.yx); }
    generateUV(builder,p) { return super.generateUV(builder,p); }
    generateSnippet(...args) { return "("+super.generateSnippet(...args)+").bgra"; }
  }
  class Offset extends T.TextureNode {
    generateOffset(builder) { return super.generateOffset(builder,S.ivec2(1,0)); }
  }
  draw("custom",new Remap(tex,S.vec2(.75,.25)));
  const offset=new Offset(tex,S.vec2(.25));
  offset.offsetNode=S.ivec2(0,1);
  draw("offset",offset);
  draw("grad",S.texture(tex,S.vec2(.75,.25)).grad(S.vec2(.1,0),S.vec2(0,.1)));
  draw("bias",S.texture(tex,S.vec2(.25,.75)).bias(.5));
  draw("load",S.textureLoad(tex,S.ivec2(1,0)));
  draw("gather",S.texture(tex,S.vec2(.5)).gather(1));
  const rt=new T.RenderTarget(2,2,{depthBuffer:false});
  r.setRenderTarget(rt);
  mat.fragmentNode=S.vec4(S.uv().x,S.uv().y,S.uv().x.mul(.2).add(S.uv().y.mul(.8)),1);
  mat.needsUpdate=true;
  quad.render(r);
  r.setRenderTarget(null);
  draw("rtSample",S.texture(rt.texture,S.vec2(.25)));
  draw("rtOffset",S.texture(rt.texture,S.vec2(.25)).offset(S.ivec2(0,1)));
  draw("rtLoad",S.textureLoad(rt.texture,S.ivec2(0)));
  draw("rtLoadOffset",S.textureLoad(rt.texture,S.ivec2(0)).offset(S.ivec2(0,1)));
  draw("rtGather",S.texture(rt.texture,S.vec2(.5)).gather(2));
  draw("rtGatherLast",S.texture(rt.texture,S.vec2(.5)).gather(2).yzw);
  tex.dispose();rt.dispose();mat.dispose();r.dispose();
  return result;
}

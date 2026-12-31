export const measure=T=>textures(T,false);
export const gl=T=>textures(T,true);

async function textures(T,forceWebGL) {
  const r=new T.WebGPURenderer({forceWebGL});
  await r.init();
  const b=r.backend,out={};
  const handle=t=>b.get(t)[forceWebGL ? "textureGPU" : "texture"];
  const copy=async (t,x,y,w,h,z=0)=>Array.from(await b.copyTextureToBuffer(t,x,y,w,h,z));
  const data=Uint8Array.from({length:4*5*3},(_,i)=>i+1);
  const map=new T.DataTexture(data,5,3),opts={width:5,height:3,depth:1,levels:1,image:map.image};
  try {
    b.createTexture(map,opts);
    const start=handle(map);
    b.updateTexture(map,opts);
    const pending=copy(map,1,1,2,2);
    map.image.data.fill(77);
    b.updateTexture(map,opts);
    out.initial=await pending;
    out.updated=await copy(map,0,0,1,1);
    out.identity=[+!!start,+(handle(map)===start)];
    const vol=new T.Data3DTexture(Uint8Array.from({length:32},(_,i)=>i+1),2,2,2);
    const args={width:2,height:2,depth:2,levels:1,image:vol.image};
    b.createTexture(vol,args);
    b.updateTexture(vol,args);
    out.slice=await copy(vol,0,0,2,1,1);
    const colors=new T.DataArrayTexture(Uint8Array.from({length:32},(_,i)=>i+1),2,2,2);
    b.createTexture(colors,{...args,image:colors.image});
    b.updateTexture(colors,{...args,image:colors.image});
    out.array=await copy(colors,0,1,2,1,1);
    const h=new T.DataTexture(new Float32Array([-.75,2,.25,1,.5,-.5,2,0]),2,1,T.RGBAFormat,T.FloatType);
    const hdr={width:2,height:1,depth:1,levels:1,image:h.image};
    b.createTexture(h,hdr);
    b.updateTexture(h,hdr);
    out.hdr=await copy(h,0,0,2,1);
    const a=new T.Texture(),c=new T.Texture();
    b.createDefaultTexture(a);
    b.createDefaultTexture(c);
    out.defaults=[+!!handle(a),+(handle(a)===handle(c))];
    b.destroyTexture(a,true);
    out.defaults.push(+!!handle(c));
    b.destroyTexture(c,true);
    const target=new T.RenderTarget(4,4,{depthBuffer:false});
    r.setRenderTarget(target);
    r.setClearColor(0xff0000,1);
    r.clear();
    r.setRenderTarget(null);
    out.rendered=await copy(target.texture,1,1,1,1);
    target.dispose();
    if (!forceWebGL) {
      const first={texture:map},second={texture:map};
      const key=b.updateSampler(first);
      const same=b.updateSampler(second);
      const old=b.get(first).sampler;
      map.wrapT=T.RepeatWrapping;
      const changed=b.updateSampler(first);
      out.sampler=[+(key===same),+(changed!==key),+(old===b.get(second).sampler),+(old!==b.get(first).sampler)];
      b.destroySampler(second);
      out.sampler.push(+!b.get(second).sampler,+!!b.get(first).sampler);
      b.destroySampler(first);
    }
    for (const t of [map,vol,colors,h]) b.destroyTexture(t);
    out.released=[map,vol,colors,h].map(t=>+b.has(t));
    return out;
  } finally { r.dispose(); }
}

export const sample=T=>draw(T,false);
export const sampleGL=T=>draw(T,true);

async function draw(T,forceWebGL) {
  const r=new T.WebGPURenderer({forceWebGL});
  await r.init();
  r.setSize(8,8);
  const b=r.backend,handle=t=>b.get(t).texture ?? b.get(t).textureGPU;
  const data=new Uint8Array([255,0,0,255, 0,255,0,255, 0,0,255,255, 255,255,0,255]);
  const texture=new T.DataTexture(data,2,2),target=new T.RenderTarget(8,8,{depthBuffer:false});
  const material=new T.MeshBasicNodeMaterial();
  const S=T.TSL,quad=new T.QuadMesh(material),out={};
  material.fragmentNode=S.texture(texture,S.vec2(.25,.25)).level(0);
  material.outputColorTransform=false;
  try {
    const options={width:2,height:2,depth:1,image:texture.image,levels:1};
    b.createTexture(texture,options);
    b.updateTexture(texture,options);
    const before=handle(texture);
    data.fill(0);
    const render=async ()=>{
      r.setRenderTarget(target);
      quad.render(r);
      const result=await b.copyTextureToBuffer(target.texture,2,2,1,1);
      if (r.getRenderTarget()!==target) throw Error("Read displaced the render target");
      return Array.from(result);
    };
    out.before=await render();
    data.set([0,255,255,255],0);
    texture.addUpdateRange(0,4);
    b.updateTexture(texture,options);
    out.after=await render();
    out.unchanged=Array.from(await b.copyTextureToBuffer(texture,1,0,1,1));
    out.shared=[+(!!before && before===handle(texture)),texture.updateRanges.length,
      +(r.info.memory.textures===2)];
    r.setRenderTarget(null);
    b.generateMipmaps(texture);
    out.mip=Array.from(await b.copyTextureToBuffer(texture,0,0,1,1));
    let rejected=0;
    for (const args of [[1,0,2,1],[0,-1,2,1],[0,0,1,1,1]])
      try { await b.copyTextureToBuffer(texture,...args); } catch (e) { if (e instanceof RangeError) rejected++; }
    texture.dispose();
    target.dispose();
    out.disposed=[+b.has(texture),+b.has(target.texture),r.info.memory.textures,rejected];
    return out;
  } finally { material.dispose();r.dispose(); }
}

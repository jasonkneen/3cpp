import { BackendTextures } from "./backend-textures.js";

function dimension(t) {
  if (t.isCubeTexture) return "cube";
  if (t.isArrayTexture || t.isDataArrayTexture || t.isCompressedArrayTexture) return "2d-array";
  if (t.is3DTexture || t.isData3DTexture || t.isStorage3DTexture) return "3d";
  return "2d";
}

function viewOf(data,dimension,binding) {
  const texture=data.texture;
  if (!texture.createView) return texture;
  // Views can live only as long as the allocation. A mip promotion may
  // replace it while the JS Texture and the node both stay the same.
  if (data.viewOwner!==texture) {
    data.viewOwner=texture;
    data.views=new Map();
  }
  const baseMipLevel=binding.mipLevel ?? 0;
  const mipLevelCount=binding.store ? 1 : texture.mipLevelCount-baseMipLevel;
  const aspect=binding.texture.isDepthTexture ? "depth-only" : "all";
  const key=[dimension,aspect,baseMipLevel,mipLevelCount].join("/");
  if (!data.views.has(key)) data.views.set(key,texture.createView({dimension,aspect,baseMipLevel,mipLevelCount}));
  return data.views.get(key);
}

function getBinding(backend,item,binding) {
  const visibility=item.visibility;
  const layout={binding,visibility};
  let resource,identity;
  if (item.isStorageBuffer || item.isUniformBuffer) {
    const key=item.isStorageBuffer ? item.attribute : item;
    if (item.isStorageBuffer) backend.createStorageAttribute(key);
    else backend.createUniformBuffer(item);
    const write=visibility&4 ? item.access==="readWrite" || item.access==="writeOnly" :
      (visibility&2) && item.nodeUniform?.isAtomic;
    const type=item.isStorageBuffer ? write ? "storage" : "read-only-storage" : "uniform";
    layout.buffer={type};
    identity=backend.get(key).buffer;
    resource={buffer:identity};
  } else if (item.isSampledTexture) {
    const t=item.texture;
    if (!backend.get(t).initialized) {
      if (t.isExternalTexture) backend.createTexture(t);
      else if (!backend.renderer._map(t,true)) backend.createDefaultTexture(t);
    }
    const data=backend.get(t),texture=data.texture;
    if (!texture) throw Error("Uninitialized texture binding "+item.name);
    const viewDimension=dimension(t),format=texture.format;
    if (item.store) {
      const access=item.access==="readWrite" ? "read-write" : item.access==="writeOnly" ? "write-only" : "read-only";
      layout.storageTexture={access,format,viewDimension};
    } else {
      const multisampled=texture.sampleCount>1;
      const sampleType=t.isDepthTexture ? "depth" : format.endsWith("uint") ? "uint" :
        format.endsWith("sint") ? "sint" : multisampled ||
        format.endsWith("32float") && !backend.hasFeature("float32-filterable") ? "unfilterable-float" : "float";
      layout.texture={viewDimension,sampleType,multisampled};
    }
    resource=identity=viewOf(data,viewDimension,item);
  } else if (item.isSampler) {
    backend.updateSampler(item);
    const t=item.texture;
    const compare=t.isDepthTexture && t.compareFunction!=null && item.textureNode?.isSampleCompare?.() &&
      backend.hasCompatibility("depthTextureCompare");
    layout.sampler={type:compare ? "comparison" : t.isDepthTexture ? "non-filtering" : "filtering"};
    resource=identity=backend.get(item).sampler;
  } else throw TypeError("Unsupported GPU binding "+item.name);
  return {layout,entry:{binding,resource},identity};
}

function updateGL(backend,group,groups) {
  let textures=0,uniformBuffers=0;
  for (const other of groups) {
    Object.assign(backend.get(other),{textures,uniformBuffers});
    for (const b of other.bindings) {
      if (b.isSampledTexture) textures++;
      else if (b.isUniformBuffer) uniformBuffers++;
    }
  }
  for (const item of group.bindings) {
    if (item.isSampledTexture) {
      const t=item.texture;
      if (!backend.get(t).textureGPU && !backend.renderer._map(t,true)) backend.createDefaultTexture(t);
      const {textureGPU,glTextureType}=backend.get(t);
      Object.assign(backend.get(item),{textureGPU,glTextureType});
    } else if (item.isUniformBuffer) backend.updateBinding(item);
  }
}

export class BackendBindings extends BackendTextures {
  _layouts=new Map();
  createBindings(group,groups=[group],cacheKey="",version=0) {
    this.updateBindings(group,groups,cacheKey,version);
  }
  updateBindings(group,groups=[group],cacheKey="",version=0) {
    if (this.gl) return updateGL(this,group,groups);
    const data=this.get(group);
    const bindings=group.bindings.map((item,i)=>getBinding(this,item,i));
    const entries=bindings.map(b=>b.layout);
    const layoutKey=JSON.stringify(entries);
    if (data.layoutKey!==layoutKey) {
      this.deleteBindGroupData(group);
      let layout=this._layouts.get(layoutKey);
      if (!layout) {
        const layoutGPU=this.device ? this.device.createBindGroupLayout({entries}) : entries;
        this._layouts.set(layoutKey,layout={layoutGPU,usedTimes:0});
      }
      layout.usedTimes++;
      Object.assign(data,{layout,layoutKey});
    }
    const cached=cacheKey!=="";
    // The caller's cache key is useful across frames, but cannot revive
    // a bind group that refers to a freed buffer or replaced image.
    if (cached) {
      data.groups ??= Object.create(null);
      data.versions ??= Object.create(null);
      data.identities ??= Object.create(null);
      if (data.versions[cacheKey]===version &&
          bindings.every((b,i)=>data.identities[cacheKey][i]===b.identity)) {
        data.group=data.groups[cacheKey];
        return;
      }
    }
    const descriptor={label:group.name,layout:data.layout.layoutGPU,entries:bindings.map(b=>b.entry)};
    data.group=this.device ? this.device.createBindGroup(descriptor) : descriptor;
    if (cached) {
      data.groups[cacheKey]=data.group;
      data.versions[cacheKey]=version;
      data.identities[cacheKey]=bindings.map(b=>b.identity);
    }
  }
  deleteBindGroupData(group) {
    const data=this.get(group);
    if (data.layout && --data.layout.usedTimes===0) this._layouts.delete(data.layoutKey);
    delete data.layout;
    delete data.layoutKey;
    delete data.group;
    delete data.groups;
    delete data.versions;
    delete data.identities;
  }
}

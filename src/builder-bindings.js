import { BuilderTypes } from "./builder-types.js";
import { BindGroup, TextureBinding, BufferBinding, UniformBinding } from "./node-bindings.js";
import { storageFormat } from "./storage-format.js";

const visibility={vertex:1,fragment:2,compute:4};
const stages=()=>({vertex:Object.create(null),fragment:Object.create(null),compute:Object.create(null)});
const precision=node=>/^(low|medium|high)$/.test(node.precision) ? node.precision+"p " : "";
const shared=new WeakMap();
const storageNames=["rgba8unorm","rgba16float","rgba32float","r32float"];
const isBuffer=type=>/buffer$/i.test(type);
const isTexture=type=>/texture/i.test(type);
const array=t=>t.isArrayTexture || t.isDataArrayTexture || t.isCompressedArrayTexture;
const volume=t=>t.is3DTexture || t.isData3DTexture || t.isStorage3DTexture;

function bindGroup(builder,name,bindings) {
  const group=bindings[0].groupNode;
  if (!group.shared || !builder.renderer || !bindings.every(b=>b.groupNode===group))
    return new BindGroup(name,bindings);
  let byGroup=shared.get(builder.renderer);
  if (!byGroup) shared.set(builder.renderer,byGroup=new WeakMap());
  const prior=byGroup.get(group);
  // A group with the same name may describe a different material layout.
  // Share only when both the binding order and all node references agree.
  if (prior && prior.bindings.length===bindings.length && bindings.every((b,i)=>{
    const other=prior.bindings[i];
    if (b.name!==other.name || b.node!==other.node || b.visibility!==other.visibility ||
        b.access!==other.access || b.store!==other.store || b.mipLevel!==other.mipLevel) return false;
    if (!b.isUniformsGroup) return true;
    return other.isUniformsGroup && b.uniforms.length===other.uniforms.length && b.uniforms.every((u,j)=>
      u.name===other.uniforms[j].name && u.getType()===other.uniforms[j].getType() &&
      u.nodeUniform.node===other.uniforms[j].nodeUniform.node);
  })) return prior;
  const current=new BindGroup(name,bindings);
  byGroup.set(group,current);
  return current;
}

function samplerType(builder,u) {
  const {node}=u,t=node.value;
  const compare=t.compareFunction!=null && (t.isCubeTexture || node.isSampleCompare?.());
  const component=t.pboComponent ?? builder.getComponentTypeFromTexture(t);
  const dimension=t.isCubeTexture ? "Cube" : volume(t) ? "3D" : array(t) ? "2DArray" : "2D";
  return (component==="float" ? "" : component[0])+"sampler"+dimension+(compare ? "Shadow" : "");
}

function textureType(b,u,stage) {
  const {node}=u,t=node.value;
  const component=b.getComponentTypeFromTexture(t)[0]+"32";
  const dimension=t.isCubeTexture ? "cube" : volume(t) ? "3d" : array(t) ? "2d_array" : "2d";
  if (node.isStorageTextureNode)
    return "texture_storage_"+dimension+"<"+storageNames[storageFormat(t)]+", "+b.getStorageAccess(node,stage)+">";
  const depth=t.isDepthTexture && !(b.renderer?.backend?.compatibilityMode && !t.compareFunction);
  const samples=b.renderer?.backend?.utils?.getTextureSampleData?.(t)?.primarySamples ?? t.samples ?? 1;
  return "texture_"+(depth ? "depth_" : "")+(samples>1 ? "multisampled_" : "")+
    dimension+(depth ? "" : "<"+component+">");
}

function wgslBlock(prefix,name,access,body) {
  return "struct "+name+"Struct {\n\t"+body+"\n};\n"+prefix+"\nvar<"+access+"> "+name+" : "+name+"Struct;";
}

export class BuilderBindings extends BuilderTypes {
  _resetBindings() {
    this.bindings=stages();
    this.bindGroups=null;
    this.bindingsIndexes=Object.create(null);
    this.uniformGroups=Object.create(null);
    this.uniformGroupsBindings=Object.create(null);
    this._bufferIndex=0;
  }
  getBindGroupArray(name,stage=this.shaderStage) {
    const groups=this.bindings[stage] ??= Object.create(null);
    this.bindingsIndexes[name] ??= {binding:0,group:Object.keys(this.bindingsIndexes).length};
    return groups[name] ??= [];
  }
  getBindings() {
    if (this.bindGroups) return this.bindGroups;
    const merged=new Map();
    for (const stage of ["fragment","vertex","compute"])
      for (const [name,bindings] of Object.entries(this.bindings[stage])) {
        if (!bindings.length) continue;
        if (!merged.has(name)) merged.set(name,new Set());
        for (const entry of bindings) merged.get(name).add(entry);
      }
    this.bindGroups=Array.from(merged,([name,entries])=>bindGroup(this,name,[...entries]));
    this._indexBindings();
    return this.bindGroups;
  }
  _indexBindings() {
    this.bindGroups.forEach(({name,bindings},group)=>{
      const indices=this.bindingsIndexes[name];
      indices.group=group;
      indices.binding=this.webgpu ? bindings.length : 0;
      if (this.uniformGroups[name])
        this.uniformGroupsBindings[name]={id:group,index:bindings.findIndex(u=>u.isUniformsGroup)};
    });
  }
  sortBindingGroups() {
    this.getBindings().sort((a,b)=>a.bindings[0].groupNode.order-b.bindings[0].groupNode.order);
    this._indexBindings();
  }
  _bindUniform(uniform,stage,data) {
    const {node,type,groupNode:group}=uniform;
    if (!group || data.uniformGPU) return;
    const bindings=this.getBindGroupArray(group.name,stage);
    this.bindGroups=null;
    const mask=this.webgpu ? visibility[stage] ?? 0 : 0;
    if (isTexture(type)) {
      const texture=new TextureBinding(uniform,true,this.getNodeAccess?.(node,stage));
      texture.setVisibility(mask);
      const sampler=this.webgpu && (node.value.isCubeTexture || node.gatherNode ||
        (!texture.store && !this.isUnfilterable(node.value))) ? new TextureBinding(uniform,false) : null;
      sampler?.setVisibility(mask);
      const entries=sampler ? [sampler,texture] : [texture];
      bindings.push(...entries);
      data.uniformGPU=this.webgpu ? entries : texture;
    } else if (isBuffer(type)) {
      const name=this.webgpu ? (node.isStorageBufferNode ? "StorageBuffer_" : "UniformBuffer_")+this._bufferIndex++ :
        "NodeBuffer_"+group.name+"_"+bindings.length;
      const buffer=new BufferBinding(name,node);
      buffer.setVisibility(mask);
      bindings.push(buffer);
      data.uniformGPU=buffer;
    } else {
      const block=this.uniformGroups[group.name] ??= new UniformBinding(group,!this.webgpu);
      if (!bindings.includes(block)) bindings.push(block);
      if (this.webgpu) block.setVisibility(7);
      const item=this.getNodeUniform(uniform,type);
      const prior=block.uniforms.find(u=>u.name===item.name);
      if (prior && prior.getType()!==type) throw Error("Conflicting types for uniform "+item.name);
      if (!prior) block.addUniform(item);
      data.uniformGPU=item;
    }
  }
  getUniformBufferName(u,stage=this.shaderStage) {
    return this.getDataFromNode(u.node,stage,this.globalCache).uniformGPU.name;
  }
  getUniforms(stage=this.shaderStage) {
    const records=this.uniforms[stage] ?? [];
    const groups=this.getBindings();
    const textures=[],buffers=[],blocks=new Map();
    for (const u of records) {
      const {name,node,type,groupNode}=u;
      if (!groupNode) continue;
      const key=groupNode.name;
      const data=this.getDataFromNode(node,stage,this.globalCache);
      const entries=this.getBindGroupArray(key,stage);
      const group=this.bindingsIndexes[key].group;
      const prefix=b=>{
        // A shared group can be owned by an earlier builder. Resolve its
        // slot by position when equivalent resources have distinct wrappers.
        const list=groups[group].bindings;
        const at=list.indexOf(b);
        const index=at<0 ? list.findIndex(item=>item.name===b.name && item.node===b.node) : at;
        if (index<0) throw Error("Unbound resource "+b.name+" in "+key);
        return "@binding( "+index+" ) @group( "+group+" )";
      };
      if (isTexture(type)) {
        if (!this.webgpu) {
          textures.push("uniform "+precision(node)+samplerType(this,u)+" "+name+";");
        } else {
          for (const binding of data.uniformGPU) {
            const kind=binding.isSampledTexture ? textureType(this,u,stage) :
              this.isSampleCompare(node.value) && node.isSampleCompare() ? "sampler_comparison" : "sampler";
            textures.push(prefix(binding)+" var "+binding.name+" : "+kind+";");
          }
        }
      } else if (isBuffer(type)) {
        const kind=this.getType(node.bufferType?.glslName ?? node.bufferType ?? node.nodeType);
        const count=node.bufferCount>0 ? node.bufferCount : "";
        if (this.webgpu) {
          const access=node.isStorageBufferNode ? "storage, "+this.getStorageAccess(node,stage) : "uniform";
          const element=node.isAtomic ? "atomic<"+kind+">" : kind;
          const body="value : array< "+element+(count && type==="buffer" ? ", "+count : "")+" >";
          buffers.push(wgslBlock(prefix(data.uniformGPU),name,access,body));
        } else textures.push("uniform "+this.getUniformBufferName(u,stage)+" {\n\t"+kind+" "+name+"["+count+"];\n};\n");
      } else if (!blocks.has(key)) {
        const block=entries.find(item=>item.isUniformsGroup);
        const fields=block.uniforms.map(item=>{
          const type=this.getType(this.getVectorType(item.getType()));
          return this.webgpu ? item.name+" : "+type : precision(item.nodeUniform.node)+type+" "+item.name+";";
        });
        blocks.set(key,this.webgpu ? wgslBlock(prefix(block),key,"uniform",fields.join(",\n\t")) :
          "layout( std140 ) uniform "+key+" {\n\t"+fields.join("\n\t")+"\n};");
      }
    }
    return (this.webgpu ? [...textures,...buffers,...blocks.values()] : [...blocks.values(),...textures]).join("\n");
  }
}

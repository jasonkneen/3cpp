let nextId=0;
const align=(n,a)=>Math.ceil(n/a)*a;

export class BindGroup {
  constructor(name,bindings) { this.id=nextId++;this.name=name;this.bindings=bindings; }
}

class Binding {
  constructor(name,node,groupNode) {
    this.name=name;
    this.node=node;
    this.groupNode=groupNode;
    this.visibility=0;
  }
  setVisibility(mask) { this.visibility|=mask; }
  clone() { return Object.assign(Object.create(Object.getPrototypeOf(this)),this); }
}

export class TextureBinding extends Binding {
  constructor(uniform,texture,access) {
    const {name,node,groupNode}=uniform;
    super(texture ? name : name+"_sampler",node,groupNode);
    this.isSampler=true;
    this.textureNode=node;
    this.access=access;
    if (texture) {
      this.isSampledTexture=true;
      this.store=!!node.isStorageTextureNode;
      this.mipLevel=this.store ? node.mipLevel : 0;
      if (node.value.isCubeTexture) this.isSampledCubeTexture=true;
      if (node.value.is3DTexture || node.value.isData3DTexture) this.isSampledTexture3D=true;
    }
  }
  get texture() { return this.node.value; }
  update() {
    const texture=this.texture;
    if (this._texture===texture && this._version===texture.version) return false;
    this._texture=texture;
    this._version=texture.version;
    return true;
  }
}

export class BufferBinding extends Binding {
  constructor(name,node,group=node.groupNode) {
    super(name,node,group);
    this.isBuffer=true;
    this.bytesPerElement=4;
    this._ranges=[];
    if (node?.isStorageBufferNode) {
      this.isStorageBuffer=true;
      this.access=node.access;
    } else this.isUniformBuffer=true;
  }
  get buffer() { return this.node.value.array ?? this.node.value; }
  get attribute() { return this.node.value; }
  get byteLength() { return align(this.buffer.byteLength,16); }
  get updateRanges() { return this.node?.updateRanges ?? this._ranges; }
  addUpdateRange(start,count) { this.updateRanges.push({start,count}); }
  clearUpdateRanges() { this.updateRanges.length=0; }
  update() { return true; }
  release() { this.clearUpdateRanges(); }
}

// Pack the same layout consumed by a std140 block and a WGSL uniform
// struct. Offsets and update ranges use 32-bit words, including matrix pads.
export class UniformBinding extends BufferBinding {
  constructor(group,gl) {
    super(group.name,null,group);
    this.isUniformsGroup=this.isNodeUniformsGroup=true;
    this.gl=gl;
    this.uniforms=[];
    this._dirty=new Set();
    this._size=0;
  }
  addUniform(uniform) {
    this.uniforms.push(uniform);
    this._layout();
    return this;
  }
  removeUniform(uniform) {
    const i=this.uniforms.indexOf(uniform);
    if (i>=0) { this.uniforms.splice(i,1);this._layout(); }
    return this;
  }
  _layout() {
    let words=0;
    this.uniforms.forEach((u,index)=>{
      const type=u.getType();
      const mat2=type==="mat2" && this.gl;
      const alignment=mat2 ? 4 : Math.min(4,u.boundary/4);
      u.offset=align(words,alignment);
      u.index=index;
      words=u.offset+(mat2 ? 8 : u.itemSize);
    });
    this._size=align(words,4);
    this.release();
  }
  get buffer() { return this._buffer ??= new Float32Array(this._size); }
  get values() { return this._values ??= new Array(this._size); }
  get byteLength() { return this._size*4; }
  clearUpdateRanges() { super.clearUpdateRanges();this._dirty.clear(); }
  addUniformUpdateRange(u) {
    if (this._dirty.has(u)) return;
    this._dirty.add(u);
    this.addUpdateRange(u.offset,u.getType()==="mat2" && this.gl ? 8 : u.itemSize);
  }
  updateByType(u) {
    const type=u.getType(),v=u.getValue(),values=this.values;
    const dest=/^(i|ivec)/.test(type) ? (this._signed ??= new Int32Array(this.buffer.buffer)) :
      /^[ub]/.test(type) ? (this._unsigned ??= new Uint32Array(this.buffer.buffer)) : this.buffer;
    const matrix=type.startsWith("mat") ? Number(type.at(-1)) : 0;
    const width=matrix ? matrix*matrix : u.itemSize;
    const elements=v?.elements ?? v;
    let changed=false;
    for (let i=0;i<width;i++) {
      const offset=matrix ? Math.floor(i/matrix)*(this.gl || matrix===3 ? 4 : matrix)+i%matrix : i;
      const value=width===1 ? v : elements[i] ?? v[(v.isColor ? "rgba" : "xyzw")[i]];
      const index=u.offset+offset;
      if (Object.is(values[index],value)) continue;
      dest[index]=values[index]=value;
      changed=true;
    }
    if (changed) this.addUniformUpdateRange(u);
    return changed;
  }
  update() {
    let changed=false;
    for (const u of this.uniforms) if (this.updateByType(u)) changed=true;
    return changed;
  }
  release() {
    super.release();
    this._buffer=this._values=this._signed=this._unsigned=null;
  }
  clone() {
    const copy=new UniformBinding(this.groupNode,this.gl);
    copy.visibility=this.visibility;
    for (const u of this.uniforms) copy.addUniform({...u});
    return copy;
  }
}

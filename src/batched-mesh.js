import { Mesh, MeshBasicMaterial, BufferGeometry, BufferAttribute, InstancedMesh,
  InstancedBufferAttribute, Matrix4 } from "./core.js";
import { Box3, Sphere, meshRaycast } from "./spatial.js";
import { engine } from "./engine.js";

// Allocate the shader lookup only when a graph reads batchIndirectIndex or
// batchColor. Reuse the same buffer across draws until sorting or colours change.
class BatchStream extends InstancedMesh {
  get _batchInfo() {
    if (this._lookup?.count !== this.count) {
      this._lookup = new InstancedBufferAttribute(new Float32Array(2*this.count),2);
      this._dirtyLookup = true;
    }
    if (this._dirtyLookup) {
      const colors = this._batchOwner._colors;
      for (let i=0;i<this.count;i++) {
        const id = this._indices[i];
        this._lookup.setXY(i,id,colors?.[4*id+3] ?? 1);
      }
      this._lookup.needsUpdate = true;
      this._dirtyLookup = false;
    }
    return this._lookup;
  }
}

const identity = new Matrix4();
function capacity(n,label) {
  if (!Number.isSafeInteger(n) || n<0) throw new RangeError("Invalid batch "+label);
  return n;
}
function resizeArray(old,Type,size,fill=0) {
  const a = new Type(size);
  if (fill) a.fill(fill);
  if (old) a.set(old.subarray(0,size));
  return a;
}
function indexType(vertices) { return vertices>65535 ? Uint32Array : Uint16Array; }
function slot(list) {
  const id = list.indexOf(null);
  return id<0 ? list.length : id;
}
function changed(attribute) {
  attribute.needsUpdate = true;
  attribute.clearUpdateRanges();
}

// Geometry ids name reserved slices of one vertex/index buffer. Instance ids
// name transform slots, not positions in the camera-dependent draw order.
export class BatchedMesh extends Mesh {
  isBatchedMesh = true;
  perObjectFrustumCulled = true;
  sortObjects = true;
  customSort = null;
  count = 1;
  boundingBox = null;
  boundingSphere = null;
  _ranges = [];
  _slots = [];
  _streams = [];
  _draws = [];
  _count = 0;
  _vertices = 0;
  _indices = 0;
  _version = 0;
  _view = new Float64Array(32);
  _bounds = new Float64Array(0);
  constructor(maxInstances=0,maxVertices=0,maxIndices=maxVertices*2,material=new MeshBasicMaterial()) {
    super(new BufferGeometry(),material);
    this.maxVertexCount = capacity(maxVertices,"vertex capacity");
    this.maxIndexCount = capacity(maxIndices,"index capacity");
    this.setInstanceCount(maxInstances);
  }
  get instanceCount() { return this._count; }
  get maxInstanceCount() { return this._ids.length; }
  get unusedVertexCount() { return this.maxVertexCount-this._vertices; }
  get unusedIndexCount() { return this.maxIndexCount-this._indices; }
  validateInstanceId(id) {
    if (!Number.isInteger(id) || !this._slots[id])
      throw new RangeError("Invalid batch instanceId "+id);
  }
  validateGeometryId(id) {
    if (!Number.isInteger(id) || !this._ranges[id])
      throw new RangeError("Invalid batch geometryId "+id);
  }
  _changed() {
    this._version++;
    this.boundingBox = this.boundingSphere = null;
  }
  _check(g) {
    if (!g?.attributes?.position) throw new TypeError("Batch geometry needs a position attribute");
    if (this.geometry.attributes.position) {
      if (!!g.index !== !!this.geometry.index) throw new TypeError("Batch geometry index layout mismatch");
      for (const [key,attr] of Object.entries(this.geometry.attributes)) {
        const src = g.attributes[key];
        if (!src || src.itemSize!==attr.itemSize || src.normalized!==attr.normalized)
          throw new TypeError("Batch geometry attribute mismatch for "+key);
      }
    }
    const count = g.attributes.position.count;
    for (const a of Object.values(g.attributes))
      if (a.count!==count) throw new RangeError("Mismatched batch attribute count");
    if (g.index) for (const i of g.index.array)
      if (i<0 || i>=count) throw new RangeError("Batch index outside vertex array");
  }
  _allocate(g) {
    for (const [key,attr] of Object.entries(g.attributes)) {
      const Type = attr.array.constructor;
      this.geometry.setAttribute(key,new BufferAttribute(
        new Type(this.maxVertexCount*attr.itemSize),attr.itemSize,attr.normalized));
    }
    if (g.index) {
      const Type = indexType(this.maxVertexCount);
      this.geometry.setIndex(new BufferAttribute(new Type(this.maxIndexCount),1));
    }
  }
  addGeometry(g,reservedVertexCount=-1,reservedIndexCount=-1) {
    this._check(g);
    const vertexCount = g.attributes.position.count, indexCount = g.index?.count ?? -1;
    const vertices = reservedVertexCount===-1 ? vertexCount : capacity(reservedVertexCount,"vertex reservation");
    const indices = !g.index ? 0 : reservedIndexCount===-1 ? indexCount : capacity(reservedIndexCount,"index reservation");
    if (vertices<vertexCount || indices<indexCount || vertices>this.unusedVertexCount ||
        indices>this.unusedIndexCount) throw new RangeError("Batch geometry capacity exceeded");
    if (!this.geometry.attributes.position) this._allocate(g);
    const id = slot(this._ranges);
    const range = {
      vertexStart:this._vertices,vertexCount,reservedVertexCount:vertices,
      indexStart:g.index ? this._indices : -1,indexCount,reservedIndexCount:g.index ? indices : -1,
      start:g.index ? this._indices : this._vertices,count:g.index ? indexCount : vertexCount,
    };
    if (this._bounds.length < (id+1)*4)
      this._bounds = resizeArray(this._bounds,Float64Array,Math.max(16,(id+1)*8));
    this._ranges[id] = {range,box:new Box3(),sphere:new Sphere()};
    this._vertices += vertices;
    this._indices += indices;
    this._write(id,g);
    return id;
  }
  setGeometryAt(id,g) {
    this.validateGeometryId(id);
    this._check(g);
    const {range} = this._ranges[id];
    if (g.attributes.position.count>range.reservedVertexCount || (g.index?.count ?? -1)>range.reservedIndexCount)
      throw new RangeError("Geometry exceeds batch reservation");
    this._write(id,g);
    return id;
  }
  _write(id,g) {
    const {range:r,box,sphere} = this._ranges[id];
    r.vertexCount = g.attributes.position.count;
    r.indexCount = g.index?.count ?? -1;
    r.count = g.index ? r.indexCount : r.vertexCount;
    for (const [key,dst] of Object.entries(this.geometry.attributes)) {
      const src = g.attributes[key], size = dst.itemSize;
      if (!src.isInterleavedBufferAttribute && src.array.constructor===dst.array.constructor)
        dst.array.set(src.array,r.vertexStart*size);
      else for (let i=0; i<r.vertexCount; i++) for (let j=0; j<size; j++)
        dst.setComponent(i+r.vertexStart,j,src.getComponent(i,j));
      dst.array.fill(0,(r.vertexStart+r.vertexCount)*size,(r.vertexStart+r.reservedVertexCount)*size);
      changed(dst);
    }
    if (g.index) {
      const dst = this.geometry.index;
      for (let i=0; i<r.indexCount; i++) dst.array[r.indexStart+i] = g.index.array[i]+r.vertexStart;
      dst.array.fill(r.vertexStart,r.indexStart+r.indexCount,r.indexStart+r.reservedIndexCount);
      changed(dst);
    }
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingSphere) g.computeBoundingSphere();
    box.copy(g.boundingBox);
    sphere.copy(g.boundingSphere);
    sphere.center.toArray(this._bounds,4*id);
    this._bounds[4*id+3] = sphere.radius;
    this.geometry.boundingBox = this.geometry.boundingSphere = null;
    this._changed();
  }
  getGeometryRangeAt(id,out={}) {
    this.validateGeometryId(id);
    return Object.assign(out,this._ranges[id].range);
  }
  getBoundingBoxAt(id,out) {
    this.validateGeometryId(id);
    return out.copy(this._ranges[id].box);
  }
  getBoundingSphereAt(id,out) {
    this.validateGeometryId(id);
    return out.copy(this._ranges[id].sphere);
  }
  deleteGeometry(id) {
    this.validateGeometryId(id);
    for (let i=0; i<this._slots.length; i++)
      if (this._slots[i]?.geometry===id) this.deleteInstance(i);
    this._ranges[id] = null;
    this._changed();
    return this;
  }
  optimize() {
    let vertex = 0, index = 0;
    const live = this._ranges.filter(Boolean).sort((a,b)=>a.range.vertexStart-b.range.vertexStart);
    for (const {range:r} of live) {
      for (const dst of Object.values(this.geometry.attributes)) {
        const size = dst.itemSize;
        dst.array.copyWithin(vertex*size,r.vertexStart*size,(r.vertexStart+r.reservedVertexCount)*size);
        changed(dst);
      }
      if (this.geometry.index) {
        const dst = this.geometry.index, delta = vertex-r.vertexStart;
        for (let i=0; i<r.reservedIndexCount; i++)
          dst.array[index+i] = dst.array[r.indexStart+i]+delta;
        r.start = r.indexStart = index;
        index += r.reservedIndexCount;
        changed(dst);
      } else r.start = vertex;
      r.vertexStart = vertex;
      vertex += r.reservedVertexCount;
    }
    this._vertices = vertex;
    this._indices = index;
    this.geometry.index?.array.fill(0,index);
    for (const a of Object.values(this.geometry.attributes)) a.array.fill(0,vertex*a.itemSize);
    this._changed();
    return this;
  }
  setGeometrySize(vertices,indices=vertices*2) {
    capacity(vertices,"vertex capacity");
    capacity(indices,"index capacity");
    if (vertices<this._vertices || indices<this._indices)
      throw new RangeError("Cannot shrink an occupied geometry range");
    const geometry = this.geometry;
    for (const [key,a] of Object.entries(geometry.attributes))
      geometry.setAttribute(key,new BufferAttribute(
        resizeArray(a.array,a.array.constructor,vertices*a.itemSize),a.itemSize,a.normalized));
    if (geometry.index)
      geometry.setIndex(new BufferAttribute(resizeArray(geometry.index.array,indexType(vertices),indices),1));
    this.maxVertexCount = vertices;
    this.maxIndexCount = indices;
    this._changed();
  }
  setInstanceCount(n) {
    capacity(n,"instance capacity");
    if (n<this._slots.length) {
      if (this._slots.slice(n).some(Boolean)) throw new RangeError("Cannot shrink occupied batch slots");
      this._slots.length = n;
    }
    this._ids = resizeArray(this._ids,Int32Array,n,-1);
    this._matrices = resizeArray(this._matrices,Float32Array,n*16);
    if (this._colors) this._colors = resizeArray(this._colors,Float32Array,n*4,1);
    this._order = new Float64Array(n*3);
    this._changed();
  }
  addInstance(geometry) {
    this.validateGeometryId(geometry);
    if (this._count===this.maxInstanceCount) throw new RangeError("Batch instance capacity exceeded");
    const id = this._count===this._slots.length ? this._count : slot(this._slots);
    this._slots[id] = {geometry,visible:true};
    this._ids[id] = geometry;
    identity.toArray(this._matrices,id*16);
    this._colors?.fill(1,id*4,id*4+4);
    this._count++;
    this._changed();
    return id;
  }
  deleteInstance(id) {
    this.validateInstanceId(id);
    this._slots[id] = null;
    this._ids[id] = -1;
    this._count--;
    this._changed();
    return this;
  }
  getGeometryIdAt(id) {
    this.validateInstanceId(id);
    return this._slots[id].geometry;
  }
  setGeometryIdAt(id,geometry) {
    this.validateInstanceId(id);
    this.validateGeometryId(geometry);
    this._slots[id].geometry = geometry;
    if (this._slots[id].visible) this._ids[id] = geometry;
    this._changed();
    return this;
  }
  setVisibleAt(id,visible) {
    this.validateInstanceId(id);
    this._slots[id].visible = !!visible;
    this._ids[id] = visible ? this._slots[id].geometry : -1;
    this._version++;
    return this;
  }
  getVisibleAt(id) {
    this.validateInstanceId(id);
    return this._slots[id].visible;
  }
  setMatrixAt(id,m) {
    this.validateInstanceId(id);
    m.toArray(this._matrices,16*id);
    this._changed();
    return this;
  }
  getMatrixAt(id,m) {
    this.validateInstanceId(id);
    return m.fromArray(this._matrices,16*id);
  }
  setColorAt(id,color) {
    this.validateInstanceId(id);
    this._colors ??= new Float32Array(this.maxInstanceCount*4).fill(1);
    this._colors[id*4+3] = 1;
    color.toArray(this._colors,id*4);
    this._version++;
    return this;
  }
  getColorAt(id,out) {
    this.validateInstanceId(id);
    if (!this._colors) return out.setScalar(1);
    return out.fromArray(this._colors,id*4);
  }
  computeBoundingBox() {
    const out = this.boundingBox ??= new Box3(), box = new Box3(), transform = new Matrix4();
    out.makeEmpty();
    this._slots.forEach((s,i)=>{
      if (s) out.union(box.copy(this._ranges[s.geometry].box).applyMatrix4(this.getMatrixAt(i,transform)));
    });
  }
  computeBoundingSphere() {
    const out = this.boundingSphere ??= new Sphere(), sphere = new Sphere(), transform = new Matrix4();
    out.makeEmpty();
    this._slots.forEach((s,i)=>{
      if (s) out.union(sphere.copy(this._ranges[s.geometry].sphere).applyMatrix4(this.getMatrixAt(i,transform)));
    });
  }
  setCustomSort(fn) {
    this.customSort = fn;
    this._version++;
    return this;
  }
  raycast(raycaster,hits) {
    // Reuse the C++ instance/triangle intersection routine per geometry.
    // Keep original batch ids even when hidden or deleted slots leave gaps.
    const groups = new Map();
    this._slots.forEach((s,id)=>{
      if (!s?.visible) return;
      if (!groups.has(s.geometry)) groups.set(s.geometry,[]);
      groups.get(s.geometry).push(id);
    });
    for (const [geometry,ids] of groups) {
      const {range,box} = this._ranges[geometry];
      const matrices = new Float32Array(16*ids.length);
      ids.forEach((id,i)=>matrices.set(this._matrices.subarray(16*id,16*id+16),i*16));
      const start = hits.length;
      meshRaycast.call({
        isInstancedMesh:true,matrixWorld:this.matrixWorld,material:this.material,
        count:ids.length,instanceMatrix:{array:matrices},
        geometry:{attributes:this.geometry.attributes,index:this.geometry.index,
          boundingBox:box,drawRange:range},
      },raycaster,hits);
      for (let i=start; i<hits.length; i++) {
        const hit = hits[i];
        hit.object = this;
        hit.batchId = ids[hit.instanceId];
        delete hit.instanceId;
      }
    }
  }
  copy(source,recursive=true) {
    this._releaseStreams();
    super.copy(source,recursive);
    this.geometry = source.geometry.clone();
    this.maxVertexCount = source.maxVertexCount;
    this.maxIndexCount = source.maxIndexCount;
    this._slots = source._slots.map(s=>s && {...s});
    this._ranges = source._ranges.map(r=>r && {
      range:{...r.range},box:r.box.clone(),sphere:r.sphere.clone(),
    });
    for (const key of ["_vertices","_indices","_count","sortObjects","customSort","perObjectFrustumCulled"])
      this[key] = source[key];
    for (const key of ["_matrices","_colors","_ids","_bounds"])
      this[key] = source[key]?.slice();
    this._order = new Float64Array(source._order.length);
    this._changed();
    this.boundingBox = source.boundingBox?.clone() ?? null;
    this.boundingSphere = source.boundingSphere?.clone() ?? null;
    return this;
  }
  _releaseStreams() {
    for (const stream of this._streams) stream.dispose();
    this._streams.length = this._draws.length = 0;
    this._built = -1;
  }
  dispose() {
    this._releaseStreams();
    this.geometry.dispose();
    super.dispose();
  }
  // Each run of compatible copies shares the packed geometry and has a
  // single hardware instance stream. Static camera/transform pairs skip
  // sorting, repacking and buffer uploads on subsequent frames.
  _prepare(camera,material,projection=camera.projectionMatrix) {
    if (!this._count) return [];
    const visible = this.frustumCulled && this.perObjectFrustumCulled;
    const custom = this.sortObjects && this.customSort;
    const flags = +visible | (this.sortObjects && !custom ? 2 : 0) | (material.transparent ? 4 : 0);
    const view = this._currentView ??= new Float64Array(32);
    view.set(projection.elements);
    const mv = this._modelView ??= new Matrix4();
    view.set(mv.multiplyMatrices(camera.matrixWorldInverse,this.matrixWorld).elements,16);
    if (custom || this._built!==this._version || flags!==this._flags ||
        ((visible || this.sortObjects) && !view.every((n,i)=>n===this._view[i]))) {
      this._view.set(view);
      this._flags = flags;
      const count = this._slots.length;
      const order = this._order;
      let n = engine.batchOrder(count,this._ids.subarray(0,count),this._matrices.subarray(0,16*count),
        this._ranges.length,this._bounds,view,flags,order.subarray(0,count*3));
      if (custom) {
        const items = [];
        const keys = new Map();
        for (let i=0; i<n; i++) {
          const index = order[i*3], {start,count} = this._ranges[this._ids[index]].range;
          items.push({index,start,count,z:order[3*i+2]});
          keys.set(index,order[3*i+1]);
        }
        custom.call(this,items,camera);
        if (items.length>n) throw new RangeError("Batch sort added unknown instances");
        n = items.length;
        items.forEach(({index},i)=>{
          if (!keys.has(index)) throw new RangeError("Batch sort referenced an invisible instance");
          order[3*i] = index;
          order[3*i+1] = keys.get(index);
        });
      }
      this._draws.length = 0;
      for (let i=0; i<n;) {
        const first = i, key = order[3*i+1];
        while (i<n && order[3*i+1]===key) ++i;
        this._draws.push(this._stream(this._draws.length,first,i,key));
      }
      this._built = this._version;
    }
    for (const draw of this._draws) {
      draw.matrixWorld.copy(this.matrixWorld);
      draw.material = this.material;
      draw.renderOrder = this.renderOrder;
      draw.receiveShadow = this.receiveShadow;
      draw.castShadow = this.castShadow;
      draw.customDepthMaterial = this.customDepthMaterial;
      draw.customDistanceMaterial = this.customDistanceMaterial;
    }
    return this._draws;
  }
  _stream(slot,first,end,key) {
    const draw = this._streams[slot] ??= new BatchStream(this.geometry,this.material,0);
    draw._batchFirst = first;
    draw._batchOwner = this;
    draw._batchRange = this._ranges[Math.floor(key/2)].range;
    draw.frustumCulled = false;
    const count = end-first;
    let dirty = draw._version!==this._version || draw.count!==count;
    if (draw.count!==count) {
      draw._indices = new Int32Array(count);
      draw.instanceMatrix = new InstancedBufferAttribute(new Float32Array(16*count),16);
      draw.instanceColor = null;
      draw.count = count;
    }
    if (this._colors && !draw.instanceColor)
      draw.instanceColor = new InstancedBufferAttribute(new Float32Array(count*3),3);
    const matrices = draw.instanceMatrix.array, colors = draw.instanceColor?.array;
    let uploaded = false;
    for (let i=0; i<count; i++) {
      const id = this._order[(first+i)*3];
      if (!dirty && draw._indices[i]===id) continue;
      draw._indices[i] = id;
      uploaded = true;
      matrices.set(this._matrices.subarray(16*id,16*id+16),16*i);
      if (colors) colors.set(this._colors.subarray(4*id,4*id+3),3*i);
    }
    if (uploaded) {
      draw._dirtyLookup = true;
      draw.instanceMatrix.needsUpdate = true;
      if (colors) draw.instanceColor.needsUpdate = true;
    }
    draw._version = this._version;
    return draw;
  }
}

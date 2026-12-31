import { DataTexture, RGBAFormat, Vector3 } from "./core.js";
import { FloatType, UnsignedIntType, RedIntegerFormat } from "./constants.js";
import { Box3, Sphere } from "./spatial.js";

// r187 stores transforms and colours in square data textures. Convert only
// at the scene file boundary. Rendering uses the native instance streams.
export function writeBatch(batch,out,meta) {
  const n = batch.maxInstanceCount;
  const size = Math.ceil(Math.sqrt(n));
  const matrixSize = Math.max(4,Math.ceil(Math.sqrt(4*n)/4)*4);
  const texture = (source,side,integer=false)=>{
    const data = integer ? new Uint32Array(side*side) : new Float32Array(side*side*4);
    if (source) data.set(source);
    return new DataTexture(data,side,side,integer ? RedIntegerFormat : RGBAFormat,
      integer ? UnsignedIntType : FloatType).toJSON(meta);
  };
  out.type = "BatchedMesh";
  out.perObjectFrustumCulled = batch.perObjectFrustumCulled;
  out.sortObjects = batch.sortObjects;
  out.availableGeometryIds = [];
  out.availableInstanceIds = [];
  out.geometryInfo = batch._ranges.map((g,id)=>{
    if (g) return {...g.range,active:true,boundingBox:g.box.toJSON(),boundingSphere:g.sphere.toJSON()};
    out.availableGeometryIds.push(id);
    return {active:false};
  });
  out.instanceInfo = batch._slots.map((s,id)=>{
    if (s) return {visible:s.visible,active:true,geometryIndex:s.geometry};
    out.availableInstanceIds.push(id);
    return {visible:false,active:false,geometryIndex:-1};
  });
  out.geometryCount = batch._ranges.length;
  out.geometryInitialized = !!batch.geometry.attributes.position;
  out.nextVertexStart = batch._vertices;
  out.nextIndexStart = batch._indices;
  out.maxInstanceCount = n;
  out.maxVertexCount = batch.maxVertexCount;
  out.maxIndexCount = batch.maxIndexCount;
  out.matricesTexture = texture(batch._matrices,matrixSize);
  out.indirectTexture = texture(null,size,true);
  if (batch._colors) out.colorsTexture = texture(batch._colors,size);
  if (batch.boundingBox) out.boundingBox = batch.boundingBox.toJSON();
  if (batch.boundingSphere) out.boundingSphere = batch.boundingSphere.toJSON();
}

function rangeBounds(position,info) {
  const box = new Box3(), sphere = new Sphere();
  const v = new Vector3(), start = info.vertexStart, end = start+info.vertexCount;
  if (info.boundingBox) box.fromJSON(info.boundingBox);
  else for (let i=start; i<end; i++) box.expandByPoint(v.fromBufferAttribute(position,i));
  if (info.boundingSphere) sphere.fromJSON(info.boundingSphere);
  else {
    box.getCenter(sphere.center);
    let r2 = 0;
    for (let i=start; i<end; i++)
      r2 = Math.max(r2,v.fromBufferAttribute(position,i).distanceToSquared(sphere.center));
    sphere.radius = Math.sqrt(r2);
  }
  return {box,sphere};
}

export function readBatch(BatchedMesh,g,m,d,textures) {
  const pixels = (item,length)=>{
    const data = textures[item?.uuid]?.image?.data;
    if (!data || data.length<length) throw new Error("Missing or incomplete batch data texture");
    return data.subarray(0,length);
  };
  const valid = (start,count,reserved,limit)=>
    Number.isSafeInteger(start) && Number.isSafeInteger(count) && Number.isSafeInteger(reserved) &&
    start>=0 && count>=0 && count<=reserved && start+reserved<=limit;
  const n = d.maxInstanceCount, pos = g.attributes.position;
  const matrices = pixels(d.matricesTexture,n*16);
  const batch = new BatchedMesh(n,d.maxVertexCount,d.maxIndexCount,m);
  if (d.instanceInfo.length>n ||
      (d.geometryInitialized && (!pos || pos.count!==batch.maxVertexCount)) ||
      !valid(0,0,d.nextVertexStart,pos?.count ?? 0) ||
      (g.index && !valid(0,0,d.nextIndexStart,g.index.count)))
    throw new RangeError("Invalid batch dimensions");
  batch.geometry = g;
  batch.perObjectFrustumCulled = d.perObjectFrustumCulled ?? true;
  batch.sortObjects = d.sortObjects ?? true;
  batch._vertices = d.nextVertexStart;
  batch._indices = g.index ? d.nextIndexStart : 0;
  batch._matrices.set(matrices);
  if (d.colorsTexture) batch._colors = new Float32Array(pixels(d.colorsTexture,n*4));
  batch._bounds = new Float64Array(d.geometryInfo.length*4);
  batch._ranges = d.geometryInfo.map((info,id)=>{
    if (!info.active) return null;
    const {vertexStart,vertexCount,reservedVertexCount,indexStart,indexCount,reservedIndexCount} = info;
    if (!valid(vertexStart,vertexCount,reservedVertexCount,batch._vertices) ||
        (g.index && !valid(indexStart,indexCount,reservedIndexCount,batch._indices)))
      throw new RangeError("Invalid geometry range in batch");
    const {box,sphere} = rangeBounds(pos,info);
    sphere.center.toArray(batch._bounds,4*id);
    batch._bounds[4*id+3] = sphere.radius;
    const range = {vertexStart,vertexCount,reservedVertexCount,indexStart,indexCount,
      reservedIndexCount,start:g.index ? indexStart : vertexStart,count:g.index ? indexCount : vertexCount};
    return {range,box,sphere};
  });
  batch._slots = d.instanceInfo.map((info,id)=>{
    if (!info.active) return null;
    batch.validateGeometryId(info.geometryIndex);
    batch._count++;
    if (info.visible) batch._ids[id] = info.geometryIndex;
    return {geometry:info.geometryIndex,visible:!!info.visible};
  });
  if (d.boundingBox) batch.boundingBox = new Box3().fromJSON(d.boundingBox);
  if (d.boundingSphere) batch.boundingSphere = new Sphere().fromJSON(d.boundingSphere);
  return batch;
}

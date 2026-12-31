import { HalfFloatType } from "./constants.js";
import { UnsignedByteType } from "./render-target.js";
import { gpuLayout } from "./backend-buffers.js";

const materialFields=[
  "transparent","blending","premultipliedAlpha","blendSrc","blendDst","blendEquation",
  "blendSrcAlpha","blendDstAlpha","blendEquationAlpha","colorWrite","depthWrite","depthTest",
  "depthFunc","stencilWrite","stencilFunc","stencilFail","stencilZFail","stencilZPass",
  "stencilFuncMask","stencilWriteMask","polygonOffset","polygonOffsetFactor","polygonOffsetUnits",
  "side","alphaToCoverage",
];

// The GPU layout follows the uploaded representation, including aligned
// strides, and keeps interleaved columns in the same vertex buffer slot.
export function vertexLayout(backend,renderObject) {
  const attributes=renderObject.getAttributes?.() ?? Object.values(renderObject.geometry.attributes);
  const buffers=new Map();
  attributes.forEach((a,shaderLocation)=>{
    const key=backend.getBufferAttribute(a);
    const data=backend.get(key);
    const {Type,stride}=data.layout ?? gpuLayout(a,"vertex");
    const size=Type.BYTES_PER_ELEMENT;
    let buffer=buffers.get(key);
    if (!buffer) {
      const stepMode=key.isInstancedBufferAttribute || key.isInstancedInterleavedBuffer ? "instance" : "vertex";
      buffer={arrayStride:(data.pad ? 4 : stride)*size,stepMode,attributes:[]};
      buffers.set(key,buffer);
    }
    const isFloat=a.isFloat16BufferAttribute || Type===Float32Array || Type.name==="Float16Array";
    const base=isFloat ? "float" : (Type.name.startsWith("U") ? "u" : "s")+(a.normalized ? "norm" : "int");
    const width=a.itemSize===3 && size<4 ? 4 : a.itemSize;
    const format=base+size*8+(width===1 ? "" : "x"+width);
    const offset=a.isInterleavedBufferAttribute ? a.offset*size : 0;
    buffer.attributes.push({shaderLocation,offset,format});
  });
  return [...buffers.values()];
}

export function canvasFormat(backend) {
  const type=backend.parameters.outputType;
  if (type===HalfFloatType) return "rgba16float";
  if (type===UnsignedByteType || backend.isMetalBackend) return "bgra8unorm";
  return globalThis.navigator?.gpu?.getPreferredCanvasFormat() ?? "bgra8unorm";
}

export function depthFormat(backend,ctx) {
  if (!ctx.depth) return;
  if (ctx.depthTexture) return backend.get(ctx.depthTexture).format;
  if (backend.renderer.reversedDepthBuffer) return ctx.stencil ? "depth32float-stencil8" : "depth32float";
  return ctx.stencil ? "depth24plus-stencil8" : "depth24plus";
}

export function renderState(backend,{object,material,geometry,context:ctx}) {
  const texture=ctx.textures?.[0];
  const sampleCount=(ctx.textures ? ctx.sampleCount : backend.renderer.currentSamples)>=4 ? 4 : 1;
  const colorFormat=ctx.textures ? texture ? backend.get(texture).format : null : canvasFormat(backend);
  const colorSpace=ctx.textures ? texture?.colorSpace : backend.renderer.outputColorSpace;
  const depthStencilFormat=depthFormat(backend,ctx);
  const primitiveTopology=object.isPoints ? "point-list" :
    object.isLineSegments || object.isMesh && material.wireframe ? "line-list" :
    object.isLine ? "line-strip" : object.isMesh ? "triangle-list" : undefined;
  const stripIndexFormat=primitiveTopology==="line-strip" && geometry.index ?
    (geometry.index.array instanceof Uint16Array ? "uint16" : "uint32") : undefined;
  const frontFaceCW=object.isMesh && object.matrixWorld.determinantAffine()<0;
  return {frontFaceCW,sampleCount,colorSpace,colorFormat,depthStencilFormat,primitiveTopology,stripIndexFormat};
}

export function renderKey(backend,renderObject) {
  let layout="";
  for (const {arrayStride,stepMode,attributes} of vertexLayout(backend,renderObject)) {
    layout+=arrayStride+","+stepMode+",";
    for (const {shaderLocation,offset,format} of attributes)
      layout+=shaderLocation+","+offset+","+format+",";
  }
  const values=materialFields.map(k=>renderObject.material[k]);
  return [...values,...Object.values(renderState(backend,renderObject)),layout,renderObject.clippingContextCacheKey].join();
}

export function updateState(backend,renderObject) {
  const cached=backend.get(renderObject);
  const {material,geometryVersion,clippingContextCacheKey}=renderObject;
  const state=renderState(backend,renderObject);
  if (cached.material===material && cached.materialVersion===material.version &&
      cached.geometryVersion===geometryVersion && cached.clippingContextCacheKey===clippingContextCacheKey &&
      materialFields.every(k=>cached[k]===material[k]) && Object.keys(state).every(k=>cached[k]===state[k])) return false;
  Object.assign(cached,state,{material,materialVersion:material.version,geometryVersion,clippingContextCacheKey});
  for (const k of materialFields) cached[k]=material[k];
  return true;
}

import { renderKey, updateState } from "./backend-state.js";
import { glCompute } from "./gl-compute.js";
import { BackendPrograms } from "./backend-programs.js";
import { GLSLNodeBuilder, WGSLNodeBuilder } from "./node-builders.js";
import { makeRenderer, webgpu } from "./renderer.js";
import { connect } from "./webgl.js";
import { connectGPU, nativeGPU } from "#webgpu";
import { WebGLCoordinateSystem, WebGPUCoordinateSystem } from "./constants.js";
import { TimestampQueryPool } from "./gpu-time.js";
import { Color4 } from "./tsl-utils.js";

const glFeatures={
  "texture-compression-astc":"WEBGL_compressed_texture_astc",
  "texture-compression-etc2":"WEBGL_compressed_texture_etc",
  "texture-compression-etc1":"WEBGL_compressed_texture_etc1",
  "texture-compression-pvrtc":"WEBGL_compressed_texture_pvrtc",
  "texture-compression-s3tc":"WEBGL_compressed_texture_s3tc",
  "texture-compression-bc":"EXT_texture_compression_bptc",
  "timestamp-query":"EXT_disjoint_timer_query_webgl2",
  "clip-distances":"WEBGL_clip_cull_distance",
};
const gpuFeatures={
  "texture-compression-s3tc":"texture-compression-bc",
  "texture-compression-etc1":"texture-compression-etc2",
};

export class WebGLCapabilities {
  constructor(backend) {
    this.backend=backend;
    this.maxAnisotropy=this.maxUniformBlockSize=null;
  }
  getMaxAnisotropy() {
    if (this.maxAnisotropy!==null) return this.maxAnisotropy;
    const {gl,extensions}=this.backend;
    const name="EXT_texture_filter_anisotropic";
    return this.maxAnisotropy=extensions.has(name) ?
      gl.getParameter(extensions.get(name).MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 0;
  }
  getUniformBufferLimit() {
    const gl=this.backend.gl;
    return this.maxUniformBlockSize ??= gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE);
  }
}

// Renderer-independent metadata lives as long as the backend. The driver
// methods are installed on this same object once the C++ device is ready.
export class Backend extends BackendPrograms {
  constructor(parameters={}) {
    super();
    this.parameters={...parameters};
    this.domElement=this.renderer=null;
    this.data=new WeakMap();
    this.trackTimestamp=parameters.trackTimestamp===true;
    this.timestampQueryPool={render:null,compute:null};
  }
  getDomElement() {
    return this.domElement ??= this.parameters.canvas ?? this.parameters.context?.canvas ??
      document.createElement("canvas");
  }
  async init(renderer) {
    if (this.disposed) throw Error("Backend is disposed");
    if (this.renderer && this.renderer!==renderer) throw Error("Backend already has a renderer");
    this.renderer=renderer;
    this.domElement ??= renderer.domElement;
  }
  _install(driver) {
    if (this.disposed) {
      driver.dispose();
      throw Error("Backend was disposed during initialization");
    }
    const {dispose,getArrayBufferAsync,compute,...calls}=driver;
    this._dispatchNodes=compute;
    this._readStorage=getArrayBufferAsync;
    this._release=()=>dispose.call(driver);
    Object.assign(this,calls);
  }
  set(key,value) { this.data.set(key,value); }
  get(key) {
    let value=this.data.get(key);
    if (value===undefined) this.set(key,value={});
    return value;
  }
  has(key) { return this.data.has(key); }
  delete(key) { this.data.delete(key); }
  createNodeBuilder(object,renderer=this.renderer) {
    const Builder=this.isWebGPUBackend ? WGSLNodeBuilder : GLSLNodeBuilder;
    return new Builder(object,renderer);
  }
  getBufferAttribute(attr) { return attr.isInterleavedBufferAttribute ? attr.data : attr; }
  getContext() { return this.parameters.context; }
  getRenderCacheKey(renderObject) { return this.isWebGLBackend ? "" : renderKey(this,renderObject); }
  needsRenderUpdate(renderObject) { return !this.isWebGLBackend && updateState(this,renderObject); }
  updateSize() {
    const target=this.renderer.getCanvasTarget();
    this.get(target).releaseAttachments?.();
    if (!this.isWebGLBackend) this.delete(target);
    this.renderer._applyViewport();
  }
  getDrawingBufferSize() { return this.renderer.getDrawingBufferSize(); }
  getClearColor() {
    const color=this.renderer.getClearColor(new Color4());
    color.a=this.renderer.getClearAlpha();
    if (this.isWebGLBackend || this.renderer.alpha) color.multiplyScalar(color.a);
    return color;
  }
  async hasFeatureAsync(name) {
    if (!this.renderer?.hasInitialized()) await this.renderer?.init();
    return this.hasFeature(name);
  }
  hasFeature(name) { return !!this.device?.features.has(name); }
  hasCompatibility(name) { return name==="depthTextureCompare" && !!this.activate; }
  initRenderTarget(target) { return this.renderer.initRenderTarget(target); }
  resetState() { return this.renderer.resetState(); }
  updateViewport() { this.renderer._applyViewport(); }
  updateScissor() { this.renderer._applyViewport(); }
  setScissorTest(value) { this.renderer.setScissorTest(value); }
  destroyCanvasTarget(target) { this.removeCanvas?.(target.domElement);this.delete(target); }
  get hasTimestamp() {
    return !!(this.disjoint || this.isMetalBackend || this.device?.features.has("timestamp-query"));
  }
  updateTimeStampUID(context) {
    const compute=Array.isArray(context) || context.isComputeNode;
    const id=Array.isArray(context) ? context.map(node=>node.id).join(",") : context.id;
    const info=this.renderer.info;
    const prefix=compute ? "c:"+info.compute.frameCalls : "r:"+info.render.frameCalls;
    this.get(context).timestampUID=prefix+":"+id+":f"+info.frame;
  }
  getTimestampUID(context) { return this.get(context).timestampUID; }
  getTimestampFrames(type) { return this.timestampQueryPool[type]?.getTimestampFrames() ?? []; }
  _getQueryPool(uid) {
    const {render,compute}=this.timestampQueryPool;
    return compute?.hasTimestampQuery(uid) ? compute : render;
  }
  getTimestamp(uid) { return this._getQueryPool(uid)?.getTimestamp(uid) ?? 0; }
  hasTimestampQuery(uid) { return this._getQueryPool(uid)?.hasTimestampQuery(uid) ?? false; }
  initTimestampQuery(type,uid,descriptor) {
    if (descriptor) descriptor.timestampWrites=undefined;
    if (!this.trackTimestamp || !this.hasTimestamp) return;
    const pool=this.timestampQueryPool[type] ??= new TimestampQueryPool(this,type);
    if (this.device) {
      if (!descriptor) throw TypeError("Expected a WebGPU pass descriptor");
      pool.write(uid,this.renderer.info.frame,descriptor);
    } else {
      const timers=this._activeTimers ??= [];
      timers.push({type,uid,pool:pool.begin(uid,this.renderer.info.frame)});
    }
  }
  prepareTimestampBuffer(type,uid) {
    const active=this._activeTimers?.at(-1);
    if (!active) return;
    if (type!==active.type || uid!==active.uid) throw Error("Timestamps must end in reverse order");
    this._activeTimers.pop().pool?.end();
  }
  _time(type,context,uid) {
    if (!this.trackTimestamp || !this.hasTimestamp) return null;
    this.get(context).timestampUID=uid;
    const pool=this.timestampQueryPool[type] ??= new TimestampQueryPool(this,type);
    return pool.begin(uid,this.renderer.info.frame);
  }
  async resolveTimestampsAsync(type="render") {
    const pool=this.timestampQueryPool[type];
    if (!this.trackTimestamp || !pool) return;
    const duration=await pool.resolveQueriesAsync();
    this.renderer.info[type].timestamp=duration;
    return duration;
  }
  getOcclusionData(context) {
    const views=this.get(context).occlusionData ??= new WeakMap();
    if (!views.has(context.camera)) views.set(context.camera,{});
    return views.get(context.camera);
  }
  isOccluded(context,object) {
    this.renderer?._visibility?.poll();
    return !!this.getOcclusionData(context).occluded?.has(object);
  }
  async resolveOccludedAsync(context) { await this.renderer?._visibility?.resolve(context); }
  copyTextureToTexture(...args) { return this.renderer.copyTextureToTexture(...args); }
  copyFramebufferToTexture(...args) { return this.renderer.copyFramebufferToTexture(...args); }
  async dispose() {
    if (this.disposed) return;
    this.disposed=true;
    if (this._feedbackKernels) for (const k of this._feedbackKernels.values()) k.release();
    this._disposePrograms();
    this._disposeBuffers();
    this._layouts.clear();
    this._samplers.clear();
    this._defaults.clear();
    this._release?.();
    this.data=new WeakMap();
    for (const pool of Object.values(this.timestampQueryPool)) await pool?.dispose();
  }
}

export class WebGLBackend extends Backend {
  isWebGLBackend=true;
  gl=null;
  get coordinateSystem() { return WebGLCoordinateSystem; }
  async init(renderer) {
    await super.init(renderer);
    if (this.activate) return;
    this._install((nativeGPU ? connectGPU : connect)(this.getDomElement(),this.parameters));
    this.gl=this.parameters.context ?? this.domElement.getContext?.("webgl2") ?? null;
    if (this.gl) {
      this._dispatchNodes=(r,list,size)=>glCompute(this,r,list,size);
      this.compileCompute=(r,list)=>glCompute(this,r,list,null,true);
    }
    this.extensions=renderer.extensions;
    this.disjoint=this.gl?.getExtension?.("EXT_disjoint_timer_query_webgl2") ?? null;
    this.trackTimestamp &&= this.hasTimestamp;
    this.capabilities=new WebGLCapabilities(this);
  }
  getContext() { return this.gl; }
  hasFeature(name) { return !!this.extensions?.has(glFeatures[name] ?? name); }
  async makeXRCompatible() { await this.gl?.makeXRCompatible?.(); }
}

export class WebGPUBackend extends Backend {
  constructor(options={}) {
    super(options);
    this.parameters.alpha ??= true;
    this.parameters.requiredLimits ??= {};
    this.device=null;
    this.compatibilityMode=null;
    this.isWebGPUBackend=!nativeGPU;
    this.capabilities={
      getMaxAnisotropy:()=>16,
      getUniformBufferLimit:()=>this.device?.limits.maxUniformBufferBindingSize,
    };
  }
  get coordinateSystem() { return WebGPUCoordinateSystem; }
  get context() {
    if (nativeGPU) return null;
    const target=this.renderer?.getCanvasTarget();
    const canvas=target?.domElement ?? this.getDomElement();
    if (canvas===this.domElement && this.parameters.context) return this.parameters.context;
    return canvas.getContext("webgpu");
  }
  getContext() { return this.context; }
  async init(renderer) {
    await super.init(renderer);
    if (this.activate) return;
    this._install(await connectGPU(renderer.domElement,this.parameters));
    this.trackTimestamp &&= this.hasTimestamp;
    this.compatibilityMode=this.device ? !this.device.features.has("core-features-and-limits") : false;
  }
  hasFeature(name) { return name==="timestamp-query" ? this.hasTimestamp : super.hasFeature(gpuFeatures[name] ?? name); }
  hasCompatibility(name) {
    return super.hasCompatibility(name) && !/Android/.test(globalThis.navigator?.userAgent ?? "");
  }
}

export class Renderer extends webgpu(makeRenderer((canvas,options)=>options.backend)) {
  constructor(backend,parameters={}) {
    const options={alpha:true,...backend.parameters,...parameters};
    options.antialias=options.samples>0 || !!options.antialias;
    Object.assign(backend.parameters,options);
    backend.trackTimestamp=options.trackTimestamp===true;
    super({...options,backend,canvas:backend.getDomElement()});
    this._getFallback=options.getFallback;
  }
}
export class WebGPURenderer extends Renderer {
  constructor(parameters={}) {
    const {forceWebGL, ...options}=parameters;
    const backend=forceWebGL ? new WebGLBackend(options) : new WebGPUBackend(options);
    if (!forceWebGL && !nativeGPU && !options.device && !options.context && !options.getFallback) {
      options.getFallback=()=>new WebGLBackend({...options,alpha:options.alpha ?? true,canvas:backend.getDomElement()});
    }
    super(backend,options);
    this.isWebGPURenderer=true;
  }
}

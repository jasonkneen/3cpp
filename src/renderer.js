import { StandardDrawingPipeline, standardDrawing, projectList } from "./drawing-pipeline.js";
import { StandardNodeLibrary } from "./node-library.js";
import { Lighting } from "./tsl-light-graph.js";
import { context } from "./tsl-flow.js";
import { highpModelViewMatrix, highpModelNormalViewMatrix } from "./tsl-core.js";
import { InspectorBase } from "./tsl-inspect.js";
import { NodeFrame } from "./node-frame.js";
import { engine, indices, values } from "./engine.js";
import { clippingContext } from "./clipping.js";
import { OcclusionQueries } from "./occlusion.js";
import { textureCopy } from "./texture-copy.js";
import { rasterFlags } from "./raster.js";
import { writeLight } from "./lights.js";
import { backgroundMesh, drawNodePass } from "./render-pipeline.js";
import { morphInputs } from "./morph.js";
import {
  ShaderMaterial,
  MeshDepthMaterial,
  ShaderLib,
  CubeCamera,
  WebGLRenderTarget,
  DepthTexture,
} from "./resources.js";
import { CanvasTarget } from "./canvas-target.js";
import {
  ColorManagement, NoToneMapping, PCFShadowMap, VSMShadowMap,
  EquirectangularReflectionMapping,
  HalfFloatType,
  FloatType,
  UnsignedIntType,
  UnsignedInt248Type,
  DepthStencilFormat,
  DepthFormat,
  RGBFormat,
  UnsignedInt101111Type,
  RedFormat,
} from "./constants.js";
import {
  AllCopies,
  OneCopy,
  Plain,
  drawFloats,
  materialPrograms, selectedLights, environmentLit,
} from "./materials.js";
import { EnvironmentProbes } from "./environment-probes.js";
import { radiance, radianceFromCube } from "./environment.js";
import { Scene } from "./core.js";
import { BufferAttribute } from "./geometry.js";
import { XRManager } from "./xr.js";

// What casts shadows in a view of the scene. All of the view's shadow maps
// read one list, until a callback runs that may have changed the scene.
function shadowScene(scene,camera,variance) {
  let list=null;
  return {
    shadowView:camera,
    traverseVisible(fn) {
      if (!list) {
        list=[];
        scene.traverseVisible(object => {
          if (object.isClippingGroup || (object.isMesh && (object.castShadow || variance && object.receiveShadow))) list.push(object);
        });
      }
      list.forEach(fn);
    },
    changed() { list=null; },
  };
}

// Objects on their way to the engine, 24 numbers each: a world matrix, a
// bounding sphere and how a sprite faces the camera. See Item in cpp/scene.hpp.
let records = new Float64Array(24 * 64),
  placements = new Float64Array(2 * 64),
  keys = new Float64Array(5 * 64);
const fit = (a, length) => {
  if (a.length >= length) return a;
  const next = new Float64Array(length * 2);
  next.set(a);
  return next;
};
function record(o, i, culled) {
  records = fit(records, 24 * (i + 1));
  const at = 24 * i;
  records.fill(0, at + 16, at + 24);
  records.set(o.matrixWorld.elements, at);
  const bounds = o.isInstancedMesh ? o : o.geometry;
  if (culled || bounds?.boundingSphere && !o.isSprite) {
    if (!bounds.boundingSphere) bounds.computeBoundingSphere();
    const { center, radius } = bounds.boundingSphere;
    records[at + 16] = center.x;
    records[at + 17] = center.y;
    records[at + 18] = center.z;
    records[at + 19] = culled ? radius : -1;
  } else records[at + 19] = -1;
  // Built-in sprite materials project their quad in the vertex shader.
  if (o.isSprite && !o.material?.isSpriteMaterial && !o.material?.isPointsNodeMaterial) {
    records[at + 20] = 1;
    records[at + 21] = o.material.rotation;
    records[at + 22] = o.center.x;
    records[at + 23] = o.center.y;
  }
}
// How many renders are under way: an object's hook can start another.
let depth = 0;

// Transmissive surfaces draw with the transparent ones, after what they show.
const translucent = (m) =>
  !!m.transparent || m.transmission > 0 || !!m.transmissionNode;

// A node material may read an attribute its geometry lacks; it reads zeros.
const zeros = new WeakMap();
function absent(geometry, name, size) {
  const count = geometry.attributes.position?.count;
  if (!count) return undefined;
  let made = zeros.get(geometry);
  if (!made) zeros.set(geometry, (made = {}));
  if (made[name + size]) return made[name + size];
  const data = new Float32Array(count * size);
  // Three reads a missing vec4 as (0, 0, 0, 1).
  if (size === 4) for (let i = 3; i < data.length; i += 4) data[i] = 1;
  return (made[name + size] = new BufferAttribute(data, size));
}
import {
  Color,
  Mesh,
  Object3D,
  Material,
  BoxGeometry,
  Matrix4,
  Matrix3,
  Frustum,
  Vector3,
  Vector2,
  DoubleSide,
  BackSide,
  SRGBColorSpace,
  RGBAFormat,
  UnsignedByteType,
} from "./core.js";

// Only static attributes are packed. Joints and morph targets are evaluated
// in the vertex shader on each backend.
function planes(g, wire, loop) {
  const { position, normal, color, uv, lineDistance } = g.attributes;
  if (!position) throw Error("Missing position attribute");
  const n = position.count, index = indices(g);
  const take = (a, size, fill) => a ? values(a, size, Float32Array, n, fill) : null;
  return [
    n, take(position, 3), take(normal, 3, [0, 0, 1]), take(color, 3, [1, 1, 1]),
    take(uv, 2), take(lineDistance, 1), index, index?.length ?? n,
    !!wire, !!loop, null, null, null, 0,
  ];
}
// Cloned textures share a Source, but sampling state can be different.
// Only share GPU storage between compatible views on this renderer.
function textureView(t) {
  return [t.format,t.type,t.internalFormat,t.colorSpace,t.wrapS,t.wrapT,t.wrapR,
    t.minFilter,t.magFilter,t.anisotropy,t.flipY,t.generateMipmaps,t.premultiplyAlpha,
    !!t.isDataTexture,!!t.isDataArrayTexture,!!t.isData3DTexture,t.mipmaps?.length].join("/");
}

function matchesTextureSize(item,image) {
  return !image || ((!image.width || image.width===item.width) &&
    (!image.height || image.height===item.height) &&
    (!image.depth || image.depth===item.depth));
}

function pixels(t) {
  const { width: w, height: h, data } = t.image;
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 1 ||
    h < 1 ||
    w > 16384 ||
    h > 16384
  )
    throw Error("Invalid texture dimensions");
  let src = data;
  if (!src) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(t.image, 0, 0);
    src = ctx.getImageData(0, 0, w, h).data;
  }
  if (
    t.format !== RGBAFormat ||
    t.type !== UnsignedByteType ||
    src.byteLength !== 4 * w * h ||
    src.BYTES_PER_ELEMENT !== 1
  )
    throw Error("3cpp needs RGBA8 texture data");
  const out = new Uint8Array(src.byteLength);
  for (let y = 0; y < h; y++)
    out.set(
      src.subarray(y * w * 4, (y + 1) * w * 4),
      (t.flipY ? h - 1 - y : y) * 4 * w,
    );
  return out;
}
// One CubeTexture face: plain top-down RGBA8, same canvas extraction pixels()
// falls back to, but CubeTexture.flipY is always false so no row flip here.
function pixelsOf(image) {
  if (image.isDataTexture) image = image.image;
  const { width: w, height: h } = image;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w !== h || w < 1)
    throw Error("CubeTexture faces must be square images of equal size");
  if (ArrayBuffer.isView(image.data)) return image;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

// The shared draw ABI uses -w..w. Convert once per view, leaving the
// application's camera projection and inverse in its chosen convention.
function renderProjection(camera) {
  if (camera.coordinateSystem !== 2001 && !camera.reversedDepth) return camera.projectionMatrix;
  const projection = camera.projectionMatrix.clone();
  const e = projection.elements;
  const sign = camera.reversedDepth ? -1 : 1;
  for (let i=0; i<16; i+=4) e[i+2] = sign*(2*e[i+2]-e[i+3]);
  return projection;
}

export function makeRenderer(connect) {
  return class WebGLRenderer {
    get coordinateSystem() { return this.backend.coordinateSystem ?? 2000; }
    constructor(opts = {}) {
      this._canvasTarget=this._defaultCanvasTarget=new CanvasTarget(opts.canvas ?? document.createElement("canvas"));
      this._defaultCanvasTarget.isDefaultCanvasTarget=true;
      this._canvasTargets=new Set();
      this._onCanvasDispose=({target})=>{
        if (target===this._canvasTarget) this.setCanvasTarget(this._defaultCanvasTarget);
        this._canvasTargets.delete(target);
        target.removeEventListener("dispose",this._onCanvasDispose);
        if (target.domElement!==this.domElement) this.backend.removeCanvas?.(target.domElement);
      };
      this.backend = connect(this.domElement, opts);
      this.isWebGLRenderer = true;
      this.opaque = this.transparent = this.sortObjects = true;
      this._renderObjectFunction = null;
      this._opaqueSort = this._transparentSort = null;
      this.outputColorSpace = SRGBColorSpace;
      this.toneMapping = NoToneMapping;
      this.toneMappingExposure = 1;
      this.nodeFrame = new NodeFrame();
      this.contextNode = context();
      this.lighting = new Lighting();
      this.library = new StandardNodeLibrary();
      this.drawingPipeline = new StandardDrawingPipeline();
      this.nodeFrame.renderer = this;
      this.inspector = new InspectorBase();
      this._renderId = this._nodeDepth = 0;
      this.clippingPlanes = [];
      this.localClippingEnabled = false;
      this._shadowMaterials = new WeakMap();
      this._defaultSamples = opts.antialias ? 4 : 0;
      const properties = new WeakMap();
      this.properties = {
        get(key) {
          if (!properties.has(key)) properties.set(key, {});
          return properties.get(key);
        },
        remove: (key) => properties.delete(key),
      };
      this.debug={diagnostics:{keywords:false}};
      this.info = {
        programs: [],
        autoReset: true,
        reset() {
          this.render.calls = this.render.triangles = 0;
        },
        render: { frame: 0, calls: 0, triangles: 0 },
        memory: { geometries: 0, textures: 0 },
      };
      this._clearColor = new Color(0);
      this._clearDepth = 1;
      this._clearStencil = 0;
      this.alpha = !!opts.alpha;
      this._clearAlpha = opts.alpha ? 0 : 1;
      this.resources = new Map();
      this._residentSources = new WeakMap();
      this._streamStamps = new WeakMap();
      this.serial = 1;
      this.state = {
        useProgram: (program) => this.getContext().useProgram(program),
        // In pixels, until the viewport is next set.
        viewport: (view) => this._applyViewport(view),
        buffers: {
          depth: {
            // For code that makes its own GL calls. Draws and clears here set
            // what they need, so the engine must not trust what it last set.
            setMask: (write) => {
              this.getContext()?.depthMask?.(write);
              this.backend.forget?.();
            },
          },
        },
      };
      this.xr = new XRManager(this);
      // As in Three, every shadow of a view is drawn through render(), so an
      // application can put its own function around it.
      this.shadowMap = { enabled: false, autoUpdate: true, needsUpdate: false, type:PCFShadowMap,
        render: (lights,scene,camera) => this._shadowMaps(lights,scene,camera) };
      this.uniform = new Float32Array(128 + 4096);
      this.program = materialPrograms(this.backend);
      this._white = false;
      this.autoClear =
        this.autoClearColor =
        this.autoClearDepth =
        this.autoClearStencil =
          true;
      this.target = null;
      this.targets = new Map();
      this.extensions = {
        get: (name) => this.getContext()?.getExtension?.(name) ?? null,
        has: (name) => !!this.getContext()?.getExtension?.(name),
      };
      this.capabilities = {
        logarithmicDepthBuffer: !!opts.logarithmicDepthBuffer,
        isWebGL2: !this.backend.isWebGPUBackend,
        // A context extension alone does not make the renderer compatible
        // with addons that intercept WebGLRenderer's private draw calls.
        batchedMultiDraw: false,
        getMaxAnisotropy: () => {
          if (this.backend.maxAnisotropy) return this.backend.maxAnisotropy;
          const ext = this.extensions.get("EXT_texture_filter_anisotropic");
          return ext
            ? this.getContext().getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)
            : 1;
        },
      };
    }
    // The filtered atlas for one environment texture - an equirectangular
    // texture and a cube texture both resolve to one atlas, the way three
    // keeps a single reflection path rather than a separate cube one. A
    // cube source is expected to be a render target's own texture (a
    // CubeCamera capture, same as fromCubemap/fromScene take); the
    // equirect branch keeps its existing exclusion of one, unchanged.
    // Used for both scene.environment and a material's own envMap, so a
    // material override gets the same atlas treatment scene-wide lighting
    // does, not the probeMap path this replaces.
    _envLighting(env) {
      if (!this.backend.radiance) return null;
      if (env?.isPMREMTexture && env.isCubeTexture)
        return {texture:env,info:[0,0,Math.max(0,env.mipmaps.length-1),1]};
      if (env?.isRadianceAtlas) return { texture: env, info: env.radianceInfo };
      if (env?.mapping === EquirectangularReflectionMapping)
        return env.isRenderTargetTexture ? null : radiance(this, env);
      if (env?.isCubeTexture) return radianceFromCube(this, env);
      return null;
    }
    _environmentCube(source,filter) {
      return (this._probes ??= new EnvironmentProbes(this)).get(source,filter);
    }
    _lighting(scene) {
      return this.lighting.enabled ? this._envLighting(scene.environment) : null;
    }
    get drawingPipeline() { return this._drawingPipeline; }
    set drawingPipeline(pipeline) {
      pipeline.renderer=this;
      this._drawingPipeline=pipeline;
    }
    // Use the draw path's material conversion and specialization without
    // installing a program, allocating GPU buffers or changing the next draw.
    _nodeProgram({object,material,scene,camera,clippingContext:clip}) {
      const m=this.library._forDraw(material);
      const frame=this.nodeFrame;
      const saved={object:frame.object,material:frame.material,scene:frame.scene,camera:frame.camera};
      Object.assign(frame,{object,material:m,scene,camera});
      if (scene) this.lighting.beginRender(scene);
      try {
        if (!clip && camera) {
          const context=clippingContext(this,camera,false,renderProjection(camera));
          context.register(object);
          clip=context.planes(object,m);
        }
        return materialPrograms(this.backend,true)(m,this,new Float32Array(drawFloats),
          this._copies(object,this.backend.copies),morphInputs(object),scene?.fog,clip,object);
      } finally {
        if (scene) this.lighting.finishRender(scene);
        Object.assign(frame,saved);
      }
    }
    _captureCubeBackground(target,texture) {
      const scene=new Scene();
      scene.background=texture;
      new CubeCamera(.1,10,target).update(this,scene);
    }
    compile(scene, camera) {
      if (!camera?.isCamera) throw TypeError("Expected a camera");
      this._radiance = this._lighting(scene);
      this.backend.activate?.();
      const materials = new Set(),
        batched = new Set(),
        scratch = new Float32Array(drawFloats);
      const clipping = clippingContext(this,camera,false,renderProjection(camera));
      const compileObject=(o,material=o.material)=>{
        clipping.register(o);
        for (const m of Array.isArray(material) ? material : [material]) {
          const done = o.isInstancedMesh ? batched : materials;
          if (m && !done.has(m)) {
            this.program(
              this.library._forDraw(m),
              this,
              scratch,
              this._copies(o, this.backend.copies),
              morphInputs(o),
              scene.fog,
              clipping.planes(o,m), o,
            );
            done.add(m);
          }
        }
      };
      if (standardDrawing(this.drawingPipeline)) scene.traverse(compileObject);
      else {
        if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
        camera.updateWorldMatrix(true,false);
        this.lighting.beginRender(scene);
        try {
          const list=projectList(this,scene,camera,clipping);
          for (const items of [list.opaque,list.transparent])
            for (const {object,material} of items) compileObject(object,material);
        } finally { this.lighting.finishRender(scene); }
      }
      for (const m of batched) materials.add(m);
      return materials;
    }
    async compileAsync(scene, camera) {
      await this.init?.();
      await this.drawingPipeline.prepareAsync(scene,camera);
      return this.compile(scene, camera);
    }
    initTexture(t) {
      if (t.isRenderTargetTexture)
        throw Error("Initialize render target via setRenderTarget");
      this.backend.activate?.();
      const id = this._map(t);
      Object.assign(this.properties.get(t), {
        __webglTexture: this.backend.textureHandle?.(id),
        __version: t.version,
      });
    }
    copyFramebufferToTexture(texture,rectangle=null) {
      if (!texture?.isTexture || texture.isRenderTargetTexture)
        throw TypeError("Expected a standalone texture");
      if (rectangle && !rectangle.isVector2 && !rectangle.isVector4)
        throw TypeError("Expected a Vector2 or Vector4 framebuffer rectangle");
      const {width,height} = texture.image;
      const x=Math.floor(rectangle?.x ?? 0), y=Math.floor(rectangle?.y ?? 0);
      const w=rectangle?.isVector4 ? Math.floor(rectangle.z) : width;
      const h=rectangle?.isVector4 ? Math.floor(rectangle.w) : height;
      const source = this._surfaceSize();
      const limit = this._maxCopySize ??= this.backend.device?.limits.maxTextureDimension2D ??
        this.backend.maxTextureSize ?? this.getContext().getParameter(this.getContext().MAX_TEXTURE_SIZE);
      if (![x,y,w,h,width,height].every(Number.isSafeInteger) || x<0 || y<0 ||
          w<1 || h<1 || w>width || h>height || x+w>source.width || y+h>source.height ||
          width>limit || height>limit)
        throw RangeError("Framebuffer copy exceeds source or destination");
      const {id} = this._resource(texture,"capture",texture.version,()=>{});
      // WebGPU rectangles count from the top. Preserve the native
      // WebGL origin for callers of WebGLRenderer.
      const row = this.isRenderer ? source.height-y-h : y;
      this.backend.copyFramebuffer(id,x,row,w,h,texture,this.isRenderer ? height-h : 0);
      this.backend._recordTexture?.(texture,id);
      this.inspector.copyFramebufferToTexture(texture);
    }
    copyTextureToTexture(src,dst,box=null,position=null,srcLevel=0,dstLevel=0) {
      const region=textureCopy(src,dst,box,position,srcLevel,dstLevel,this.isRenderer);
      const from=this._map(src,true), to=this._map(dst,true);
      if (!from || !to) throw Error("Texture copy requires initialized images");
      if (from===to && srcLevel===dstLevel)
        throw Error("Cannot copy within the same texture level");
      this.backend.copyImage(from,to,region);
      if (!dstLevel && dst.generateMipmaps && dst.mipmapsAutoUpdate && !dst.mipmaps?.length)
        this.backend.cubeMipmaps(to);
      this.inspector.copyTextureToTexture(src,dst);
    }
    // Join compatible views as soon as they are used, even when the pixels
    // are still available. A later onUpdate can drop them during a single
    // upload, leaving any independently allocated copies permanently stale.
    _shareTexture(t, image, key) {
      const resident = this._residentSources.get(t.source);
      if (!resident?.size || image!==t.image || t.mipmaps?.length) return;
      const view = textureView(t);
      for (const item of resident) {
        if ((key && key!==item.key) || item.view!==view) continue;
        if (!matchesTextureSize(item,image)) continue;
        const slots = this._resourceEntry(t).slots;
        const previous = slots.get(item.key);
        if (previous) {
          if (!previous.placeholder) return;
          this.backend.release(previous.id,true);
          Object.assign(this.properties.get(t), {
            __webglTexture:this.backend.textureHandle?.(item.id),__version:t.version,
          });
        }
        item.users.add(t);
        slots.set(item.key,item);
        this.backend._recordTexture?.(t,item.id,{
          width:item.width,height:item.height,depth:item.depth,
        });
        return item;
      }
    }
    _residentTexture(t, image = t.image) {
      // A source version bump (including Texture.clone) is not pixel data.
      if (image?.data?.length || !t.source) return;
      const slots = this.resources.get(t)?.slots;
      const item = slots?.get("data") ?? slots?.get("map");
      if (!item || item.placeholder) return this._shareTexture(t,image,item?.key)?.id;
      if (item.source===t.source && matchesTextureSize(item,image)) return item.id;
    }
    _map(t,copying=false) {
      const capture = this.resources.get(t)?.slots.get("capture");
      if (capture) return capture.id;
      if (t?.pboAttribute && this.backend._buffers?.get(t.pboAttribute)?.feedbackVersion)
        return this.backend._feedbackTexture(t);
      if (t?.isStorageTexture) {
        if (!this.backend.storageTexture) throw Error("Storage textures require WebGPU");
        const {id}=this._resource(t,"storage",t.version,id=>this.backend.storageTexture(id,t));
        if (!copying) this.backend.sampleStorage(id,t);
        return id;
      }
      if (t?.isExternalTexture && t.sourceTexture) return t.sourceTexture;
      if (t?.isRenderTargetTexture) {
        // A material clone may own a separate texture view. The target owns
        // the attachment and its lifetime, including after a resize.
        const owner = t.renderTarget;
        const attachment = owner?.textures.find(tex => tex.source === t.source) ??
          (owner?.depthTexture?.source === t.source ? owner.depthTexture : t);
        if (!copying && (this.target?.textures.includes(attachment) || this.target?.depthTexture === attachment))
          throw Error("Cannot sample current render target");
        // History buffers are often bound on frame zero before their first
        // render. Allocate them without leaving the caller's framebuffer.
        if (owner && !this.targets.has(owner)) this.initRenderTarget(owner);
        const slot = this.resources.get(attachment)?.slots.get("target");
        if (!slot) throw Error("Render target has not been initialized (" +
          (t.name || t.id) + ", " + t.image?.width + "x" + t.image?.height + ")");
        return slot.id;
      }
      if (t?.isFramebufferTexture || t?.isDepthTexture) {
        const format = t.isDepthTexture ?
          t.format===DepthStencilFormat ? "depth24plus-stencil8" :
          t.type===FloatType ? "depth32float" : "depth24plus" :
          t.type===HalfFloatType ? "rgba16float" : t.type===FloatType ? "rgba32float" : "rgba8unorm";
        return this._resource(t,"capture",t.version,id =>
          this.backend.attachment(id,t.image.width,t.image.height,format,t,false)).id;
      }
      if (t && !t.image?.data?.length && (!t.image || t.isDataTexture || t.isData3DTexture ||
          t.isDataArrayTexture || "data" in Object(t.image))) {
        const id = this._residentTexture(t);
        if (id) return id;
      }
      if (this.backend.imageTexture && (t?.isHTMLTexture || t?.isCanvasTexture || t?.isVideoTexture ||
          (t?.image?.localName === "img" && !t.mipmaps?.length))) {
        const image = t.isHTMLTexture ? t.canvas : t.image;
        if (!image || image.complete === false || image.readyState < 2 ||
            !(image.videoWidth || image.displayWidth || image.naturalWidth || image.width) ||
            !(image.videoHeight || image.displayHeight || image.naturalHeight || image.height)) return 0;
        if (t.isVideoTexture && !image.requestVideoFrameCallback && t._frame !== this.info.render.frame) {
          t._frame = this.info.render.frame;
          t.update?.();
        }
        return this._resource(t,"image",t.source?.version ?? t.version,id =>
          this.backend.imageTexture(id,t,image,t.colorSpace === SRGBColorSpace)).id;
      }
      if (t?.isCompressedTexture) {
        const faces = Array.isArray(t.image) && t.image.length === 6;
        if (!faces && !t.mipmaps?.length) return 0;
        return this._resource(t,"blocks",t.version,(id,previous)=>
          this.backend.compressedTexture(id,t,t.colorSpace === SRGBColorSpace,previous?.count)).id;
      }
      if (t?.isCubeTexture) {
        const faces = Array.isArray(t.image) ? t.image : [];
        // CubeTextureLoader returns its texture before any face has loaded,
        // and fills the six in whatever order they arrive; skip it (sample
        // nothing) until all six are there, the same as any other texture a
        // material references before its image is ready.
        if (faces.length !== 6 || faces.some((f) => !f)) return 0;
        return this._resource(t, "cube", t.version, (id) =>
          this.backend.cubeTexture(
            id,
            faces.map(pixelsOf),
            t.colorSpace === SRGBColorSpace,
            t,
          ),
        ).id;
      }
      if (
        this.backend.dataTexture &&
        t?.image && (t.image.data || t.isDataTexture || t.isData3DTexture || t.isDataArrayTexture) &&
        (t.isDataTexture || t.isData3DTexture || t.isDataArrayTexture ||
          t.image.data.BYTES_PER_ELEMENT !== 1 ||
          t.image.data.length !== 4 * t.image.width * t.image.height ||
          // A plain byte RGBA DataTexture still needs dataTexture's own
          // path when it carries its own mip levels: the ordinary texture()
          // call has no way to take dataTextureLevel's extra ones.
          t.mipmaps?.length > 1)
      )
        return this._resource(t, "data", t.source?.version ?? t.version, (id, previous) =>
          this.backend.dataTexture(id, t, previous?.count, t.colorSpace===SRGBColorSpace),
        ).id;
      return t?.image
        ? this._resource(t, "map", t.source?.version ?? t.version, (id) =>
            this.backend.texture(
              id,
              t.image.width,
              t.image.height,
              pixels(t),
              t.colorSpace === SRGBColorSpace,
              t,
            ),
          ).id
        : 0;
    }
    get domElement() { return this._canvasTarget.domElement; }
    get width() { return this._canvasTarget._width; }
    get height() { return this._canvasTarget._height; }
    get ratio() { return this._canvasTarget._pixelRatio; }
    get viewport() { return this._canvasTarget._viewport; }
    get scissor() { return this._canvasTarget._scissor; }
    get scissorTest() { return this._canvasTarget._scissorTest; }
    getCanvasTarget() { return this._canvasTarget; }
    setCanvasTarget(target) {
      if (!target?.domElement) throw TypeError("Expected a CanvasTarget");
      if (this._canvasTarget===target) return;
      if (target.domElement!==this.domElement) {
        if (!this.backend.selectCanvas) throw Error("This device is bound to its original canvas");
        this.backend.selectCanvas(target.domElement);
      }
      this._canvasTarget=target;
      if (target!==this._defaultCanvasTarget && !this._canvasTargets.has(target)) {
        this._canvasTargets.add(target);
        target.addEventListener("dispose",this._onCanvasDispose);
      }
      this._applyViewport();
    }
    setDrawingBufferSize(w,h,r) { this._canvasTarget.setDrawingBufferSize(w,h,r); }
    setViewport(x,y,w,h,minDepth,maxDepth) {
      this._canvasTarget.setViewport(x,y,w,h,minDepth,maxDepth);
      this._applyViewport();
    }
    getViewport(out) { return this._canvasTarget.getViewport(out); }
    setScissor(x,y,w,h) {
      this._canvasTarget.setScissor(x,y,w,h);
      this._applyViewport();
    }
    getScissor(out) { return this._canvasTarget.getScissor(out); }
    setScissorTest(enabled) {
      this._canvasTarget.setScissorTest(enabled);
      this._applyViewport();
    }
    getScissorTest() { return this.scissorTest; }
    _surfaceSize() {
      const t = this.target, n = this.getActiveMipmapLevel();
      if (!t || !n) return t ?? this.domElement;
      return {width:Math.max(1,t.width >> n),height:Math.max(1,t.height >> n)};
    }
    // Three's WebGPU renderer scales a target's rectangles to the active mip.
    // Its WebGL renderer takes them as given, so an application sets the
    // viewport to each level's size. One left at the full size still fits.
    _mipRect(rect) {
      const out = rect.toArray(), n = this.getActiveMipmapLevel(), {width,height} = this.target;
      const given = !this.isRenderer && (out[0] || out[1] || out[2]!==width || out[3]!==height);
      if (n && !given) for (const axis of [2,3])
        out[axis] = out[axis] ? Math.max(1,out[axis] >> n) : 0;
      return out;
    }
    _applyViewport(view) {
      const { target } = this;
      const pixels = (v) => v.toArray().map((n) => Math.floor(n * this.ratio));
      const [seen, box] = target
        ? [this._mipRect(target.viewport), this._mipRect(target.scissor)]
        : [pixels(this.viewport), pixels(this.scissor)];
      const eye = this._eye?.target === target ? this._eye.viewport : null;
      const clip = target ? target.scissorTest : this.scissorTest;
      let scissor = box;
      if (eye) {
        const x = Math.max(box[0],eye[0]), y = Math.max(box[1],eye[1]);
        scissor = clip ? [x, y,
          Math.max(0,Math.min(box[0]+box[2],eye[0]+eye[2])-x),
          Math.max(0,Math.min(box[1]+box[3],eye[1]+eye[3])-y)] : eye;
      }
      this.backend.area?.(
        [...(view ? view.toArray().map(Math.floor) : eye ?? seen), ...scissor],
        !!eye || clip,
        (view ?? target?.viewport ?? this.viewport).minDepth ?? 0,
        (view ?? target?.viewport ?? this.viewport).maxDepth ?? 1,
      );
    }
    // Whether the bound target holds linear colour. The output target takes
    // display-encoded colour, as the canvas does.
    _linear() {
      return (this.target && this.target !== this._outputTarget ?
        this.target.texture.colorSpace : this.outputColorSpace) !== SRGBColorSpace;
    }
    get currentSamples() { return this.target?.samples ?? this._defaultSamples; }
    // A clear bypasses the shaders, so it is encoded here instead.
    // Multiplied by its alpha, as every see-through pixel in the canvas is.
    _clearValue(color, alpha) {
      const c = color.clone();
      return (this._linear() ? c : c.convertLinearToSRGB()).multiplyScalar(
        alpha,
      );
    }
    _maskMode() {
      const mask = this._composerMask;
      return mask && (this.target === mask.read || this.target === mask.write) ? mask.mode : 0;
    }
    clear(color = true, depth = true, stencil = true) {
      this.backend.clear(color, depth, this, stencil && !this._maskMode());
    }
    clearColor() { this.clear(true,false,false); }
    clearStencil() { this.clear(false,false,true); }
    clearDepth() {
      this.clear(false, true, false);
    }
    forceContextLoss() {
      this.extensions.get("WEBGL_lose_context")?.loseContext();
    }
    resetState() {
      this.backend.forget?.();
      this.setRenderTarget(null);
      this.backend.reset?.();
    }
    getRenderTarget() {
      return this.target;
    }
    get isOutputTarget() { return this.target==null || this.target===this._outputTarget; }
    setOutputRenderTarget(target) { this._outputTarget=target ?? null; }
    getOutputRenderTarget() { return this._outputTarget ?? null; }
    _activeDirect() {
      const state=this._directPipeline;
      return state && this.isOutputTarget && state.depth===this._nodeDepth && state.scene===this.nodeFrame.scene ?
        state.pipeline : null;
    }
    setMRT(mrt) {
      if (mrt && !mrt.isMRTNode) throw TypeError("Expected an MRTNode");
      this._mrt = mrt ?? null;
      return this;
    }
    getMRT() { return this._mrt ?? null; }
    _renderNodePass(pass) { drawNodePass(this, pass); }
    initRenderTarget(target) {
      if (this.targets.get(target)?.mask===(target._historyMask ?? 0)) return;
      const previous = this.target, face = this.cubeFace, level = this.mipmapLevel;
      this.setRenderTarget(target);
      this.setRenderTarget(previous, face, level);
    }
    getActiveCubeFace() {
      return this.cubeFace ?? 0;
    }
    getActiveMipmapLevel() { return this.mipmapLevel ?? 0; }
    generateCubeMipmaps(t) {
      this.backend.cubeMipmaps(this.targets.get(t).color);
    }
    updateRenderTargetMipmap(t) {
      const data = this.targets.get(t);
      if (!data || (t.width===1 && t.height===1 && (!t.isRenderTarget3D || t.depth===1))) return;
      for (let i=0;i<t.textures.length;i++) {
        const tex=t.textures[i];
        if (tex.generateMipmaps && !tex.mipmaps?.length)
          this.backend.cubeMipmaps(i ? data.extra[i-1] : data.color);
      }
    }
    // The bindTarget id and the colour attachment's own id, for code (the
    // post-processing chain) that moves between a render target's roles as
    // a draw destination and a texture to sample, outside a Material.
    targetIds(t) {
      const { frame, color } = this._targetData(t,!!t?.isWebGLCubeRenderTarget);
      return { frame, texture: color };
    }
    setRenderTarget(t, face = 0, level = 0) {
      const { backend } = this,
        cube = !!t?.isWebGLCubeRenderTarget;
      const largest = t ? Math.max(t.width,t.height,t.isRenderTarget3D ? t.depth : 1) : 1;
      if (!Number.isInteger(level) || level<0 || level>Math.floor(Math.log2(largest)))
        throw RangeError("Invalid render target mipmap level");
      if (cube && (!Number.isInteger(face) || face < 0 || face > 5))
        throw RangeError("Invalid cube face");
      if ((t?.isRenderTarget3D || t?.isWebGLArrayRenderTarget) && (!Number.isInteger(face) || face < 0 || face >= (t.isRenderTarget3D ? Math.max(1,t.depth >> level) : t.depth)))
        throw RangeError("Invalid render target slice");
      const data = t && this._targetData(t,cube);
      if (level && !data.levels[level]) {
        // Cache a framebuffer per size. A shared base depth texture cannot
        // be attached at a different resolution, so this level owns depth.
        const frame = this.serial++;
        try {
          backend.makeTarget?.(frame,data.color,null,t,data.extra,level);
          data.levels[level] = frame;
        } catch (error) {
          backend.dropTarget?.(frame);
          this.setRenderTarget(this.target,this.cubeFace,this.mipmapLevel);
          throw error;
        }
      }
      this.cubeFace = cube || t?.isRenderTarget3D || t?.isWebGLArrayRenderTarget ? face : 0;
      this.target = t;
      this.mipmapLevel = level;
      backend.bindTarget?.(data ? data.levels[level] : 0, this.cubeFace);
      this._applyViewport();
    }
    _targetData(t,cube) {
      const active=this.targets.get(t),mask=t._historyMask ?? 0;
      if (active?.mask===mask) return active;
      const variant=active?.variants.get(mask);
      if (!variant) return this._makeTarget(t,cube,active);
      this.targets.set(t,variant);
      return variant;
    }
    // Gives a target its textures and joins them.
    _makeTarget(t,cube,active) {
      const { backend } = this,
        { width: w, height: h, texture, depthTexture: dt } = t;
      const packed =
        !cube &&
        texture.format === RGBFormat &&
        texture.type === UnsignedInt101111Type;
      if (
        !t.isWebGLRenderTarget ||
        (dt &&
          (cube ||
            (dt.format === DepthStencilFormat
              ? dt.type !== UnsignedInt248Type
              : dt.format !== DepthFormat || t.stencilBuffer ||
                ![UnsignedIntType, FloatType].includes(dt.type)))) ||
        (!packed &&
          t.textures.some(tex => tex.format === RedFormat ? tex.type !== UnsignedByteType :
            tex.format !== RGBAFormat ||
            ![UnsignedByteType, HalfFloatType, FloatType].includes(tex.type)))
      )
        throw Error("Expected RGBA or 8-bit red target with optional depth renderbuffer");
      const frame = this.serial++, levels = [frame];
      const variants=active?.variants ?? new Map();
      const attachments=active?.attachments ?? new Set();
      const free=active?.free ?? (()=>{
        if (this.target===t) this.setRenderTarget(null);
        for (const config of variants.values())
          for (const id of config.levels) if (id) backend.dropTarget?.(id);
        for (const tex of attachments) this.resources.get(tex)?.free();
        t.removeEventListener("dispose",free);
        this.targets.delete(t);
      });
      for (const tex of t.textures) attachments.add(tex);
      if (dt) attachments.add(dt);
      const attach = (texture, format) =>
        this._resource(texture, "target", texture.version, (id) =>
          backend.attachment(id, w, h, format, texture, cube),
        ).id;
      try {
        const [color, ...extra] = t.textures.map(tex => attach(
          tex,
          packed
            ? "rg11b10ufloat"
            : tex.format === RedFormat ? "r8unorm"
            : tex.type === FloatType ? "rgba32float"
            : tex.type === HalfFloatType
              ? "rgba16float"
              : "rgba8unorm",
        ));
        let depth = null;
        if (dt) {
          dt.isRenderTargetTexture = true;
          dt.renderTarget = t;
          Object.assign(dt.image, { width: w, height: h });
          depth = attach(
            dt,
            dt.format === DepthStencilFormat ? "depth24plus-stencil8" :
            dt.type === FloatType ? "depth32float" : "depth24plus",
          );
        }
        backend.makeTarget?.(frame, color, depth, t, extra);
        const mask=t._historyMask ?? 0;
        const data={free,color,extra,depth,frame,levels,variants,attachments,mask};
        variants.set(mask,data);
        this.targets.set(t,data);
        if (!active) t.addEventListener("dispose",free);
        return data;
      } catch (e) {
        backend.dropTarget?.(frame);
        free();
        this.setRenderTarget(this.target, this.cubeFace, this.mipmapLevel);
        throw e;
      }
    }
    getContext() {
      return this.backend.getContext ? this.backend.getContext() : this.domElement.getContext("webgl2");
    }
    // Rows come bottom first. `out` is bytes, or half floats for a target that
    // holds them.
    _readTarget(t,x,y,w,h,face,index,level,topDown) {
      const {target,cubeFace,mipmapLevel,backend} = this;
      level ??= t === target ? this.getActiveMipmapLevel() : 0;
      face ??= t === target ? this.getActiveCubeFace() : 0;
      if (!Number.isInteger(index) || !t.textures[index])
        throw RangeError("Invalid render target texture index");
      this.setRenderTarget(t,face,level);
      let temporary;
      try {
        const {width,height}=this._surfaceSize();
        if (![x,y,w,h].every(Number.isInteger) || x<0 || y<0 || w<1 || h<1 ||
            x+w>width || y+h>height)
          throw RangeError("Read exceeds render target level");
        if (index) {
          // Select an MRT attachment without rebinding it as a sampler or
          // copying the image. Release the temporary framebuffer after read.
          const data=this.targets.get(t);
          temporary=this.serial++;
          backend.makeTarget(temporary,data.extra[index-1],null,
            {width:t.width,height:t.height,depthBuffer:false,stencilBuffer:false,samples:0},[],level);
          backend.bindTarget(temporary,face);
        }
        const {type,format}=t.textures[index];
        return backend.read(x,topDown ? height-y-h : y,w,h,
          format===RedFormat ? 3 : type===FloatType ? 2 : +(type===HalfFloatType));
      } finally {
        if (temporary) backend.dropTarget(temporary);
        this.setRenderTarget(target,cubeFace,mipmapLevel);
      }
    }
    readRenderTargetPixels(t,x,y,w,h,out,face,index=0,level) {
      out.set(this._readTarget(t,x,y,w,h,face,index,level,false));
    }
    async readRenderTargetPixelsAsync(t,x,y,w,h,out,face,index=0,level) {
      out.set(await this._readTarget(t,x,y,w,h,face,index,level,false));
      return out;
    }
    setPixelRatio(r) { this._canvasTarget.setPixelRatio(r); }
    getPixelRatio() { return this.ratio; }
    getSize(v) { return this._canvasTarget.getSize(v); }
    getDrawingBufferSize(v=new Vector2()) { return v.set(this.domElement.width,this.domElement.height); }
    setSize(w,h,style=true) { this._canvasTarget.setSize(w,h,style); }
    setClearColor(c, a = 1) {
      this._clearColor.set(c);
      this._clearAlpha = a;
    }
    getClearColor(c = new Color()) {
      return c.copy(this._clearColor);
    }
    getClearAlpha() {
      return this._clearAlpha;
    }
    setClearAlpha(a) {
      this._clearAlpha = a;
    }
    getClearDepth() { return this._clearDepth; }
    setClearDepth(value) { this._clearDepth = Math.min(1,Math.max(0,value)); }
    getClearStencil() { return this._clearStencil; }
    setClearStencil(value) { this._clearStencil = value & 255; }
    setOpaqueSort(fn) { this._opaqueSort = fn; }
    setTransparentSort(fn) { this._transparentSort = fn; }
    setRenderObjectFunction(fn) { this._renderObjectFunction = fn ?? null; }
    isOccluded(object) {
      if (!this._visibility || !object?.occlusionTest) return false;
      this._visibility.poll();
      const view=this._currentRenderContext ?? this._visibility.last;
      return !!view?.data.occluded?.has(object);
    }
    getRenderObjectFunction() { return this._renderObjectFunction; }
    renderObject(object,scene,camera,geometry,material,group,lightsNode,clippingContext,passId) {
      if (!this._submitObject) throw Error("renderObject requires an active render pass");
      this._submitObject(object,scene,camera,geometry,material,group,lightsNode,clippingContext,passId);
    }
    set inspector(value) {
      this._inspector?.setRenderer(null);
      this._inspector = value ?? new InspectorBase();
      this._inspector.setRenderer(this);
    }
    get inspector() { return this._inspector; }
    getAnimationLoop() { return this.loop ?? null; }
    setAnimationLoop(fn) {
      if (this.frame !== undefined) this._clock.cancelAnimationFrame(this.frame);
      this.frame = undefined;
      this.loop = fn;
      if (this.inspector.isRunning) this.inspector.finish();
      if (!fn) return;
      const session = this.xr.getSession();
      const clock = this._clock = session ?? globalThis;
      const tick = (time,frame) => {
        this.frame = clock.requestAnimationFrame(tick);
        if (this.inspector.isRunning) this.inspector.finish();
        this.nodeFrame.update();
        this.inspector.begin();
        this._inTick = true;
        try {
          if (!session) return fn(time);
          this.xr._begin(frame);
          try { fn(time,frame); }
          finally { this.xr._finish(); }
        } finally { this._inTick = false; }
      };
      this.frame = clock.requestAnimationFrame(tick);
    }
    dispose() {
      if (this.disposed) return;
      this.setAnimationLoop(null);
      this.inspector.dispose();
      this.xr.dispose();
      this._probes?.dispose();
      this.lighting.dispose();
      this.drawingPipeline.dispose();
      this._visibility?.dispose();
      for (const target of this.targets.values()) target.free();
      for (const entry of this.resources.values()) entry.free();
      for (const canvas of this._canvasTargets) canvas.removeEventListener("dispose",this._onCanvasDispose);
      this._canvasTargets.clear();
      this._defaultCanvasTarget.dispose();
      this.backend.dispose();
      this.disposed = true;
    }
    _resourceEntry(obj) {
      let entry = this.resources.get(obj);
      if (!entry) {
        const counter = obj.isTexture ? "textures" : "geometries";
        this.info.memory[counter]++;
        const slots = new Map();
        const free = () => {
          for (const item of slots.values()) {
            if (item.resident) {
              item.users.delete(obj);
              if (item.users.size) continue;
              item.resident.delete(item);
            }
            this.backend.release(item.id, !!obj.isTexture);
          }
          this.info.memory[counter]--;
          obj.removeEventListener("dispose", free);
          this.resources.delete(obj);
          if (obj.isTexture) this.backend.delete?.(obj);
        };
        entry = { slots, free };
        this.resources.set(obj, entry);
        obj.addEventListener("dispose", free);
      }
      return entry;
    }
    // A number that changes when any stream a mesh is made of does: which
    // attribute it is, its version or its length.
    _streamStamp(g, attrs) {
      let known = this._streamStamps.get(g);
      if (!known) this._streamStamps.set(g, known = { stamp:0, seen:[] });
      const { seen } = known;
      let same = true;
      for (let i = 0, at = 0; i < attrs.length; i++, at += 3) {
        const a = attrs[i] ?? null, version = a && (a.data ?? a).version, count = a && a.count;
        if (seen[at] === a && seen[at + 1] === version && seen[at + 2] === count) continue;
        seen[at] = a;
        seen[at + 1] = version;
        seen[at + 2] = count;
        same = false;
      }
      if (!same) known.stamp++;
      return known.stamp;
    }
    _resource(obj, key, version, upload, image, force=false) {
      const entry = this._resourceEntry(obj);
      let item = entry.slots.get(key);
      if ((!item || item.placeholder) && (key==="data" || key==="map") && version!==-1)
        item = this._shareTexture(obj,image ?? obj.image,key) ?? item;
      if (!item || force || version !== item.version || (item.source && item.source!==obj.source)) {
        const data=(key==="data" || key==="map") && version!==-1 && obj.source;
        if (data) image ??= obj.image;
        const pixels=data && image===obj.image && image?.data?.length;
        const shared=item?.users?.size>1;
        // An update to the shared Source replaces its pixels for every
        // compatible clone. A view-specific upload or a new Source detaches.
        const replace=shared && pixels &&
          item.source===obj.source && item.view===textureView(obj);
        const reuse=item && (!shared || replace);
        const id=reuse ? item.id : this.serial++;
        const count=upload(id,reuse ? item : undefined);
        if (replace) {
          Object.assign(item,{version,count,width:image.width,height:image.height,depth:image.depth ?? 1});
          for (const user of item.users) this.backend._recordTexture?.(user,id);
        } else {
          if (item?.resident) {
            item.users.delete(obj);
            if (!item.users.size) item.resident.delete(item);
          }
          item = { id, version, count };
          if (key==="data" && !image?.data) item.placeholder = true;
          if (pixels) {
            let resident = this._residentSources.get(obj.source);
            if (!resident) this._residentSources.set(obj.source, resident = new Set());
            Object.assign(item, {resident, key, source:obj.source, users:new Set([obj]),
              view:textureView(obj),width:image.width,height:image.height,depth:image.depth ?? 1});
            resident.add(item);
          }
          entry.slots.set(key, item);
          if (obj.isTexture && key!=="capture" && version!==-1) this.backend._recordTexture?.(obj,id);
        }
        if (obj.isTexture && key!=="target" && version!==-1) obj.onUpdate?.(obj);
      }
      return item;
    }
    _copies(o, batch) {
      if (!o.isInstancedMesh) return Plain;
      return batch ? AllCopies : OneCopy;
    }
    // Shadow maps always begin at the far plane, independent of user
    // clear values on the surrounding main pass.
    _clearShadow() {
      // Three clears through renderer.clear(), which an application can stub
      // to go on drawing into the same map.
      if (this.clear !== Object.getPrototypeOf(this).clear) this.clear();
      else this.backend.clear(true,true,this,true,1,0);
    }
    _shadowMaps(lights, scene, camera) {
      if (!this.shadowMap.enabled) return;
      const casters = this._shadowScene(scene,camera), slices = new Map(), lamps = [];
      for (const light of lights) {
        if (!light.isDirectionalLight) {
          if (light.isPointLight || light.isSpotLight) lamps.push(light);
          continue;
        }
        if (!this.backend.shadow) continue;
        const node = light.shadow.shadowNode ?? light.shadowNode;
        if (node?.isCSMShadowNode) {
          const group = this.nodeFrame.shadowGroups?.get(light) ?? node.prepare(camera);
          this._cascadeDepth(scene,group,camera,casters);
          light.shadow.needsUpdate = false;
        } else if (light.cascadeGroup) {
          const group = light.cascadeGroup;
          if (!slices.has(group)) slices.set(group,[]);
          slices.get(group).push(light);
        } else this._sunDepth(scene,light,camera,false,light.shadow,casters);
      }
      for (const [group,own] of slices) this._cascadeDepth(scene,group,camera,casters,own);
      if (lamps.length && this.backend.localShadows && !scene.overrideMaterial)
        this.nodeFrame.localShadows = this._localDepth(scene,camera,null,lamps,casters);
    }
    _shadowScene(scene,camera) {
      return shadowScene(scene,camera,this.shadowMap.type===VSMShadowMap);
    }
    _cascadeDepth(scene, group, camera, casters, slices = group.lights) {
      const { lights, shadowMapSize, cascades } = group;
      const cols = Math.ceil(Math.sqrt(cascades)), rows = Math.ceil(cascades / cols);
      const max = this.backend.maxTextureSize ??
        this.getContext().getParameter(this.getContext().MAX_TEXTURE_SIZE);
      const size = Math.min(shadowMapSize, Math.floor(max / cols));
      const w = cols * size, h = rows * size;
      const atlas = group.atlas ??= new WebGLRenderTarget(w, h, {
        depthTexture: new DepthTexture(w, h),
      });
      const ready = this.targets.has(atlas) && atlas.width === w && atlas.height === h;
      if (ready && ((!this.shadowMap.autoUpdate && !this.shadowMap.needsUpdate) ||
           slices.every(l => !l.shadow.autoUpdate && !l.shadow.needsUpdate))) return;
      // A slice drawn on its own leaves the others in the atlas alone.
      const whole = !ready || slices.length === lights.length;
      atlas.setSize(w, h);
      const prev = this.target, face = this.cubeFace, mip = this.mipmapLevel, auto = this.autoClear;
      try {
        atlas.scissorTest = false;
        atlas.viewport.set(0, 0, w, h);
        this.setRenderTarget(atlas);
        if (whole) this._clearShadow();
        this.autoClear = false;
        atlas.scissorTest = true;
        slices.forEach((light) => {
          const i = lights.indexOf(light);
          const x = i % cols, y = Math.floor(i / cols);
          atlas.viewport.set(x * size, y * size, size, size);
          atlas.scissor.copy(atlas.viewport);
          this._applyViewport();
          if (!whole) this._clearShadow();
          light.shadow.map = atlas;
          this._sunDepth(scene, light, camera, true, light.shadow, casters);
        });
      } finally {
        this.autoClear = auto;
        this.setRenderTarget(prev, face, mip);
      }
    }
    _caster(object,material,point) {
      const custom = point ? object.customDistanceMaterial : object.customDepthMaterial;
      if (custom) return custom;
      let depth = this._shadowMaterials.get(material);
      if (!depth) {
        depth = new MeshDepthMaterial();
        this._shadowMaterials.set(material,depth);
      }
      // For single-sided geometry the far face normally casts the shadow.
      depth.side = material.shadowSide ?? (this.shadowMap.type===VSMShadowMap ? material.side :
        material.side === DoubleSide ? DoubleSide :
        material.side === BackSide ? 0 : BackSide);
      depth.map = material.map;
      depth.alphaMap = material.alphaMap;
      depth.alphaTest = material.alphaTest;
      depth.alphaHash = material.alphaHash;
      depth.displacementMap = material.displacementMap;
      depth.displacementScale = material.displacementScale;
      depth.displacementBias = material.displacementBias;
      if (material.isNodeMaterial) {
        depth._sourceMaterial=material;
        const colorAlpha=material.alphaTest>0 || material.alphaTestNode ? material.colorNode : null;
        const nodes={
          positionNode:material.castShadowPositionNode ?? material.positionNode,
          maskNode:material.maskShadowNode ?? material.maskNode,
          alphaTestNode:material.alphaTestNode,opacityNode:material.opacityNode,
          depthNode:material.depthNode,shadowAlphaNode:colorAlpha,
        };
        depth._castNode=false;
        for (const key in nodes) {
          if (nodes[key]) depth._castNode=true;
          if (depth[key]!==nodes[key]) {
            depth[key]=nodes[key];
            depth.needsUpdate=true;
          }
        }
      }
      depth.clipShadows = material.clipShadows;
      depth.clipIntersection = material.clipIntersection;
      depth.clippingPlanes = material.clippingPlanes;
      return depth;
    }
    _sunDepth(scene, light, camera, tile = false, shadow = light.shadow, casters = this._shadowScene(scene,camera)) {
      (this.nodeFrame.shadowDepths ??= new Set()).add(shadow);
      if (
        !tile && shadow.map &&
        ((!shadow.autoUpdate && !shadow.needsUpdate) ||
          (this.shadowMap.autoUpdate === false && !this.shadowMap.needsUpdate))
      )
        return;
      const { x: w, y: h } = shadow.mapSize;
      const eye = shadow.getCamera();
      eye.layers.mask = camera.layers.mask;
      shadow.updateMatrices(light);
      const prev = this.target, auto = this.autoClear,
        face = this.cubeFace, mip = this.mipmapLevel;
      shadow.map ??= new WebGLRenderTarget(w, h, {
        depthTexture: new DepthTexture(w, h),
      });
      if (!tile) shadow.map.setSize(w, h);
      try {
        if (!tile) {
          this.setRenderTarget(shadow.map);
          this._clearShadow();
          this.autoClear = false;
        }
        this.render(casters,eye);
        shadow._depthVersion=(shadow._depthVersion ?? 0)+1;
        shadow.needsUpdate = false;
      } finally {
        this.autoClear = auto;
        if (!tile) this.setRenderTarget(prev, face, mip);
      }
    }
    // Renders every shadowed point and spot light into one depth atlas. A
    // point light takes six tiles, three across and two down.
    _localDepth(scene, camera, explicit=null, lights=null, proxy=this._shadowScene(scene,camera)) {
      // An explicit TSL light outside the scene uses its own image. Never
      // clear the scene atlas while evaluating nested pass dependencies.
      const owner=explicit ?? this;
      const casters = [];
      if (explicit) casters.push(explicit.light);
      else for (const o of lights)
        if ((o.isPointLight || o.isSpotLight) && casters.length < 8) casters.push(o);
      if (!casters.length) return null;
      const limit = Math.min(
        8192,
        this.backend.maxTextureSize ??
          this.getContext().getParameter(this.getContext().MAX_TEXTURE_SIZE),
      );
      // Halve every map until the shelves fit one texture.
      let blocks, width, height;
      for (let scale = 1; ; scale /= 2) {
        let x = 0,
          y = 0,
          shelf = 0;
        width = 0;
        blocks = casters.map((light) => {
          const size = Math.max(1, Math.floor((explicit?.shadow ?? light.shadow).mapSize.x * scale)),
            w = size * (light.isPointLight ? 3 : 1),
            h = size * (light.isPointLight ? 2 : 1);
          if (x + w > limit) {
            x = 0;
            y += shelf;
            shelf = 0;
          }
          const block = { light, size, x, y };
          x += w;
          width = Math.max(width, x);
          shelf = Math.max(shelf, h);
          return block;
        });
        height = y + shelf;
        if (width <= limit && height <= limit) break;
      }
      const atlas = (owner.shadowAtlas ??= new WebGLRenderTarget(width, height, {
        depthTexture: new DepthTexture(width, height),
      }));
      if (atlas.width !== width || atlas.height !== height) {
        atlas.setSize(width, height);
        atlas._shadowTiles=null;
      }
      // A frozen light may sit next to a moving one. Preserve its depth
      // rectangle until explicitly refreshed or displaced by a repack.
      const tiles=new WeakMap();
      let updates=0;
      for (const block of blocks) {
        const shadow=explicit?.shadow ?? block.light.shadow;
        const prior=atlas._shadowTiles?.get(shadow);
        block.update=!prior || prior.x!==block.x || prior.y!==block.y || prior.size!==block.size ||
          (this.shadowMap.autoUpdate || this.shadowMap.needsUpdate) && (shadow.autoUpdate || shadow.needsUpdate);
        if (block.update) updates++;
        tiles.set(shadow,block);
      }
      const state = {
        target:atlas,
        slots: new Map(),
        tile: new Float32Array(32),
        range: new Float32Array(32),
        filter: new Float32Array(32),
        matrix: new Float32Array(128),
        axes: atlas._shadowAxes ??= new Float32Array(54),
        texture: atlas.depthTexture,
      };
      const prev = this.target,
        face = this.cubeFace, mip = this.mipmapLevel,
        autoClear = this.autoClear;
      const whole=updates===blocks.length;
      try {
        if (updates) {
          atlas.scissorTest = false;
          atlas.viewport.set(0, 0, width, height);
          this.setRenderTarget(atlas);
          if (whole) this._clearShadow();
          this.autoClear = false;
          atlas.scissorTest = true;
        }
        blocks.forEach(({ light, size, x, y, update }, slot) => {
          const shadow = explicit?.shadow ?? light.shadow,
            eye = shadow.camera;
          eye.layers.mask = camera.layers.mask;
          const faces = !update ? 0 : light.isPointLight ? 6 : 1;
          proxy.pointShadow = light.isPointLight;
          for (let i = 0; i < faces; i++) {
            shadow.updateMatrices(light,i);
            if (light.isPointLight)
              (state.axes.set(eye.matrixWorld.elements.slice(0, 3), i * 9),
                state.axes.set(eye.matrixWorld.elements.slice(4, 7), i * 9 + 3),
                state.axes.set(
                  eye.matrixWorld.elements.slice(8, 11),
                  i * 9 + 6,
                ));
            atlas.viewport.set(
              x + (i % 3) * size,
              y + Math.floor(i / 3) * size,
              size,
              size,
            );
            atlas.scissor.copy(atlas.viewport);
            this._applyViewport();
            if (!whole) this._clearShadow();
            this.render(proxy, eye);
          }
          if (update) {
            shadow.needsUpdate = false;
            shadow._depthVersion=(shadow._depthVersion ?? 0)+1;
          }
          state.slots.set(light, slot);
          state.tile.set(
            [x / width, y / height, size / width, size / height],
            slot * 4,
          );
          state.range.set(
            [eye.near, eye.far, shadow.bias, shadow.normalBias],
            slot * 4,
          );
          state.filter.set(
            [shadow.radius / size, shadow.intensity, 0.5 / size, 0],
            slot * 4,
          );
          state.matrix.set(
            shadow._clipMatrix.clone().multiply(camera.matrixWorld).elements,
            slot * 16,
          );
        });
      } finally {
        this.autoClear = autoClear;
        if (updates) this.setRenderTarget(prev, face, mip);
      }
      atlas._shadowTiles=tiles;
      return state;
    }
    _renderViews(scene, camera) {
      const old = this._eye, reset = this.info.autoReset;
      const start = this.info.render.frame;
      if (reset) this.info.reset();
      this.info.autoReset = false;
      try {
        for (const [index,eye] of camera.cameras.entries()) {
          const viewport = eye.viewport?.toArray().map(Math.floor);
          this._eye = {target:this.target, viewport, index, camera:eye};
          this.info.render.frame = start;
          this.render(scene,eye);
        }
      } finally {
        this._eye = old;
        this.info.autoReset = reset;
        this._applyViewport();
      }
    }
    _enterFrame(scene=null,camera=null) {
      const previous = this.nodeFrame;
      if (!this._nodeDepth && !this._inTick) previous.update();
      // Preserve the outer pass when an update hook renders a nested view.
      const frame = this._nodeDepth++ ? Object.create(previous) : previous;
      frame.renderId = ++this._renderId;
      if (this.isRenderer) {
        if (this.info.frame!==frame.frameId) {
          this.info.frame=frame.frameId;
          this.info.render.frameCalls=this.info.compute.frameCalls=0;
        }
        this.info[scene ? "render" : "compute"].frameCalls++;
      }
      frame.localShadows=frame.shadowDepths=null;
      frame.scene = scene;
      frame.camera = camera;
      frame.object = frame.material = frame.compute = null;
      this.nodeFrame = frame;
      return previous;
    }
    _leaveFrame(previous) {
      this._nodeDepth--;
      const frame = this.nodeFrame;
      frame.localShadows=frame.shadowDepths=null;
      frame.scene = frame.camera = frame.object = frame.material = frame.compute = null;
      this.nodeFrame = previous;
    }
    render(scene,camera) {
      const output=!this.target && this._outputTarget && !this._nodeDepth;
      if (output) this.setRenderTarget(this._outputTarget);
      const previous = this._enterFrame(scene,camera);
      this.lighting.beginRender(scene);
      const inspector = this.inspector;
      try {
        if (!this.backend.trackTimestamp && inspector.beginRender === InspectorBase.prototype.beginRender &&
            inspector.finishRender === InspectorBase.prototype.finishRender)
          return this._renderScene(scene,camera);
        const uid = "r:"+(this.info.render.frameCalls ?? this.nodeFrame.renderId)+":"+scene.id+":f"+this.nodeFrame.frameId;
        const timing=this.backend._time?.("render",scene,uid);
        try {
          inspector.beginRender(uid,scene,camera,this.target);
          try { return this._renderScene(scene,camera); }
          finally { inspector.finishRender(uid); }
        } finally { timing?.end(); }
      }
      finally {
        this.lighting.finishRender(scene);
        this._leaveFrame(previous);
        if (output) this.setRenderTarget(null);
        if (!this._nodeDepth && this.shadowMap.enabled) this.shadowMap.needsUpdate=false;
      }
    }
    _renderScene(scene, camera) {
      if (this.disposed) throw Error("Renderer disposed");
      if (!camera?.isCamera) throw TypeError("Expected a camera");

      if (!this._eye && !depth && !this.target && this.xr.enabled && this.xr.getFrame()) {
        if (this.xr.cameraAutoUpdate) this.xr.updateCamera(camera);
        camera = this.xr.getCamera();
      }
      if (camera.isArrayCamera) return this._renderViews(scene,camera);
      this.nodeFrame.camera = camera;
      if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
      // A camera outside the scene takes along whatever it carries.
      if (camera.parent) camera.updateWorldMatrix(true, false);
      else if (camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
      if (scene.isScene) scene.onBeforeRender(this,scene,camera,this.target);
      const direct=this._activeDirect();
      const background=backgroundMesh(this,scene,direct);
      const sky = scene.background?.isTexture ? scene.background : null;
      if (scene.background && !sky && !scene.background.isColor)
        throw Error("Unsupported background");
      let shadowGroups;
      const groupOf = light => light?.cascadeGroup ?? shadowGroups?.get(light);
      const custom=!scene.shadowView && !standardDrawing(this.drawingPipeline);
      // What the view shows is settled before its shadows are drawn, as in
      // Three: whatever drawing them hides or reveals counts for them alone.
      const listed = [], shadowed = [];
      // Bones are read once for a view, and its shadow maps share them.
      const posed = scene.shadowView && this._posed || new WeakSet();
      if (!scene.shadowView) {
        scene.traverseVisible((o) => {
          const seen = camera.layers.test(o.layers);
          if (seen && o.isLight && o.castShadow) shadowed.push(o);
          if (custom) return;
          if (seen && o.isLOD && o.autoUpdate) o.update(camera);
          listed.push(o);
        });
        const frame = this.nodeFrame;
        frame.localShadows = null;
        if (this.shadowMap.enabled) {
          for (const o of shadowed) {
            const node = o.isDirectionalLight && (o.shadow.shadowNode ?? o.shadowNode);
            if (node?.isCSMShadowNode) (shadowGroups ??= new Map()).set(o,node.prepare(camera));
          }
          frame.shadowGroups = shadowGroups;
        }
        const outer = this._posed;
        this._posed = posed;
        try {
          if (this.isWebGLRenderer) this.shadowMap.render(shadowed,scene,camera);
          else this._shadowMaps(shadowed,scene,camera);
        } finally { this._posed = outer; }
        // Light graphs draw what is missing here. A map the application chose
        // to keep as it was is not.
        for (const o of shadowed)
          if (o.shadow?.map) (frame.shadowDepths ??= new Set()).add(o.shadow);
        // Without a call for them this frame, lamps keep the maps they have.
        if (this.shadowMap.enabled && !frame.localShadows && this.backend.localShadows && !scene.overrideMaterial)
          frame.localShadows = this._localDepth(scene,camera,null,shadowed);
      }
      const shadows=this.nodeFrame.localShadows;
      const view = camera.matrixWorldInverse, projection = renderProjection(camera);
      const stats = this.info.render;
      if (this.info.autoReset) this.info.reset();
      stats.frame++;
      // A render inside another must leave the outer one's values alone.
      const d = depth ? this.uniform.slice() : this.uniform;
      d.fill(0);
      d.set(projection.elements);
      const fog = scene.fog;
      if (fog?.isFogExp2) {
        fog.color.toArray(d, 68);
        d[74] = fog.density;
      }
      if (fog?.isFog) {
        fog.color.toArray(d, 68);
        d[71] = fog.near;
        d[73] = fog.far;
      }
      const activeLights=this.lighting.getNode(scene).setLights([]);
      const queue = [],
        found = [],
        ambient = new Color(0),
        dir = new Vector3(0, 1, 0);
      let sun = null, lightFeatures = 0, customFrustum;
      const clipping = clippingContext(this,camera,!!scene.shadowView,projection);
      const projected=custom ? [] : null;
      const bundlePass=!scene.shadowView && !!this.backend.beginBundle;
      let hasGroupOrder=false, hasBundles=bundlePass && custom, queryCount=0;
      const collect=(o,entry)=>{
        clipping.register(o);
        if (bundlePass && o.isBundleGroup) hasBundles=true;
        if (!custom && !camera.layers.test(o.layers)) return;
        if (o.isGroup && o.renderOrder!==0) hasGroupOrder=true;
        if (o.isLight) {
          if (!this.lighting.enabled) return;
          activeLights.addLight(o);
        }
        if (
          (o.isDirectionalLight || o.isPointLight || o.isSpotLight) &&
          o.castShadow &&
          this.shadowMap.enabled &&
          !(o.isDirectionalLight && this.backend.shadow) &&
          !((o.isPointLight || o.isSpotLight) && this.backend.localShadows)
        )
          throw Error("Unsupported shadow caster: " + o.constructor.name);
        // Built-in meshes stay on the native culling path. A user-defined
        // visibility test can deliberately accept a different bounding volume.
        const customCull = !custom && o.frustumCulled && (o.isMesh || o.isLine || o.isPoints) &&
          o.intersectsFrustum !== Mesh.prototype.intersectsFrustum;
        if (customCull) {
          customFrustum ??= new Frustum().setFromProjectionMatrix(
            new Matrix4().multiplyMatrices(projection,view));
          if (!o.intersectsFrustum(customFrustum)) return;
        }
        if (o.isAmbientLight)
          ambient.add(o.color.clone().multiplyScalar(o.intensity / Math.PI));
        else if (o.isDirectionalLight) {
          // Other slices carry only a shadow projection, not additional light.
          if (o.cascadeGroup && o !== o.cascadeGroup.lights[0]) return;
          if (sun) {
            if (d[79] * 16 + 128 >= d.length)
              throw Error("Local light buffer full");
            const light = o.castShadow && !groupOf(sun) ? sun : o;
            const offset = 128 + 16 * d[79]++;
            light
              .getWorldPosition(new Vector3())
              .sub(light.target.getWorldPosition(new Vector3()))
              .transformDirection(view)
              .toArray(d, offset);
            d[offset + 3] = 3;
            light.color
              .clone()
              .multiplyScalar(light.intensity / Math.PI)
              .toArray(d, offset + 4);
            if (light === o) return;
          }
          sun = o;
          dir
            .setFromMatrixPosition(o.matrixWorld)
            .sub(o.target.getWorldPosition(new Vector3()))
            .transformDirection(view);
        } else if (o.isLightProbe || o.isRectAreaLight) {
          writeLight(o,view,d);
          lightFeatures |= o.isRectAreaLight ? 1 : 2;
        } else if (o.isPointLight || o.isSpotLight || o.isHemisphereLight) {
          if (128 + 16 * d[79] >= d.length)
            throw Error("Local light buffer full");
          const offset = 128 + 16 * d[79]++;
          const p = new Vector3().setFromMatrixPosition(o.matrixWorld);
          const intensity = o.intensity / Math.PI;
          o.color
            .clone()
            .multiplyScalar(intensity)
            .toArray(d, offset + 4);
          if (o.isHemisphereLight) {
            p.transformDirection(view).toArray(d, offset);
            o.groundColor
              .clone()
              .multiplyScalar(intensity)
              .toArray(d, offset + 8);
          } else {
            p.clone().applyMatrix4(view).toArray(d, offset);
            d[offset + 3] = o.isSpotLight ? 2 : 1;
            d[offset + 7] = o.distance;
            d[offset + 13] = o.decay;
            d[offset + 14] = (shadows?.slots.get(o) ?? -1) + 1;
            if (o.isSpotLight) {
              p.sub(o.target.getWorldPosition(new Vector3()))
                .transformDirection(view)
                .toArray(d, offset + 8);
              d[offset + 11] = Math.cos(o.angle);
              d[offset + 12] = Math.max(
                d[offset + 11] + 1e-6,
                Math.cos(o.angle * (1 - o.penumbra)),
              );
            }
          }
        } else if (o.isLight) throw Error("Unsupported 3cpp object: " + o.type);
        else if (o.isBatchedMesh) {
          if (!o.material.visible) return;
          const m = o.material.allowOverride === false ? o.material : scene.overrideMaterial ?? o.material;
          for (const stream of o._prepare(camera,m,projection)) {
            record(stream,found.length,false);
            found.push(stream);
            if (custom) projected.push({...entry,object:stream,geometry:stream.geometry});
          }
        }
        else if (o.isMesh || o.isLine || o.isPoints) {
          record(o, found.length, !custom && !o.isSkinnedMesh && !o.morphTargetInfluences?.some(Boolean) &&
            !o.morphTexture && o.frustumCulled && !customCull);
          found.push(o);
          if (custom) projected.push(entry);
        }
      };
      if (custom) {
        const list=projectList(this,scene,camera,clipping);
        activeLights.setLights([]);
        for (const light of list.lightsArray) collect(light);
        for (const items of [list.opaque,list.transparent])
          for (const entry of items) collect(entry.object,entry);
      } else if (scene.shadowView) scene.traverseVisible(collect);
      else for (const o of listed) collect(o);
      if (background) record(background,found.length,false);
      else if (sky) {
        if (!this.skyMesh) {
          const material = new ShaderMaterial({
            ...ShaderLib.backgroundCube,
            depthWrite: false,
            depthTest: false,
            side: BackSide,
            uniforms: { backgroundIntensity: { value: 1 } },
          });
          this.skyMesh = new Mesh(new BoxGeometry(), material);
        }
        const { material, matrixWorld } = this.skyMesh;
        material.map = sky;
        material.uniforms.backgroundIntensity.value =
          scene.backgroundIntensity ?? 1;
        matrixWorld.makeTranslation(
          new Vector3().setFromMatrixPosition(camera.matrixWorld),
        );
        record(this.skyMesh, found.length, false);
      }
      const eye = new Float64Array(32);
      eye.set(projection.elements);
      eye.set(view.elements, 16);
      const count = found.length + !!(sky || background),
        level = depth;
      placements = fit(placements, 2 * count);
      this.backend.arrange(level, records, count, eye, placements);
      found.forEach((o, item) => {
        if (!placements[2 * item + 1]) return;
        const entry=projected?.[item], z=entry?.z ?? placements[2*item];
        let order=entry?.groupOrder ?? 0;
        if (hasGroupOrder && !entry) {
          for (let parent=(o._batchOwner ?? o).parent; parent; parent=parent.parent)
            if (parent.isGroup && camera.layers.test(parent.layers)) { order=parent.renderOrder; break; }
        }
        let bundle=null;
        if (hasBundles) {
          for (let parent=(o._batchOwner ?? o).parent; parent; parent=parent.parent)
            if (parent.isBundleGroup && parent.static) { bundle=parent; break; }
        }
        const groups = entry ? [entry.group] : Array.isArray(o.material) ? o.geometry.groups : [null];
        for (const group of groups) {
          const own = this.library._forDraw(entry?.material ?? (group ? o.material[group.materialIndex] : o.material));
          if (!own?.visible) continue;
          const m = scene.shadowView ? this._caster(o,own,scene.pointShadow)
            : own.allowOverride === false || !scene.overrideMaterial ? own : this.library._forDraw(scene.overrideMaterial);
          if (!m?.visible) continue;
          if (!scene.shadowView && !(translucent(m) ? this.transparent : this.opaque)) continue;
          if (m.isMeshDistanceMaterial && scene.pointShadow) {
            m.referencePosition.copy(camera.position);
            m.nearDistance = camera.near;
            m.farDistance = camera.far;
          }
          if (!(
            m.isMeshBasicMaterial ||
            m.isNodeMaterial ||
            m.isShadowMaterial ||
            m.isMeshNormalMaterial || m.isMeshMatcapMaterial ||
            m.isMeshStandardMaterial ||
            m.isMeshLambertMaterial ||
            m.isMeshPhongMaterial ||
            m.isMeshToonMaterial ||
            m.isLineBasicMaterial ||
            m.isPointsMaterial ||
            m.isShaderMaterial
          ))
            throw Error("Unsupported 3cpp material: " + m.type);
          if (!scene.shadowView && (o._batchOwner ?? o).occlusionTest) queryCount++;
          const at = 5 * queue.length;
          keys = fit(keys, at + 5);
          keys[at] = +translucent(m);
          keys[at + 1] = order;
          keys[at + 2] = entry?.renderOrder ?? o.renderOrder;
          keys[at + 3] = z;
          keys[at + 4] = queue.length;
          queue.push({o,m,group,item,bundle,geometry:entry?.geometry ?? o.geometry,groupOrder:order,z,
            renderOrder:keys[at+2],clip:clipping.planes(o._batchOwner ?? o,scene.shadowView ? own : m)});
        }
      });
      let ordered;
      if (this.sortObjects && !this._opaqueSort && !this._transparentSort) {
        this.backend.sort(keys, queue.length);
        ordered = queue.map((_, i) => queue[keys[5 * i + 4]]);
      } else {
        // Only the user-supplied comparators need JS render-item records.
        const solid=[], blended=[];
        for (const entry of queue) {
          const {o,m}=entry;
          if (this.sortObjects) Object.assign(entry,{id:o.id,object:o,material:m});
          (translucent(m) ? blended : solid).push(entry);
        }
        if (this.sortObjects) {
          const compare=(a,b)=>a.groupOrder-b.groupOrder || a.renderOrder-b.renderOrder;
          solid.sort(this._opaqueSort ?? ((a,b)=>compare(a,b) || a.z-b.z));
          blended.sort(this._transparentSort ?? ((a,b)=>compare(a,b) || b.z-a.z));
        }
        ordered=solid.concat(blended);
      }
      if (sky || background)
        ordered.unshift({
          o: background ?? this.skyMesh,
          m: (background ?? this.skyMesh).material,
          group: null,
          item: found.length,
        });
      // Copied, because instances borrow the space these came from.
      // Node-based IBL performs its own cubemap filtering. Avoid also
      // constructing the classic radiance atlas when no draw consumes it.
      const lighting=scene.environment && ordered.some(({o,m})=>
        environmentLit(m) && !m.envMap && !selectedLights(m,this,o)) ? this._lighting(scene) : null;
      const lights = d.slice(128, 128 + 16 * d[79]);
      this.backend.lights(lights);
      ambient.toArray(d, 56);
      dir.toArray(d, 64);
      if (sun)
        sun.color
          .clone()
          .multiplyScalar(sun.intensity / Math.PI)
          .toArray(d, 60);
      const alpha = scene.background ? 1 : this._clearAlpha,
        bg = this._clearValue(
          scene.background?.isColor ? scene.background : this._clearColor,
          alpha,
        );
      const backend = this.backend;
      const group = this.shadowMap.enabled && sun?.castShadow ? groupOf(sun) : null;
      const cascades = group?.uniformsFor(camera) ?? null;
      const sunShadow = group ? group.lights[0].shadow : sun?.shadow;
      this._lightFeatures = lightFeatures;
      this._cascades = cascades;
      this._background = !!scene.background;
      // Set here because the shadow passes above are renders of their own.
      this._radiance = lighting;
      // Resolve pass dependencies before beginning the outer render pass.
      // Nested renders get their own C++ placement level and uniform block.
      const root = !this._nodePasses;
      const completed = this._nodePasses ??= new Map();
      let nested = false, pipelineCallbacks;
      try {
        for (const {o,m,clip} of ordered) {
          if (!direct && !m.isNodeMaterial && !selectedLights(m,this,o)) continue;
          const {nodePasses,pipelineEvents} = this.program(m,this,d,this._copies(o,backend.copies),morphInputs(o),fog,clip,o);
          if (pipelineEvents && (direct || o._renderPipeline)) {
            const events=direct ? this._directPipeline.events : (pipelineCallbacks ??= new Set());
            for (const event of pipelineEvents) {
              if (events.has(event)) continue;
              events.add(event);
              if (event.eventType==="beforeRenderPipeline") event.callback();
            }
          }
          if (!nodePasses) continue;
          for (const pass of nodePasses) {
            // A reflection can appear in another mirror in the same frame.
            // Its render target and completion state belong to that view.
            const key=pass.isReflectorBaseNode ? pass.getVirtualCamera(camera) : pass;
            if (completed.get(key)) continue;
            if (completed.has(key)) throw Error("Cyclic render pass dependency");
            completed.set(key,false);
            nested = true;
            depth++;
            const frame=this.nodeFrame;
            const {object,material}=frame;
            frame.object=o;
            frame.material=m;
            try {
              if (pass.updateBeforeType==="render" || pass.updateBeforeType==="frame") frame.updateBeforeNode(pass);
              else pass.updateBefore(frame);
            } finally {
              frame.object=object;
              frame.material=material;
              depth--;
            }
            completed.set(key,true);
          }
        }
      } finally {
        if (root) this._nodePasses = null;
        if (nested) {
          this._radiance = lighting;
          this._lightFeatures = lightFeatures;
          this._cascades = cascades;
          this._background = !!scene.background;
          if (this.info.autoReset) this.info.reset();
          backend.lights(lights);
        }
      }
      const previousContext=this._currentRenderContext;
      if (queryCount) this._visibility ??= new OcclusionQueries(backend);
      const context=this._visibility?.context(this.target ?? this._canvasTarget,camera);
      const queries=this._visibility?.start(context,queryCount);
      const mask = this._maskMode();
      backend.begin(
        this.domElement.width,
        this.domElement.height,
        bg.r,
        bg.g,
        bg.b,
        alpha,
        this,
        mask,
        !!scene.shadowView,
      );
      this._currentRenderContext=context;
      depth++;
      try {
        if (!this._white) {
          backend.texture(0, 1, 1, new Uint8Array([255, 255, 255, 255]), false);
          this._white = true;
        }
        let backdropped = false;
        const before = scene.shadowView ? "onBeforeShadow" : "onBeforeRender";
        const after = scene.shadowView ? "onAfterShadow" : "onAfterRender";
        const radiance = this._radiance;
        const afterHook = frame => {
          backend.forget?.();
          if (stats.frame === frame) return;
          this._radiance = radiance;
          this._lightFeatures = lightFeatures;
          this._cascades = cascades;
          backend.lights(lights);
        };
        const hook = (o, name, ...rest) => {
          if (o._batchOwner) {
            const draws = o._batchOwner._draws;
            if (o !== (name === before ? draws[0] : draws.at(-1))) return;
            o = o._batchOwner;
          }
          if (o[name] === Object3D.prototype[name]) return;
          const { frame } = stats;
          if (scene.shadowView) {
            o[name](this, o, scene.shadowView, camera, ...rest);
            scene.changed();
          }
          else o[name](this, scene, camera, ...rest);
          afterHook(frame);
        };
        // Filled in again for every draw.
        const matrix = new Matrix4(), tint = new Color(), instanceTint = new Color();
        const submit = ({o,m,group,item,clip,geometry},g=geometry ?? o.geometry) => {
          if (!backdropped && (m.transmission > 0 || m.transmissionNode)) {
            backend.backdrop?.(this);
            backdropped = true;
          }
          const wire = !!m.wireframe;
          // Hooks can read these, move the object, or draw something else.
          const owner = o._batchOwner ?? o;
          if (
            owner[before] !== Object3D.prototype[before] ||
            owner[after] !== Object3D.prototype[after]
          ) {
            owner.modelViewMatrix.multiplyMatrices(view, owner.matrixWorld);
            owner.normalMatrix.getNormalMatrix(owner.modelViewMatrix);
            hook(o, before, g, m, group);
            backend.replace(level, item, owner.matrixWorld.elements);
          }
          if (!scene.shadowView && m.onBeforeRender && m.onBeforeRender !== Material.prototype.onBeforeRender) {
            const {frame} = stats;
            m.onBeforeRender(this,scene,camera,g,owner,group);
            afterHook(frame);
          }
          // Shadow proxies can cast through a separate depth material while
          // deliberately writing nothing to the camera's framebuffer.
          if (mask !== 3 && m.colorWrite === false && m.depthWrite === false && !m.stencilWrite) {
            hook(o, after, g, m, group);
            return;
          }
          if (!g.attributes.normal && o.isMesh && !m.isMeshBasicMaterial)
            g.computeVertexNormals();
          const attrs = [
            g.index,
            g.attributes.position,
            g.attributes.normal,
            g.attributes.uv,
            g.attributes.lineDistance,
            g.attributes.color,
          ];
          const mesh = this._resource(
            g,
            wire ? "wire" : o.isLineLoop ? "loop" : "solid",
            this._streamStamp(g, attrs),
            (id) => {
              const given = planes(g, wire, o.isLineLoop);
              let count;
              if (backend.uploadPlanes)
                count = backend.uploadPlanes(id, ...given);
              else {
                const vertices = new Float32Array(11 * given[0]),
                  indices = new Uint32Array(2 * given[7] + 1);
                count = engine.pack(...given, vertices, indices);
                if (count >= 0)
                  backend.upload(id, vertices, indices.slice(0, count));
              }
              if (count === -2) throw RangeError("Invalid joint index");
              if (count < 0) throw RangeError("Index outside vertex array");
              for (const a of attrs) a?.onUploadCallback?.();
              return count;
            },
          );
          const t =
            m.uniforms?.tDiffuse?.value ??
            m.map ?? null;
          const texture = this._map(t);
          const range = o._batchRange ?? group;
          const start = Math.max(0, g.drawRange.start, range?.start ?? 0);
          const end = Math.min(
            g.drawRange.start + g.drawRange.count,
            range ? range.start + range.count : Infinity,
          );
          const first = start * (wire ? 2 : 1),
            size = Math.min(mesh.count, end * (wire ? 2 : 1)) - first;
          if (size <= 0) {
            // Visibility hooks can temporarily trim the entire draw range.
            hook(o, after, g, m, group);
            return;
          }
          const mode = o.isPoints
            ? 2
            : wire || o.isLineSegments
              ? 1
              : o.isLine
                ? 3
                : 0;
          // A single unculled draw blends in index order. Draw back faces
          // first for transparent double-sided surfaces, without mutating
          // the material or invoking scene and node callbacks twice.
          const both = mode === 0 && m.transparent && m.side === DoubleSide && !m.forceSinglePass;
          const flags = rasterFlags(m,mask,both ? 0 : m.side);
          const rear = both ? rasterFlags(m,mask,BackSide) : 0;
          d[51] = m.opacity;
          const glow = m.emissive ? m.emissiveIntensity ?? 0 : 0;
          d[52] = glow && m.emissive.r * glow;
          d[53] = glow && m.emissive.g * glow;
          d[54] = glow && m.emissive.b * glow;
          d[55] = m.roughness ?? 0.7;
          d[59] = m.metalness ?? 0;
          d[67] = m.isMeshToonMaterial
            ? 3
            : m.isMeshLambertMaterial || m.isMeshPhongMaterial
              ? 2
              : +(o.isMesh && !m.isMeshBasicMaterial && !m.isMeshMatcapMaterial &&
                  !m.isMeshNormalMaterial && !(m.isNodeMaterial && m.lights === false));
          const ior = m.ior ?? 1.5;
          d[76] = Math.min(
            1,
            ((ior - 1) / (ior + 1)) ** 2 * (m.specularIntensity ?? 1),
          );
          d[77] = m.clearcoat ?? 0;
          d[78] = m.clearcoatRoughness ?? 0;
          const batch = o.isInstancedMesh && backend.copies?.(o, mesh.id);
          const morph = morphInputs(o, posed);
          const {
            id: program,
            attributes,
            nodeAttributes,
            storageReads,
            graphLighting,
            nodeUpdates,
            values,
            together: batched,
          } = this.program(m, this, d, this._copies(o, batch), morph, fog, clip, o);
          // One draw covers every copy, rather than one each.
          const together = !!backend.copies && (!o.isInstancedMesh || batched);
          if (nodeUpdates?.length) {
            const frame = this.nodeFrame;
            frame.material = m._sourceMaterial ?? m;
            frame.object = o;
            frame.before(nodeUpdates);
            scene.changed?.();
          }
          backend.uniforms?.(program, values, camera, this, cascades?.uniforms, morph?.uniforms, clip);
          const sm =
            o.receiveShadow && this.shadowMap.enabled && sun?.castShadow
              ? sunShadow
              : null;
          backend.shadow?.(
            program,
            sm,
            sm?.map ? this._map(sm.map.depthTexture) : null,
            camera.matrixWorld,
          );
          backend.localShadows?.(program, shadows, o.receiveShadow, (t) =>
            this._map(t),
          );
          backend.bindSamplers?.(program, values, (t) => this._map(t));
          if (storageReads) backend.bindStorage(storageReads);
          // material.envMap overrides scene.environment with its own atlas
          // (the same one scene-wide lighting uses - see _envLighting),
          // not a separate cube path, so it gets its own cache entry and
          // intensity rather than reusing this._radiance's.
          const lit = !graphLighting && environmentLit(m) && (m.envMap ? this._envLighting(m.envMap) : this._radiance);
          if (lit)
            backend.radiance(program, this._map(lit.texture), [
              lit.info[0],
              lit.info[1],
              lit.info[2],
              (m.envMap ? m.envMapIntensity : scene.environmentIntensity) ?? 1,
            ]);
          const bindings = attributes.map(({ name, size }, slot) => {
            const input = nodeAttributes?.get(name);
            const a = typeof input==="function" ? input(o) : input ?? g.attributes[name] ?? absent(g,name,size);
            if (a?.itemSize !== size)
              throw Error("Expected attribute " + name + " of size " + size);
            backend.attribute(mesh.id, slot, a, together);
            return a.isInstancedBufferAttribute || a.data?.isInstancedInterleavedBuffer ? a : null;
          });
          const instances = o.isInstancedMesh
            ? batched
              ? Math.min(
                  o.count,
                  batch.count,
                  ...bindings.filter(Boolean).map((a) => a.count),
                )
              : o.count
            : g.isInstancedBufferGeometry
              ? Math.min(
                  g.instanceCount,
                  ...bindings.filter(Boolean).map((a) => a.count),
                )
              : o.count===undefined ? 1 : Math.min(Math.max(0,o.count),
                  ...bindings.filter(Boolean).map(a=>a.count*(a.meshPerAttribute ?? a.data?.meshPerAttribute ?? 1)));
          if (!Number.isSafeInteger(instances) || instances < 0)
            throw Error("Invalid instance count");
          if (m.isLineDashedMaterial) {
            d[96] = m.scale;
            d[97] = m.dashSize;
            d[98] = m.gapSize;
            d[108] = m.dashOffset ?? 0;
          }
          if (m.isSpriteMaterial) {
            d[108] = m.rotation;
            d[109] = o.center?.x ?? .5;
            d[110] = o.center?.y ?? .5;
            d[111] = +m.sizeAttenuation;
          }
          d[63] = +m.vertexColors + (this._linear() ? 2 : 0);
          d[72] = m.alphaTest;
          if (m.isPointsMaterial) {
            d[75] = m.size ?? 1;
            d[99] = m.sizeAttenuation ? this.height*.5 : 0;
            d[100] = this.ratio;
          } else d[75] = (m.size ?? 1) * this.ratio;
          const draws = together ? Math.min(1, instances) : instances,
            copies = together ? instances : 1,
            apart = o.isInstancedMesh && !batched;
          const bones = morph?.skeleton && this._map(morph.skeleton.boneTexture);
          const atlas = morph?.atlas && this._map(morph.atlas.texture);
          const weights = morph?.weights && this._map(morph.weights);
          const watch=queries && owner.occlusionTest && draws>0;
          if (watch) queries.begin(owner);
          d[105] = o._batchFirst ?? 0;
          for (let i = 0; i < draws; i++) {
            // Preserve the logical instance when a shader needs separate draws.
            d[104] = i;
            d[101] = d[102] = d[103] = 1;
            if (morph) {
              backend.morph(atlas, weights, bones);
              if (weights && apart) {
                morph.uniforms.morphInstance.value = i;
                backend.uniforms(program, values, camera, this, cascades?.uniforms, morph.uniforms, clip);
              }
            }
            if (!together)
              bindings.forEach((a, slot) => {
                if (a) backend.instanceValue(slot, a, i);
              });
            if (apart) {
              o.getMatrixAt(i, matrix);
              backend.placeCopy(level, item, matrix.elements);
              // The lights that were here have already been handed over.
              d.set(matrix.elements, 128);
              d.set(o.matrixWorld.elements, 144);
            }
            // A colour graph replaces the material colour but not instance tint.
            if (m.colorNode) tint.setScalar(1);
            else tint.copy(m.color);
            if (apart && o.instanceColor) {
              o.getColorAt(i, instanceTint);
              instanceTint.toArray(d, 101);
              tint.multiply(instanceTint);
            }
            tint.toArray(d, 48);
            for (let pass = both ? 1 : 0; pass >= 0; --pass) {
              backend.draw(
                program,
                mesh.id,
                texture,
                d,
                pass ? rear : flags,
                mode,
                first,
                size,
                copies,
                batched ? batch.id : 0,
                level,
                apart ? -1 : item,
                m,
                mask,
                this._mrt && this.target && !scene.shadowView ? this : null,
              );
              stats.calls++;
              if (mode === 0) stats.triangles += (size / 3) * copies;
            }
          }
          if (watch) queries.end();
          backend.drawn?.();
          if (nodeUpdates?.length) this.nodeFrame.after(nodeUpdates);
          hook(o, after, g, m, group);
        };
        const override = !scene.shadowView && this._renderObjectFunction;
        if (!override && hasBundles && !queries) {
          // Keep normal sorting, including transparent draws between two
          // parts of a bundle. Replaying must never reorder those draws.
          let active=null;
          const parts=new Map();
          try {
            for (const entry of ordered) {
              const bundle=entry.bundle ?? null;
              if (bundle!==active) {
                if (active) backend.finishBundle();
                if (bundle) {
                  const part=parts.get(bundle) ?? 0;
                  parts.set(bundle,part+1);
                  backend.beginBundle(bundle,part);
                }
                active=bundle;
              }
              submit(entry);
            }
          } finally { if (active) backend.finishBundle(); }
        } else if (!override) {
          for (const entry of ordered) submit(entry);
        } else {
          const previous = this._submitObject;
          let current;
          this._submitObject = (o,s,c,g,m,group,lightsNode,clip) => {
            const entry = o === current.o ? current : ordered.find(e=>e.o===o);
            if (!entry || s!==scene || c!==camera)
              throw Error("renderObject must use an object and view from the current render pass");
            submit({...entry,m,group,clip:m===entry.m ? clip ?? entry.clip : clipping.planes(o,m)},g);
          };
          try {
            for (const entry of ordered) {
              current = entry;
              const {o,m,group,clip} = entry;
              override.call(this,o,scene,camera,entry.geometry ?? o.geometry,m,group,activeLights,clip,null);
            }
          } finally {
            this._submitObject = previous;
          }
        }
        if (this.target && !this.mipmapLevel && this.target!==this._cubeCapture)
          this.updateRenderTargetMipmap(this.target);
      } finally {
        depth--;
        this._currentRenderContext=previousContext;
        try { queries?.finish(); } finally { backend.end(); }
      }
      if (scene.isScene) scene.onAfterRender(this,scene,camera);
      if (pipelineCallbacks) for (const event of pipelineCallbacks)
        if (event.eventType === "afterRenderPipeline") event.callback();
    }
  };
}
// What Three's WebGPU renderer adds to the one above.
export const webgpu = (Base) =>
  class extends Base {
    constructor(opts) {
      super(opts);
      this.isRenderer=true;
      this.isWebGLRenderer=false;
      this.depth=opts.depth ?? true;
      this.stencil=!!opts.stencil;
      this.logarithmicDepthBuffer=!!opts.logarithmicDepthBuffer;
      this._outputBufferType=opts.outputBufferType ?? HalfFloatType;
      this.info.frame=0;
      Object.assign(this.info.render,{frameCalls:0,timestamp:0});
      this.info.compute={calls:0,frameCalls:0,timestamp:0};
      Object.assign(this.info.memory,{readbackBuffers:0,readbackBuffersSize:0});
    }
    get highPrecision() {
      const c=this.contextNode.value;
      return c.modelViewMatrix===highpModelViewMatrix &&
        c.modelNormalViewMatrix===highpModelNormalViewMatrix;
    }
    set highPrecision(value) {
      if ((value===true)===this.highPrecision) return;
      const c=this.contextNode.value;
      if (value===true) {
        c.modelViewMatrix=highpModelViewMatrix;
        c.modelNormalViewMatrix=highpModelNormalViewMatrix;
      } else {
        delete c.modelViewMatrix;
        delete c.modelNormalViewMatrix;
      }
      this.contextNode.needsUpdate=true;
    }
    async _initBackend() {
      try {
        await this.backend.init(this);
      } catch (error) {
        if (this.disposed || !this._getFallback) throw error;
        const next=this._getFallback(error);
        if (!next) throw error;
        await this.backend.dispose();
        next.domElement=this.domElement;
        this.backend=next;
        this.program=materialPrograms(next);
        this.capabilities.isWebGL2=!!next.isWebGLBackend;
        await next.init(this);
      }
      if (this.disposed) throw Error("Renderer is disposed");
      this._applyViewport();
      this._initialized=true;
      return this;
    }
    async init() {
      if (this.disposed) throw Error("Renderer is disposed");
      return this._initializing ??= this._initBackend().catch(error=>{
        this._initializing=null;
        throw error;
      });
    }
    get initialized() { return !!this._initialized && !this.disposed; }
    hasInitialized() { return this.initialized; }
    getMaxAnisotropy() { return this.backend.capabilities.getMaxAnisotropy(); }
    getOutputBufferType() { return this._outputBufferType; }
    getColorBufferType() { return this.getOutputBufferType(); }
    get samples() { return this._defaultSamples; }
    get currentToneMapping() { return this.isOutputTarget ? this.toneMapping : NoToneMapping; }
    get currentColorSpace() { return this.isOutputTarget ? this.outputColorSpace : ColorManagement.workingColorSpace; }
    get needsFrameBufferTarget() {
      return this.currentToneMapping!==NoToneMapping || this.currentColorSpace!==ColorManagement.workingColorSpace;
    }
    async initTextureAsync(t) { await this.init(); return this.initTexture(t); }
    async clearAsync(...args) { await this.init(); this.clear(...args); }
    async clearColorAsync() { await this.clearAsync(true,false,false); }
    async clearDepthAsync() { await this.clearAsync(false,true,false); }
    async clearStencilAsync() { await this.clearAsync(false,false,true); }
    hasCompatibility(name) {
      if (!this.initialized) throw Error("Call init() before querying backend compatibility");
      return this.backend.hasCompatibility(name);
    }
    hasFeature(name) { return this.backend.hasFeature(name); }
    async hasFeatureAsync(name) { await this.init(); return this.hasFeature(name); }
    async resolveTimestampsAsync(type="render") {
      await this.init();
      return this.backend.resolveTimestampsAsync(type);
    }
    compute(nodes, size) {
      if (!this.hasInitialized()) return this.computeAsync(nodes, size);
      if (!this.backend.compute) throw Error("Compute requires a WebGPU device");
      const list=Array.isArray(nodes) ? nodes : [nodes];
      if (!list.length || list.some(node=>!node?.isComputeNode))
        throw TypeError("Expected one or more ComputeNodes");
      if (size!=null && list.some(node=>node.count!=null || node.dispatchSize!=null))
        throw Error("An explicit dispatch size requires computeKernel() without a fixed count");
      const previous = this._enterFrame();
      const inspector = this.inspector;
      try {
        if (!this.backend.trackTimestamp && inspector.beginCompute === InspectorBase.prototype.beginCompute &&
            inspector.finishCompute === InspectorBase.prototype.finishCompute)
          return this.backend.compute(this,nodes,size);
        const ids = Array.isArray(nodes) ? nodes.map(n=>n.id).join(",") : nodes.id;
        const uid = "c:"+this.info.compute.frameCalls+":"+ids+":f"+this.nodeFrame.frameId;
        const timing=this.backend._time("compute",nodes,uid);
        try {
          inspector.beginCompute(uid,nodes);
          try { this.backend.compute(this,nodes,size); }
          finally { inspector.finishCompute(uid); }
        } finally { timing?.end(); }
      }
      finally { this._leaveFrame(previous); }
    }
    async compileComputeAsync(nodes) {
      await this.init();
      if (!this.backend.compileCompute) throw Error("Compute requires WebGPU or Metal");
      this.backend.compileCompute(this,nodes);
    }
    async computeAsync(nodes, size) {
      await this.init();
      this.compute(nodes, size);
    }
    async getArrayBufferAsync(attribute, target, offset, count) {
      await this.init();
      if (!this.backend.getArrayBufferAsync) throw Error("Storage readback requires a WebGPU device");
      return this.backend.getArrayBufferAsync(attribute, target, offset, count,this.info.memory);
    }
    async waitForGPU() {
      await this.init();
      await this.backend.waitForGPU?.();
    }
    async renderAsync(scene, camera) {
      await this.init();
      this.render(scene, camera);
    }
    readRenderTargetPixels() {
      throw Error("Use readRenderTargetPixelsAsync with WebGPURenderer");
    }
    // Rows come back top first, counted from the top, as Three's WebGPU
    // renderer returns them. The engine gives them bottom first.
    async readRenderTargetPixelsAsync(target, x, y, width, height, index=0, face, level) {
      const up = await this._readTarget(target,x,y,width,height,face,index,level,true),
        row = 4 * width,
        out = new up.constructor(up.length);
      for (let i = 0; i < height; i++)
        out.set(up.subarray(row * i, row * (i + 1)), row * (height - 1 - i));
      return out;
    }
  };

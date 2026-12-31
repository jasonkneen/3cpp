// Hands the renderer's work to the C++ engine: cpp/web.cpp or cpp/webgpu.cpp in
// a browser and cpp/metal.hpp in the Mac app, which take the same calls.
import { textureRegions } from "./texture-regions.js";
import { writeRaster } from "./raster.js";
import { submitBlocks } from "./compressed.js";
import { FloatType, HalfFloatType, RedFormat, RGFormat, RGBFormat } from "./constants.js";
import { open } from "#engine";
import {
  MirroredRepeatWrapping,
  NearestFilter,
  NearestMipmapNearestFilter,
  NearestMipmapLinearFilter,
  LinearMipmapNearestFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
} from "./core.js";
import { drawFloats } from "./materials.js";
import { native } from "./native.js";
// Where each part of a draw sits, in words. It matches Call in cpp/web.cpp.
const at = {
  program: 256,
  sun: 266,
  local: 267,
  probe: 268,
  radiance: 270,
  textures: 274,
  raster: 306,
  values: 324,
};
// What a target can hold, in the order cpp/web.cpp lists them.
const formats = [
  "rgba8unorm",
  "rgba16float",
  "rg11b10ufloat",
  "depth24plus",
  "depth32float",
  "rgba32float",
  "depth24plus-stencil8",
];
const KEEP = 0xffffffff,
  NOTHING = 0xfffffffe;
// Matches Sampling in cpp/api.hpp.
// Mips tells dataTexture its author is about to overwrite more levels with
// dataTextureLevel; GenerateMips tells it to build them itself instead
// (generateMipmaps with no author-supplied levels).
export const Mips = 32,
  MipNearest = 64,
  MipLinear = 128,
  GenerateMips = 256;
// minFilter's mipmap half, independent of NearMin's base texel choice below
// - three's six minFilter values are these two crossed with each other.
const mipBits = {
  [NearestMipmapNearestFilter]: MipNearest,
  [LinearMipmapNearestFilter]: MipNearest,
  [NearestMipmapLinearFilter]: MipLinear,
  [LinearMipmapLinearFilter]: MipLinear,
};
export const sampling = (t) =>
  (t?.minFilter === NearestFilter ||
  t?.minFilter === NearestMipmapNearestFilter ||
  t?.minFilter === NearestMipmapLinearFilter
    ? 1
    : 0) |
  (mipBits[t?.minFilter] ?? 0) |
  (t?.magFilter === NearestFilter ? 2 : 0) |
  (t?.wrapS === RepeatWrapping ? 4 : 0) |
  (t?.wrapT === RepeatWrapping ? 8 : 0) |
  (t?.wrapR === RepeatWrapping ? 16 : 0) |
  (t?.wrapS === MirroredRepeatWrapping ? 512 : 0) |
  (t?.wrapT === MirroredRepeatWrapping ? 1024 : 0) |
  (t?.wrapR === MirroredRepeatWrapping ? 2048 : 0) |
  ((Math.min(16, Math.max(1,Math.floor(t?.anisotropy || 1)))-1)<<13) |
  (t?.isDataArrayTexture || t?.isArrayTexture || t?.isCompressedArrayTexture ? 4096 : 0);
// Reverses a data texture's rows so row 0 of the GPU upload is the image's
// bottom row, the convention flipY: true asks for (see dataTexture() below).
function flipRows(data, w, h, channels) {
  const row = w * channels,
    out = new data.constructor(data.length);
  for (let y = 0; y < h; y++)
    out.set(data.subarray(y * row, (y + 1) * row), (h - 1 - y) * row);
  return out;
}
// Write to a float or integer view of the same 32-bit uniform slots.
function flatten(v, out, offset, size) {
  if (typeof v === "number" || typeof v === "boolean") {
    out[offset] = v;
    return;
  }
  v = v.elements ?? v.toArray?.() ?? v;
  if (typeof v[0] === "object")
    v = Array.from(v).flatMap((x) => x.elements ?? x.toArray());
  for (let i = 0, n = Math.min(size, v.length); i < n; i++)
    out[offset + i] = v[i];
}
export const connect = (canvas, opts) =>
  drive(native, open(canvas, opts), canvas);
// `adopt` gives a texture made elsewhere to the engine.
export function drive(engine, { id, alpha, adopt, storageId, device }, canvas) {
  const { wasm, heap, copy, run, scratch, scene } = engine,
    extras = new Map(),
    programs = new Map(),
    images = new Map(),
    adopted = new WeakMap(),
    call = scratch(),
    pass = scratch();
  let adoptedSerial = 0x80000000,
    widest = 0,
    block = {},
    // What the engine has been told about this pass.
    eye = false,
    sun = null,
    local = null;
  const use = () => {
    wasm._activate(id);
    // The Mac app has no page to tell it the canvas changed size.
    wasm._resize?.(canvas.width, canvas.height);
  };
  const clearPass = () => {
    eye = false;
    sun = local = null;
  };
  const clearValues=new Float32Array(8*4);
  function clearFrame(renderer,color,depth,stencil,r,g,b,a,depthValue,stencilValue,sceneClear=false) {
    const textures=color && renderer?.getRenderTarget()?.textures;
    const active=textures && renderer.getMRT();
    const mrt=sceneClear && active;
    let colors=0;
    // Explicit clears ignore the scene's per-output overrides. Classic GL
    // broadcasts to all draw buffers. The node renderer reserves the scene
    // background for the primary attachment, including during a clear().
    if (textures && (mrt || (textures.length>1 && (active || !renderer.isWebGLRenderer)))) {
      // An unnamed extra attachment has no scene background. Explicit
      // attachment colors are linear values with independent alpha.
      for (let i=0; i<textures.length; ++i) {
        const value=mrt && mrt.getClearColor(textures[i].name);
        clearValues[4*i]=value?.r ?? (i ? 0 : r);
        clearValues[4*i+1]=value?.g ?? (i ? 0 : g);
        clearValues[4*i+2]=value?.b ?? (i ? 0 : b);
        clearValues[4*i+3]=value?.a ?? (i ? 1 : a);
      }
      colors=pass.put(clearValues);
    }
    wasm._clearFrame(color,depth,stencil,r,g,b,a,depthValue,stencilValue,colors);
  }
  // The next draw, built up in the engine's memory.
  function next() {
    const p = call.reserve((at.values + widest) * 4) >> 2;
    return { p, ...heap() };
  }
  const clearCall = () => {
    const { p, u32, f32 } = next();
    u32[p + at.sun] = u32[p + at.local] = 0;
    f32.fill(0, p + at.probe, p + at.textures);
    u32.fill(KEEP, p + at.textures, p + at.raster);
  };
  clearCall();
  const setTexture = (unit, texture) => {
    if (unit >= 32) throw RangeError("Texture unit exceeds draw capacity");
    const { p, u32 } = next();
    u32[p + at.textures + unit] = texture ?? NOTHING;
  };
  // Engine textures go by number. A foreign one is given a number of its own.
  function textureId(t) {
    if (typeof t !== "object") return t;
    let known = adopted.get(t);
    if (known === undefined) {
      known = adoptedSerial++;
      adopted.set(t, known);
      wasm._adoptTexture(known, adopt(t), false);
    }
    return known;
  }
  const handle = (id) => wasm.GL.textures[wasm._textureName(id)];
  // Emscripten only needs a name for the duration of the GL call. VAOs
  // retain the browser buffer, and its lifetime belongs to BackendBuffers.
  let borrowed;
  function borrow(buffer,use) {
    borrowed ??= wasm.GL.getNewId(wasm.GL.buffers);
    wasm.GL.buffers[borrowed]=buffer;
    try { return use(borrowed); }
    finally { wasm.GL.buffers[borrowed]=null; }
  }
  const batches = new WeakMap();
  let batchSerial = 0,
    disposed = false;
  const dropCopies = (batch) => {
    if (disposed) return;
    use();
    wasm._dropCopies(batch);
  };
  // Many games drop an InstancedMesh without disposing it.
  const lost = new FinalizationRegistry(dropCopies);
  return {
    ...scene,
    textureHandle: wasm.GL && handle,
    _feedbackTexture(t) {
      use();
      const a=t.pboAttribute,record=this._buffers.get(a);
      if (record.version!==a.version) this.updateAttribute(a);
      const {width,height}=t.image;
      const version=record.id+"/"+record.version+"/"+record.feedbackVersion;
      return this.renderer._resource(t,"data",version,(id,old)=>{
        if (!old) wasm._dataTexture(id,width,height,0,a.itemSize,t.pboKind,0,sampling(t));
        if (!borrow(record.bufferGPU,name=>wasm._uploadStorageTexels(id,name,width,a.count,a.itemSize,t.pboKind)))
          throw Error("Cannot bind WebGL storage texels");
      }).id;
    },
    gpuTextureHandle: device && (id=>wasm.WebGPU.getJsObject(wasm._textureName(id))),
    programHandle: wasm.GL && ((id) => wasm.GL.programs[wasm._programName(id)]),
    maxTextureSize: wasm.GL ? undefined : 16384,
    maxAnisotropy: wasm.GL ? undefined : 16,
    forget() {
      wasm._forget();
      clearPass();
    },
    lights(data) {
      if (!data.length) return;
      use();
      wasm._lights(pass.put(data), data.byteLength);
    },
    uploadPlanes: (...args) => run("uploadPlanes", args),
    // run()'s own in/outs split is output-only (allocate uninitialized,
    // copy out): the write/read (frame, texture) pair is read AND written
    // by composePasses, so it gets its own call that seeds them first.
    // passes.hpp has no notion of "current context" of its own, so id (this
    // renderer's own) is passed through as the key it caches its meshes and
    // programs by; without it, a second renderer's first composePasses call
    // would find the first renderer's cache already "ready" and skip setup.
    composePasses(records, count, start, width, height, wf, wt, rf, rt) {
      use();
      const recPtr = copy(records),
        p = wasm._malloc(16);
      if (!p) throw new RangeError("3cpp is out of memory");
      try {
        const at = p >>> 2,
          seed = heap().u32;
        seed[at] = wf;
        seed[at + 1] = wt;
        seed[at + 2] = rf;
        seed[at + 3] = rt;
        const index = wasm._composePasses(
          id,
          recPtr,
          count,
          start,
          width,
          height,
          p,
          p + 4,
          p + 8,
          p + 12,
        );
        const out = heap().u32; // re-read: a malloc above may have grown memory
        return {
          index,
          writeFrame: out[at],
          writeTexture: out[at + 1],
          readFrame: out[at + 2],
          readTexture: out[at + 3],
        };
      } finally {
        wasm._free(recPtr);
        wasm._free(p);
      }
    },
    createBloom: (w, h) => (use(), wasm._createBloom(w, h)),
    resizeBloom: (id, w, h) => (use(), wasm._resizeBloom(id, w, h)),
    dropBloom: (id) => (use(), wasm._dropBloom(id)),
    createSmaa: (w, h) => (use(), wasm._createSmaa(w, h)),
    resizeSmaa: (id, w, h) => (use(), wasm._resizeSmaa(id, w, h)),
    dropSmaa: (id) => (use(), wasm._dropSmaa(id)),
    name: wasm.name ?? "WebAssembly / WebGL 2",
    activate() {
      use();
    },
    useCanvas(element) {
      canvas=element;
      clearPass();
      use();
    },
    // Use the engine texture registry so material draws can sample the attachment.
    compileProbe() {
      use();
      if (!wasm._compileProbe()) throw Error("Probe shader compilation failed");
    },
    filterProbe(src, dst, size, levels, blur=0, flipX=false) {
      use();
      if (!wasm._filterProbe(src, dst, size, levels, blur, +flipX))
        throw Error("Probe filtering failed");
    },
    // cpp/environment.hpp's GPU atlas filter for an equirectangular source,
    // drawn through this same engine instance (run() marshals the info out
    // - it must stay the last arg, since run() treats the last `outs` of
    // them as results). atlas/scratch need both their frame id (to draw
    // into) and their texture/color id (to sample from) - two id spaces.
    radianceFilter(
      src,
      atlasFrame,
      atlasColor,
      scratchFrame,
      scratchColor,
      cube,
      firstUse,
      info,
    ) {
      use();
      return run(
        "radianceFilter",
        [
          src,
          atlasFrame,
          atlasColor,
          scratchFrame,
          scratchColor,
          cube,
          firstUse,
          info,
        ],
        1,
      );
    },
    // Same as radianceFilter, but src is a cube texture (fromCubemap/
    // fromScene's probe, or a scene.environment/envMap that is a plain
    // CubeTexture) - cpp/environment.hpp radianceFilterCube. `blur` is
    // fromScene's background blur (sigma, in radians; 0 skips it).
    radianceFilterCube(
      src,
      atlasFrame,
      atlasColor,
      scratchFrame,
      scratchColor,
      cube,
      firstUse,
      blur,
      info,
    ) {
      use();
      return run(
        "radianceFilterCube",
        [
          src,
          atlasFrame,
          atlasColor,
          scratchFrame,
          scratchColor,
          cube,
          firstUse,
          blur,
          info,
        ],
        1,
      );
    },
    shadow(key, shadow, texture, world) {
      if (texture == null) return;
      const { p, u32 } = next();
      u32[p + at.sun] = 1;
      if (sun === shadow) return;
      sun = shadow;
      const data = new Float32Array(20);
      data.set([
        shadow.intensity,
        shadow.bias ?? 0,
        shadow.normalBias ?? 0,
        shadow.radius ?? 1,
      ]);
      data.set(shadow._clipMatrix.clone().multiply(world).elements, 4);
      wasm._setSun(pass.put(data), texture);
    },
    copyImage(src,dst,region) {
      use();
      if (!wasm._copyImage(src,dst,pass.put(region)))
        throw Error("Texture copy requires compatible GPU images and mip levels");
    },
    copyFramebuffer(id,x,y,w,h,t,offsetY) {
      use();
      const how = sampling(t) | (t.generateMipmaps ? GenerateMips : 0);
      if (!wasm._copyFramebuffer(id,x,y,w,h,t.image.width,t.image.height,how,!!t.isDepthTexture,offsetY))
        throw Error("Cannot copy this framebuffer attachment");
    },
    backdrop(renderer) {
      const { target } = renderer;
      wasm._backdrop(!!target && target !== renderer._outputTarget, alpha);
    },
    // Shadow tables are sent once for each frame's atlas.
    localShadows(key, state, receive, resolve) {
      if (!state || !receive) return;
      const { p, u32 } = next();
      u32[p + at.local] = 1;
      if (local === state) return;
      local = state;
      const { tile, range, filter, matrix, axes } = state;
      const data = new Float32Array(278);
      data.set(tile);
      data.set(range, 32);
      data.set(filter, 64);
      data.set(matrix, 96);
      data.set(axes, 224);
      wasm._setLocal(pass.put(data), resolve(state.texture));
    },
    // The filtered environment atlas a physical material is lit by.
    radiance(key, texture, info) {
      const { p, f32 } = next();
      f32.set(info, p + at.radiance);
      setTexture(11, texture);
    },
    environment(key, texture, levels, intensity) {
      const { p, f32 } = next();
      f32[p + at.probe] = levels;
      f32[p + at.probe + 1] = intensity;
      setTexture(15, texture);
    },
    attachment(i, w, h, format, texture, cube) {
      use();
      if (
        !wasm._attachment(
          i,
          w,
          h,
          formats.indexOf(format),
          cube,
          sampling(texture) | (texture.generateMipmaps ? GenerateMips : 0) |
            (texture.mipmaps?.length ? Mips : 0),
          texture.isData3DTexture || texture.isDataArrayTexture ? texture.image.depth : 0,
        )
      )
        throw Error("Floating point attachments unavailable");
    },
    makeTarget(i, color, depth, target, extra = [], level = 0) {
      use();
      const { width, height, depthBuffer, stencilBuffer, samples } = target;
      if (
        !wasm._makeTarget(
          i,
          color,
          depth,
          Math.max(1,width >> level),
          Math.max(1,height >> level),
          depthBuffer,
          stencilBuffer,
          samples,
          extra.length,
          extra.length ? pass.put(Uint32Array.from(extra)) : 0,
          level,
        )
      )
        throw Error("Incomplete framebuffer");
    },
    bindTarget(i, face) {
      use();
      wasm._bindTarget(i, face);
    },
    dropTarget(i) {
      use();
      wasm._dropTarget(i);
    },
    cubeMipmaps(i) {
      use();
      wasm._cubeMipmaps(i);
    },
    area(box, scissor, minDepth=0, maxDepth=1) {
      use();
      wasm._area(pass.put(Int32Array.from(box)), scissor, minDepth, maxDepth);
    },
    clear(color, depth, renderer, stencil, depthValue=renderer.getClearDepth(), stencilValue=renderer.getClearStencil()) {
      use();
      clearFrame(renderer,
        color,
        depth,
        stencil,
        ...renderer._clearValue(renderer._clearColor, renderer.getClearAlpha()).toArray(),
        renderer.getClearAlpha(),depthValue,stencilValue,
      );
      wasm._finish();
    },
    reset() {
      use();
      wasm._reset();
    },
    begin(w, h, r, g, b, a, renderer, mask, shadow) {
      use();
      clearPass();
      clearCall();
      renderer._applyViewport();
      if (mask !== 3 && (renderer.autoClear || renderer._background))
        clearFrame(shadow ? null : renderer,
          renderer.autoClearColor,
          renderer.autoClearDepth,
          renderer.autoClearStencil && !mask,
          r,
          g,
          b,
          a,
          shadow ? 1 : renderer.getClearDepth(),
          shadow ? 0 : renderer.getClearStencil(),true,
        );
    },
    upload(i, v, ix) {
      const va = copy(v),
        ib = copy(ix);
      wasm._upload(i, va, v.length / 11, ib, ix.length);
      wasm._free(va);
      wasm._free(ib);
    },
    // Upload DOM sources without getImageData or an intermediate WASM copy.
    imageTexture: (device || wasm.GL) && ((i,t,image,srgb) => {
      use();
      const width = image.videoWidth || image.displayWidth || image.naturalWidth || image.width;
      const height = image.videoHeight || image.displayHeight || image.naturalHeight || image.height;
      const how = sampling(t) | (t.generateMipmaps ? GenerateMips : 0);
      let item = images.get(i);
      if (device) {
        // Flush earlier readers before replacing their source.
        if (item) wasm._finish();
        const format = srgb ? "rgba8unorm-srgb" : "rgba8unorm";
        const levels = t.generateMipmaps ? 1+Math.floor(Math.log2(Math.max(width,height))) : 1;
        const key = [width,height,format,levels].join("/");
        if (item?.key !== key) {
          item?.dispose();
          const U = GPUTextureUsage;
          const gpu = device.createTexture({format,size:[width,height],mipLevelCount:levels,
            usage:U.COPY_SRC|U.COPY_DST|U.TEXTURE_BINDING|U.RENDER_ATTACHMENT});
          images.set(i,item = {key,gpu,dispose:()=>gpu.destroy()});
        }
        device.queue.copyExternalImageToTexture({source:image,flipY:!!t.flipY},
          {texture:item.gpu,premultipliedAlpha:!!t.premultiplyAlpha},[width,height]);
        wasm._adoptTexture(i,adopt(item.gpu),how);
      } else {
        const gl = canvas.getContext("webgl2");
        if (!item) {
          const gpu = gl.createTexture(), handle = adopt(gpu);
          wasm._adoptTexture(i,handle,false);
          images.set(i,item = {gpu,dispose:()=>{
            gl.deleteTexture(gpu);
            wasm.GL.textures[handle] = null;
          }});
        }
        gl.activeTexture(gl.TEXTURE0);
        const target = gl.TEXTURE_2D;
        gl.bindTexture(target,item.gpu);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,!!t.flipY);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,!!t.premultiplyAlpha);
        try {
          gl.texImage2D(target,0,srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,image);
          const wrap = flag => (how&flag) ? gl.REPEAT : (how&(flag<<7)) ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
          const nearest = how&1;
          gl.texParameteri(target,gl.TEXTURE_WRAP_S,wrap(4));
          gl.texParameteri(target,gl.TEXTURE_WRAP_T,wrap(8));
          gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,(how&2) ? gl.NEAREST : gl.LINEAR);
          const mip = t.generateMipmaps ? how&(MipNearest|MipLinear) : 0;
          gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,
            mip === MipLinear ? (nearest ? gl.NEAREST_MIPMAP_LINEAR : gl.LINEAR_MIPMAP_LINEAR) :
            mip === MipNearest ? (nearest ? gl.NEAREST_MIPMAP_NEAREST : gl.LINEAR_MIPMAP_NEAREST) :
            nearest ? gl.NEAREST : gl.LINEAR);
          const ext = gl.getExtension("EXT_texture_filter_anisotropic");
          if (ext) gl.texParameteri(target,ext.TEXTURE_MAX_ANISOTROPY_EXT,
            mip===MipLinear && !(how&3) ? Math.min(1+((how>>13)&15),
              gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1);
          if (t.generateMipmaps) gl.generateMipmap(target);
        } finally {
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
          wasm._forget();
        }
      }
    }),
    compressedTexture(i,t,srgb,previous) {
      use();
      return submitBlocks(wasm,copy,i,t,sampling(t),srgb,previous);
    },
    dataTexture(i, t, previous, srgb) {
      const { data, width: w, height: h, depth: d = 1 } = t.image;
      const layers = t.isData3DTexture || t.isDataArrayTexture ? d : 0;
      const channels = data ? data.length / (w * h * d) :
        t.format===RedFormat ? 1 : t.format===RGFormat ? 2 : t.format===RGBFormat ? 3 : 4;
      if (![1, 2, 3, 4].includes(channels))
        throw Error("Unsupported channel count " + channels);
      const kind = t.isPBOTexture ? t.pboKind : !data ? (t.type===HalfFloatType ? 1 : t.type===FloatType ? 2 : 0) :
        data instanceof Uint16Array ? 1 : data instanceof Float32Array ? 2 : 0;
      // An author-filtered environment or LUT keeps its own levels, the same
      // way texture() preserves a cutout mask's mips below: upload each one
      // and filter with mips instead of flattening it to the base level.
      // Three uploads the whole mipmaps array whenever it isn't empty,
      // whether or not mipmaps[0] is image.data's own array.
      const hasMips = t.mipmaps?.length > 1;
      const how = sampling(t) | (hasMips ? Mips : t.generateMipmaps ? GenerateMips : 0);
      const encoded = srgb && !layers && channels===4 && kind===0;
      const layout = [w,h,d,channels,kind,how,encoded,!!t.flipY].join("/");
      const flip = t.flipY && !layers;
      // Validate and merge all ranges before issuing the first write. An
      // initial upload, format change or authored mip chain needs a full copy.
      if (t.updateRanges?.length || t.layerUpdates?.size) {
        const regions = textureRegions(t,channels,d);
        if (layout===previous && !hasMips) {
          let remaining = regions.length;
          for (const region of regions) {
            const {x,y,w:width,h:height,layer,data} = region;
            const p = copy(flip && height>1 ? flipRows(data,width,height,channels) : data);
            try {
              wasm._dataTextureRegion(i,x,flip ? h-y-height : y,layer,width,height,channels,
                kind,p,--remaining ? 0 : how);
            } finally { wasm._free(p); }
          }
          t.clearLayerUpdates?.();
          t.clearUpdateRanges?.();
          return layout;
        }
      }
      // Keep the underlying allocation (and any bound views) when the
      // layout is unchanged. This also covers full edits with no range.
      if (data && !hasMips && layout===previous) {
        const plane=w*h*channels;
        for (let layer=0;layer<d;layer++) {
          const sub=data.subarray(layer*plane,(layer+1)*plane);
          const p=copy(flip ? flipRows(sub,w,h,channels) : sub);
          try { wasm._dataTextureRegion(i,0,0,layer,w,h,channels,kind,p,layer+1===d ? how : 0); }
          finally { wasm._free(p); }
        }
        return layout;
      }
      // Unlike the RGBA8 path (pixels() in renderer.js), uploading here skips
      // the canvas, so nothing else has honoured flipY yet - an HDR loader's
      // row-major decode (RGBELoader, EXRLoader, UltraHDRLoader) relies on it.
      const src = data && flip ? flipRows(data, w, h, channels) : data;
      const p = src ? copy(src) : 0;
      if (encoded) wasm._texture(i,w,h,p,true,how);
      else wasm._dataTexture(
        i,
        w,
        h,
        layers,
        channels,
        kind,
        p,
        how,
      );
      wasm._free(p);
      if (hasMips)
        t.mipmaps.slice(1).forEach(({ width, height, depth = 1, data }, level) => {
          const p = copy(data);
          if (encoded) wasm._textureLevel(i,level+1,width,height,p,true);
          else wasm._dataTextureLevel(
            i,
            level + 1,
            width,
            height,
            t.isDataArrayTexture ? d : t.isData3DTexture ? depth : 0,
            channels,
            kind,
            p,
          );
          wasm._free(p);
        });
      t.clearLayerUpdates?.();
      t.clearUpdateRanges?.();
      return layout;
    },
    texture(i, w, h, data, srgb, texture) {
      const p = copy(data);
      wasm._texture(i, w, h, p, srgb, sampling(texture));
      wasm._free(p);
      // Preserve authored coverage masks for cutout foliage at distance.
      if (texture?.image && texture.mipmaps?.[0] === texture.image)
        texture.mipmaps.slice(1).forEach(({ width, height, data }, level) => {
          const p = copy(data);
          wasm._textureLevel(i, level + 1, width, height, p, srgb);
          wasm._free(p);
        });
    },
    // CubeTextureLoader's six separate images (not the atlas a captured
    // reflection probe fills - that stays the filterProbe()/radiance() path).
    cubeTexture(i, faces, srgb, texture) {
      const size = faces[0].width;
      if (faces.some((f) => f.width !== size || f.height !== size))
        throw Error("CubeTexture faces must all be the same size");
      const how = sampling(texture) | (texture.generateMipmaps ? GenerateMips : 0);
      const data = faces[0].data, channels = data.length/(size*size);
      const kind = data instanceof Uint16Array ? 1 : data instanceof Float32Array ? 2 : 0;
      if (![1,2,3,4].includes(channels) || faces.some(f=>f.data.length!==data.length ||
          f.data.constructor!==data.constructor || f.data.BYTES_PER_ELEMENT!==(1<<kind)))
        throw TypeError("Expected six cube faces of the same pixel type and layout");
      faces.forEach(({ data }, face) => {
        const p = copy(data);
        try { wasm._cubeFace(i,face,size,channels,kind,p,srgb && !kind && channels>=3,how); }
        finally { wasm._free(p); }
      });
    },
    morph(atlas, weights, bones) {
      if (bones) setTexture(8, bones);
      if (atlas) setTexture(10, atlas);
      if (weights) setTexture(9, weights);
    },
    uniforms(key, values, camera, renderer, shared, morph, clip) {
      if (!eye) {
        eye = true;
        const world = camera.matrixWorld.elements;
        wasm._setEye(
          pass.put(
            Float32Array.of(
              ...camera.matrixWorldInverse.elements,
              world[12],
              world[13],
              world[14],
              +!!camera.isOrthographicCamera,
              renderer.toneMappingExposure ?? 1,
              2 / Math.log2(camera.far + 1),
            ),
          ),
        );
      }
      const { params, data, words } = programs.get(key);
      for (const { name, offset, size, whole } of params) {
        const v = clip?.[name]?.value ?? morph?.[name]?.value ?? shared?.[name]?.value ?? values[name]?.value;
        if (v != null) flatten(v, whole ? words : data, offset, size);
      }
    },
    bindStorage(attributes) {
      use();
      attributes.forEach((attribute,slot)=>{
        if (!storageId || !wasm._setStorageInput(slot,storageId(attribute)))
          throw Error("Unable to bind draw storage buffer "+slot);
      });
    },
    bindSamplers(key, uniforms, resolve) {
      programs.get(key).samplers.forEach(({ name, unit }) => {
        const value = uniforms[name]?.value;
        if (!value) {
          // Streaming textures start as null and can become available on
          // the next draw. Explicitly clear the previous material's binding.
          setTexture(unit, NOTHING);
          return;
        }
        setTexture(
          unit,
          textureId(
            value.isExternalTexture ? value.sourceTexture : resolve(value),
          ),
        );
      });
    },
    compile(id, vs, fs) {
      const a = wasm.stringToNewUTF8(vs),
        b = wasm.stringToNewUTF8(fs);
      try {
        if (!wasm._compileProgram(id, a, b))
          throw Error("3cpp shader compilation failed");
      } finally {
        wasm._free(a);
        wasm._free(b);
      }
      const samplers = [],
        params = [];
      for (const line of wasm
        .UTF8ToString(wasm._programInputs(id))
        .split("\n")) {
        const [name, offset, size, kind] = line.split(" ");
        if (size) params.push({ name, offset: +offset, size: +size, whole:kind === "i" });
        else if (name) {
          const unit = Number(offset);
          if (!Number.isInteger(unit) || unit >= 32)
            throw RangeError("Sampler unit out of range for " + name);
          samplers.push({ name, unit });
        }
      }
      const length = params.reduce((n, p) => Math.max(n, p.offset + p.size), 0);
      const data = new Float32Array(length);
      programs.set(id, {
        samplers,
        params,
        data, words:new Uint32Array(data.buffer),
      });
      if (length > widest) {
        widest = length;
        // Growing the buffer loses what it held.
        clearCall();
      }
    },
    // Uploads every copy's matrix and colour when they change. Returns nothing
    // if this mesh's copies have to be drawn one at a time.
    copies(o, mesh) {
      const { instanceMatrix: m, instanceColor: c } = o;
      const packed = (a, size) =>
        a.itemSize === size && !a.data && a.array instanceof Float32Array;
      // Copies use the last five of the sixteen attribute locations.
      if (
        !packed(m, 16) ||
        (c && !packed(c, 3)) ||
        extras.get(mesh)?.some((_, slot) => slot >= 7)
      )
        return;
      let batch = batches.get(o);
      if (!batch) {
        const made = (batch = { id: ++batchSerial });
        batches.set(o, made);
        lost.register(o, made.id, made);
        const free = () => {
          o.removeEventListener("dispose", free);
          batches.delete(o);
          lost.unregister(made);
          dropCopies(made.id);
        };
        o.addEventListener("dispose", free);
      }
      const state = [m.array, m.version, c?.array, c?.version];
      if (!batch.state || state.some((x, i) => x !== batch.state[i])) {
        const matrices = copy(m.array),
          colors = c ? copy(c.array) : 0;
        batch.mirrored = wasm._uploadCopies(
          batch.id,
          matrices,
          m.count,
          colors,
          c?.count ?? 0,
        );
        wasm._free(matrices);
        wasm._free(colors);
        batch.state = state;
        batch.count = Math.min(m.count, c?.count ?? Infinity);
      }
      return batch.mirrored === 2 ? undefined : batch;
    },
    draw(program, i, t, d, flags, mode, first, n, copies, batch, depth, item, material, mask, mrtRenderer) {
      const { p, u32, f32 } = next(),
        { words } = programs.get(program);
      if (d !== block.whole)
        block = { whole: d, head: d.subarray(0, drawFloats) };
      f32.set(block.head, p);
      const a = p + at.program;
      u32[a] = program;
      u32[a + 1] = i;
      u32[a + 2] = flags;
      u32[a + 3] = mode;
      u32[a + 4] = first;
      u32[a + 5] = n;
      u32[a + 6] = copies;
      u32[a + 7] = batch;
      u32[a + 8] = depth;
      u32[a + 9] = item;
      u32[p + at.textures] = textureId(t);
      writeRaster(material,flags,u32,f32,p+at.raster,mask,mrtRenderer);
      u32.set(words, p + at.values);
      wasm._draw(p << 2);
    },
    beginOcclusion(key,index,count) {
      use();
      wasm._beginOcclusion(key,index,count);
    },
    endOcclusion() { wasm._endOcclusion(); },
    resolveOcclusion(key,count) {
      use();
      wasm._resolveOcclusion(key,count);
    },
    pollOcclusion(key,values) {
      use();
      return run("pollOcclusion",[key,values.length,values],1);
    },
    // Clears what the last object asked for, ready for the next one.
    drawn: clearCall,
    end() {
      wasm._finish();
      clearPass();
    },
    // Instanced values step once per copy, or are set by instanceValue when
    // the copies are drawn one at a time.
    attribute(mesh, slot, a, together) {
      const list = extras.get(mesh) ?? [];
      const version = a.data?.version ?? a.version;
      const instanced=!!a.isInstancedBufferAttribute || !!a.data?.isInstancedInterleavedBuffer;
      const single = instanced && !together;
      const data=wasm.GL && this._buffers?.get(a);
      if (data?.feedbackVersion) {
        if (single || !(a.array instanceof Float32Array))
          throw Error("Storage vertex streams require a floating-point attribute");
        if (data.version!==version) this.updateAttribute(a);
        if (list[slot]?.storage!==data.bufferGPU) {
          if (!borrow(data.bufferGPU,name=>wasm._bindFeedbackStream(mesh,slot,name,a.itemSize,
            instanced ? a.meshPerAttribute ?? 1 : 0))) throw Error("Invalid feedback stream");
          list[slot]={storage:data.bufferGPU};
          extras.set(mesh,list);
        }
        return;
      }
      if (storageId && (a.isStorageBufferAttribute || a.isStorageInstancedBufferAttribute)) {
        if (single || (a.meshPerAttribute ?? 1) !== 1 || !(a.array instanceof Float32Array))
          throw Error("Storage vertex streams require a float attribute with one value per vertex or instance");
        const id = storageId(a);
        if (list[slot]?.storage !== id &&
            !wasm._storageStream(mesh, slot, id, a.itemSize, a.count, !!a.isInstancedBufferAttribute))
          throw Error("Invalid storage vertex stream " + slot);
        list[slot] = {storage:id};
        extras.set(mesh,list);
        return;
      }
      if (
        list[slot]?.a === a &&
        list[slot].version === version &&
        list[slot].single === single
      )
        return;
      const array = single
        ? null
        : a.array instanceof Float32Array && !a.data
          ? a.array
          : Float32Array.from({ length: a.count * a.itemSize }, (_, i) =>
              a.getComponent(Math.floor(i / a.itemSize), i % a.itemSize),
            );
      const ptr = array ? copy(array) : 0;
      try {
        const divisor = instanced
          ? (a.meshPerAttribute ?? a.data?.meshPerAttribute ?? 1)
          : 0;
        if (!wasm._attribute(mesh, slot, a.itemSize, ptr, a.count, divisor))
          throw Error("Invalid shader attribute slot " + slot);
      } finally {
        if (ptr) wasm._free(ptr);
      }
      list[slot] = { a, version, single };
      extras.set(mesh, list);
    },
    instanceValue(slot, a, i) {
      const idx = Math.floor(i / (a.meshPerAttribute ?? a.data?.meshPerAttribute ?? 1));
      wasm._constant(
        slot,
        a.getX(idx),
        a.itemSize > 1 ? a.getY(idx) : 0,
        a.itemSize > 2 ? a.getZ(idx) : 0,
        a.itemSize > 3 ? a.getW(idx) : 1,
      );
    },
    // Rows come bottom first, as WebGL gives them.
    read(x, y, w, h, kind=0) {
      use();
      const out = new (kind===2 ? Float32Array : kind ? Uint16Array : Uint8Array)(w * h * 4);
      if (!run("readPixels", [x, y, w, h, kind, out], 1))
        throw Error("Cannot read those pixels");
      return out;
    },
    release(i, texture) {
      if (!texture) extras.delete(i);
      use();
      wasm._release(i, texture);
      if (texture && images.has(i)) {
        images.get(i).dispose();
        images.delete(i);
      }
    },
    dispose() {
      disposed = true;
      call.free();
      pass.free();
      wasm._destroy(id);
    },
  };
}

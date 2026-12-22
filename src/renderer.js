import {
  ShaderMaterial,
  ShaderLib,
  WebGLRenderTarget,
  DepthTexture,
} from "./resources.js";
import { Vector4 } from "./spatial.js";
import {
  AdditiveBlending,
  EquirectangularReflectionMapping,
  HalfFloatType,
  FloatType,
  UnsignedIntType,
  RGBFormat,
  UnsignedInt101111Type,
} from "./constants.js";
import {
  AllCopies,
  OneCopy,
  Plain,
  drawFloats,
  materialPrograms,
} from "./materials.js";
import { radiance } from "./environment.js";
import { BufferAttribute } from "./geometry.js";

// Objects on their way to the engine, 24 numbers each: a world matrix, a
// bounding sphere and how a sprite faces the camera. See Item in cpp/scene.hpp.
let records = new Float64Array(24 * 64),
  placements = new Float64Array(2 * 64),
  keys = new Float64Array(4 * 64);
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
  if (culled) {
    const bounds = o.isInstancedMesh ? o : o.geometry;
    if (!bounds.boundingSphere) bounds.computeBoundingSphere();
    const { center, radius } = bounds.boundingSphere;
    records[at + 16] = center.x;
    records[at + 17] = center.y;
    records[at + 18] = center.z;
    records[at + 19] = radius;
  } else records[at + 19] = -1;
  if (o.isSprite) {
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
  BoxGeometry,
  Matrix4,
  Matrix3,
  Vector3,
  Vector2,
  DoubleSide,
  BackSide,
  SRGBColorSpace,
  RGBAFormat,
  UnsignedByteType,
} from "./core.js";

// Moves packed vertices to their skinned pose, for a backend that does not
// skin while uploading.
function pose(vertices, g, palette) {
  const { skinIndex, skinWeight } = g.attributes;
  if (skinIndex?.itemSize !== 4 || skinWeight?.itemSize !== 4)
    throw Error("Invalid joint data");
  for (let i = 0, at = 0; i < skinIndex.count; i++, at += 11) {
    const out = [0, 0, 0, 0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const weight = skinWeight.getComponent(i, k);
      if (!weight) continue;
      const m = skinIndex.getComponent(i, k) * 16;
      if (m >= palette.length) throw RangeError("Invalid joint index");
      for (let j = 0; j < 3; j++) {
        out[j] +=
          weight *
          (palette[m + j] * vertices[at] +
            palette[m + 4 + j] * vertices[at + 1] +
            palette[m + 8 + j] * vertices[at + 2] +
            palette[m + 12 + j]);
        out[3 + j] +=
          weight *
          (palette[m + j] * vertices[at + 3] +
            palette[m + 4 + j] * vertices[at + 4] +
            palette[m + 8 + j] * vertices[at + 5]);
      }
    }
    vertices.set(out, at);
  }
}
function pack(g, wire, loop) {
  const { position: p, normal: n, color: c, uv } = g.attributes;
  if (!p) throw Error("Missing position attribute");
  const vertices = new Float32Array(p.count * 11);
  for (let i = 0; i < p.count; i++) {
    vertices.set(
      [
        p.getX(i),
        p.getY(i),
        p.getZ(i),
        n?.getX(i) ?? 0,
        n?.getY(i) ?? 0,
        n?.getZ(i) ?? 1,
        c?.getX(i) ?? 1,
        c?.getY(i) ?? 1,
        c?.getZ(i) ?? 1,
        g.attributes.lineDistance?.getX(i) ?? uv?.getX(i) ?? 0,
        uv?.getY(i) ?? 0,
      ],
      11 * i,
    );
  }
  const a = g.index
    ? Uint32Array.from(g.index.array)
    : Uint32Array.from({ length: p.count }, (_, i) => i);
  for (const j of a)
    if (j >= p.count) throw RangeError("Index outside vertex array");
  if (wire) {
    const lines = new Uint32Array(Math.floor(a.length / 3) * 6);
    for (let i = 0; i + 2 < a.length; i += 3)
      lines.set([a[i], a[i + 1], a[i + 1], a[i + 2], a[i + 2], a[i]], 2 * i);
    return [vertices, lines];
  }
  return [vertices, loop ? new Uint32Array([...a, a[0]]) : a];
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

export function makeRenderer(connect) {
  return class WebGLRenderer {
    constructor(opts = {}) {
      this.domElement = opts.canvas ?? document.createElement("canvas");
      this.backend = connect(this.domElement, opts);
      this.isWebGLRenderer = true;
      const properties = new WeakMap();
      this.properties = {
        get(key) {
          if (!properties.has(key)) properties.set(key, {});
          return properties.get(key);
        },
        remove: (key) => properties.delete(key),
      };
      this.info = {
        programs: [],
        autoReset: true,
        reset() {
          this.render.calls = this.render.triangles = 0;
        },
        render: { frame: 0, calls: 0, triangles: 0 },
        memory: { geometries: 0, textures: 0 },
      };
      this.ratio = 1;
      this.width = this.domElement.width;
      this.height = this.domElement.height;
      this.clearColor = new Color(0);
      this.alpha = opts.alpha ? 0 : 1;
      this.resources = new Map();
      this.attributes = new WeakMap();
      this.serial = 1;
      this.state = {
        useProgram: (program) => this.getContext().useProgram(program),
      };
      this.shadowMap = { enabled: false };
      this.uniform = new Float32Array(
        this.backend.lights ? 128 + 4096 : drawFloats,
      );
      this.program = materialPrograms(this.backend);
      this._white = false;
      this.autoClear =
        this.autoClearColor =
        this.autoClearDepth =
        this.autoClearStencil =
          true;
      this.viewport = new Vector4(0, 0, this.width, this.height);
      this.scissor = this.viewport.clone();
      this.scissorTest = false;
      this.target = null;
      this.targets = new Map();
      this.extensions = {
        get: (name) => this.getContext().getExtension(name),
        has: (name) => !!this.getContext().getExtension(name),
      };
      this.capabilities = {
        logarithmicDepthBuffer: !!opts.logarithmicDepthBuffer,
        isWebGL2: !!this.backend.activate,
        getMaxAnisotropy: () => {
          const ext = this.extensions.get("EXT_texture_filter_anisotropic");
          return ext
            ? this.getContext().getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)
            : 1;
        },
      };
    }
    // The filtered atlas of an equirectangular scene.environment, if any.
    _lighting(scene) {
      const env = scene.environment;
      return this.backend.radiance &&
        env?.mapping === EquirectangularReflectionMapping &&
        !env.isRenderTargetTexture
        ? radiance(this, env)
        : null;
    }
    compile(scene, camera) {
      if (!camera?.isCamera) throw TypeError("Expected a camera");
      this._radiance = this._lighting(scene);
      this.backend.activate?.();
      const materials = new Set(),
        batched = new Set(),
        scratch = new Float32Array(drawFloats);
      scene.traverse((o) => {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          const done = o.isInstancedMesh ? batched : materials;
          if (m && !done.has(m)) {
            this.program(
              m,
              this,
              scratch,
              this._copies(o, this.backend.copies),
            );
            done.add(m);
          }
        }
      });
      for (const m of batched) materials.add(m);
      return materials;
    }
    async compileAsync(scene, camera) {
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
    _map(t) {
      if (t?.isExternalTexture && t.sourceTexture) return t.sourceTexture;
      if (t?.isRenderTargetTexture) {
        if (this.target?.texture === t || this.target?.depthTexture === t)
          throw Error("Cannot sample current render target");
        const slot = this.resources.get(t)?.slots.get("target");
        if (!slot) throw Error("Render target has not been initialized");
        return slot.id;
      }
      if (
        this.backend.dataTexture &&
        t?.image?.data &&
        (t.isData3DTexture ||
          t.image.data.BYTES_PER_ELEMENT !== 1 ||
          t.image.data.length !== 4 * t.image.width * t.image.height)
      )
        return this._resource(t, "data", t.version, (id) =>
          this.backend.dataTexture(id, t),
        ).id;
      return t?.image
        ? this._resource(t, "map", t.source?.version ?? t.version, (id) =>
            this.backend.texture(
              id,
              t.image.width,
              t.image.height,
              pixels(t),
              t.colorSpace === SRGBColorSpace,
              ...(this.backend.maps ? [t] : []),
            ),
          ).id
        : 0;
    }
    setDrawingBufferSize(w, h, r) {
      this.ratio = r;
      this.setSize(w, h, false);
    }
    setViewport(x, y, w, h) {
      if (x?.isVector4) this.viewport.copy(x);
      else this.viewport.set(x, y, w, h);
      this._applyViewport();
    }
    getViewport(out) {
      return out.copy(this.viewport);
    }
    setScissor(x, y, w, h) {
      if (x?.isVector4) this.scissor.copy(x);
      else this.scissor.set(x, y, w, h);
      this._applyViewport();
    }
    getScissor(out) {
      return out.copy(this.scissor);
    }
    setScissorTest(enabled) {
      this.scissorTest = enabled;
      this._applyViewport();
    }
    getScissorTest() {
      return this.scissorTest;
    }
    _applyViewport() {
      if (!this.backend.activate) return;
      const gl = this.getContext();
      const target = this.target;
      const pixels = (v) => v.toArray().map((n) => Math.floor(n * this.ratio));
      gl.viewport(
        ...(target ? target.viewport.toArray() : pixels(this.viewport)),
      );
      gl.scissor(...(target ? target.scissor.toArray() : pixels(this.scissor)));
      if (target ? target.scissorTest : this.scissorTest)
        gl.enable(gl.SCISSOR_TEST);
      else gl.disable(gl.SCISSOR_TEST);
    }
    // Whether the bound target holds linear colour. The output target takes
    // display-encoded colour, as the canvas does.
    _linear() {
      return (
        !!this.target &&
        this.target !== this._outputTarget &&
        this.target.texture.colorSpace !== SRGBColorSpace
      );
    }
    // A clear bypasses the shaders, so it is encoded here instead.
    _clearValue(color) {
      const c = color.clone();
      return this._linear() ? c : c.convertLinearToSRGB();
    }
    clear(color = true, depth = true, stencil = true, keepColor = false) {
      if (this.backend.clear) return this.backend.clear(color, depth, this);
      const gl = this.getContext();
      if (color && !keepColor)
        gl.clearColor(
          ...this._clearValue(this.clearColor).toArray(),
          this.alpha,
        );
      if (depth) gl.depthMask(true);
      gl.clear(
        (color ? gl.COLOR_BUFFER_BIT : 0) |
          (depth ? gl.DEPTH_BUFFER_BIT : 0) |
          (stencil ? gl.STENCIL_BUFFER_BIT : 0),
      );
    }
    clearDepth() {
      this.clear(false, true, false);
    }
    forceContextLoss() {
      this.extensions.get("WEBGL_lose_context")?.loseContext();
    }
    resetState() {
      const gl = this.getContext();
      this.backend.forget?.();
      this.setRenderTarget(null);
      gl.bindVertexArray(null);
      gl.useProgram(null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.STENCIL_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.colorMask(true, true, true, true);
      gl.blendFuncSeparate(
        gl.SRC_ALPHA,
        gl.ONE_MINUS_SRC_ALPHA,
        gl.ONE,
        gl.ONE_MINUS_SRC_ALPHA,
      );
    }
    getRenderTarget() {
      return this.target;
    }
    getActiveCubeFace() {
      return this.cubeFace ?? 0;
    }
    generateCubeMipmaps(t) {
      const gl = this.getContext();
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.targets.get(t).cube);
      gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
      gl.texParameteri(
        gl.TEXTURE_CUBE_MAP,
        gl.TEXTURE_MIN_FILTER,
        gl.LINEAR_MIPMAP_LINEAR,
      );
    }
    setRenderTarget(t, face = 0) {
      const cube = !!t?.isWebGLCubeRenderTarget;
      if (cube && (!Number.isInteger(face) || face < 0 || face > 5))
        throw RangeError("Invalid cube face");
      if (!this.backend.attachment)
        throw Error("Offscreen targets require WebGL 2");
      if (this.backend.isWebGPUBackend) return this._gpuTarget(t, cube, face);
      const gl = this.getContext();
      if (t && !this.targets.has(t)) {
        const { width: w, height: h, texture } = t;
        const packed =
          !cube &&
          texture.format === RGBFormat &&
          texture.type === UnsignedInt101111Type;
        if (
          !t.isWebGLRenderTarget ||
          t.samples ||
          (t.depthTexture &&
            (cube ||
              t.stencilBuffer ||
              ![UnsignedIntType, FloatType].includes(t.depthTexture.type))) ||
          (!packed &&
            (texture.format !== RGBAFormat ||
              ![UnsignedByteType, HalfFloatType].includes(texture.type)))
        )
          throw Error(
            "Expected single-sample RGBA target with optional depth renderbuffer",
          );
        const half = texture.type === HalfFloatType;
        if (half && !gl.getExtension("EXT_color_buffer_float"))
          throw Error("Floating point attachments unavailable");
        const fbo = gl.createFramebuffer(),
          depth =
            t.depthBuffer && !t.depthTexture ? gl.createRenderbuffer() : null;
        let cubeHandle;
        const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        const free = () => {
          if (this.target === t) this.setRenderTarget(null);
          this.resources.get(texture)?.free();
          if (t.depthTexture) this.resources.get(t.depthTexture)?.free();
          gl.deleteFramebuffer(fbo);
          if (depth) gl.deleteRenderbuffer(depth);
          t.removeEventListener("dispose", free);
          this.targets.delete(t);
        };
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        try {
          const { count: handle } = this._resource(
            texture,
            "target",
            texture.version,
            (id) =>
              cube
                ? this.backend.cubeAttachment(id, w, half)
                : this.backend.attachment(id, w, h),
          );
          if (cube) cubeHandle = handle;
          if (packed)
            gl.texImage2D(
              gl.TEXTURE_2D,
              0,
              gl.R11F_G11F_B10F,
              w,
              h,
              0,
              gl.RGB,
              gl.UNSIGNED_INT_10F_11F_11F_REV,
              null,
            );
          if (half && !cube)
            gl.texImage2D(
              gl.TEXTURE_2D,
              0,
              gl.RGBA16F,
              w,
              h,
              0,
              gl.RGBA,
              gl.HALF_FLOAT,
              null,
            );
          if (!cube)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.framebufferTexture2D(
            gl.FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            cube ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + face : gl.TEXTURE_2D,
            handle,
            0,
          );
          if (t.depthTexture) {
            const dt = t.depthTexture;
            dt.isRenderTargetTexture = true;
            Object.assign(dt.image, { width: w, height: h });
            const { count: depthHandle } = this._resource(
              dt,
              "target",
              dt.version,
              (id) => {
                const handle = this.backend.attachment(id, w, h);
                const float = dt.type === FloatType;
                gl.texImage2D(
                  gl.TEXTURE_2D,
                  0,
                  float ? gl.DEPTH_COMPONENT32F : gl.DEPTH_COMPONENT24,
                  w,
                  h,
                  0,
                  gl.DEPTH_COMPONENT,
                  float ? gl.FLOAT : gl.UNSIGNED_INT,
                  null,
                );
                gl.texParameteri(
                  gl.TEXTURE_2D,
                  gl.TEXTURE_MIN_FILTER,
                  gl.NEAREST,
                );
                gl.texParameteri(
                  gl.TEXTURE_2D,
                  gl.TEXTURE_MAG_FILTER,
                  gl.NEAREST,
                );
                return handle;
              },
            );
            gl.framebufferTexture2D(
              gl.FRAMEBUFFER,
              gl.DEPTH_ATTACHMENT,
              gl.TEXTURE_2D,
              depthHandle,
              0,
            );
          }
          if (depth) {
            gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
            gl.renderbufferStorage(
              gl.RENDERBUFFER,
              t.stencilBuffer ? gl.DEPTH24_STENCIL8 : gl.DEPTH_COMPONENT24,
              w,
              h,
            );
            gl.framebufferRenderbuffer(
              gl.FRAMEBUFFER,
              t.stencilBuffer
                ? gl.DEPTH_STENCIL_ATTACHMENT
                : gl.DEPTH_ATTACHMENT,
              gl.RENDERBUFFER,
              depth,
            );
            gl.bindRenderbuffer(gl.RENDERBUFFER, null);
          }
          if (
            gl.checkFramebufferStatus(gl.FRAMEBUFFER) !==
            gl.FRAMEBUFFER_COMPLETE
          )
            throw Error("Incomplete framebuffer");
        } catch (e) {
          free();
          gl.bindFramebuffer(gl.FRAMEBUFFER, previous);
          throw e;
        }
        this.targets.set(t, { fbo, free, cube: cubeHandle });
        t.addEventListener("dispose", free);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, t ? this.targets.get(t).fbo : null);
      if (cube)
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_CUBE_MAP_POSITIVE_X + face,
          this.targets.get(t).cube,
          0,
        );
      this.cubeFace = cube ? face : 0;
      this.target = t;
      this._applyViewport();
    }
    // WebGPU has no framebuffer objects: a target is its textures, and the
    // backend attaches them when a pass begins.
    _gpuTarget(t, cube, face) {
      if (cube) throw Error("Cube targets are not on the WebGPU backend yet");
      if (t && !this.targets.has(t)) {
        const { width: w, height: h, texture } = t;
        const packed =
          texture.format === RGBFormat &&
          texture.type === UnsignedInt101111Type;
        if (
          !t.isWebGLRenderTarget ||
          t.samples ||
          (t.depthTexture &&
            (t.stencilBuffer ||
              ![UnsignedIntType, FloatType].includes(t.depthTexture.type))) ||
          (!packed &&
            (texture.format !== RGBAFormat ||
              ![UnsignedByteType, HalfFloatType].includes(texture.type)))
        )
          throw Error(
            "Expected single-sample RGBA target with optional depth renderbuffer",
          );
        const free = () => {
          if (this.target === t) this.setRenderTarget(null);
          this.resources.get(texture)?.free();
          if (t.depthTexture) this.resources.get(t.depthTexture)?.free();
          t.removeEventListener("dispose", free);
          this.targets.delete(t);
        };
        const color = this._resource(texture, "target", texture.version, (id) =>
          this.backend.attachment(
            id,
            w,
            h,
            packed
              ? "rg11b10ufloat"
              : texture.type === HalfFloatType
                ? "rgba16float"
                : "rgba8unorm",
            texture,
          ),
        ).id;
        const dt = t.depthTexture;
        if (dt) {
          dt.isRenderTargetTexture = true;
          Object.assign(dt.image, { width: w, height: h });
        }
        const depth = dt
          ? this._resource(dt, "target", dt.version, (id) =>
              this.backend.attachment(
                id,
                w,
                h,
                dt.type === FloatType ? "depth32float" : "depth24plus",
                dt,
              ),
            ).id
          : null;
        this.targets.set(t, { free, color, depth });
        t.addEventListener("dispose", free);
      }
      this.cubeFace = face;
      this.target = t;
    }
    getContext() {
      return this.domElement.getContext("webgl2");
    }
    setPixelRatio(r) {
      this.ratio = r;
      this.setSize(this.width, this.height, false);
    }
    getPixelRatio() {
      return this.ratio;
    }
    getSize(v = new Vector2()) {
      return v.set(this.width, this.height);
    }
    getDrawingBufferSize(v = new Vector2()) {
      return v.set(this.domElement.width, this.domElement.height);
    }
    setSize(w, h, style = true) {
      this.viewport.set(0, 0, w, h);
      this.width = w;
      this.height = h;
      this.domElement.width = Math.max(1, Math.floor(w * this.ratio));
      this.domElement.height = Math.max(1, Math.floor(h * this.ratio));
      if (style) {
        this.domElement.style.width = w + "px";
        this.domElement.style.height = h + "px";
      }
    }
    setClearColor(c, a = 1) {
      this.clearColor.set(c);
      this.alpha = a;
    }
    getClearColor(c = new Color()) {
      return c.copy(this.clearColor);
    }
    getClearAlpha() {
      return this.alpha;
    }
    setClearAlpha(a) {
      this.alpha = a;
    }
    setAnimationLoop(fn) {
      if (this.frame !== undefined) cancelAnimationFrame(this.frame);
      this.loop = fn;
      if (fn) {
        const tick = (time) => {
          this.frame = requestAnimationFrame(tick);
          fn(time);
        };
        this.frame = requestAnimationFrame(tick);
      }
    }
    dispose() {
      if (this.disposed) return;
      this.setAnimationLoop(null);
      for (const target of this.targets.values()) target.free();
      for (const entry of this.resources.values()) entry.free();
      this.backend.dispose();
      this.disposed = true;
    }
    _resource(obj, key, version, upload) {
      let entry = this.resources.get(obj);
      if (!entry) {
        const counter = obj.isTexture ? "textures" : "geometries";
        this.info.memory[counter]++;
        const slots = new Map();
        const free = () => {
          for (const item of slots.values())
            this.backend.release(item.id, !!obj.isTexture);
          this.info.memory[counter]--;
          obj.removeEventListener("dispose", free);
          this.resources.delete(obj);
        };
        entry = { slots, free };
        this.resources.set(obj, entry);
        obj.addEventListener("dispose", free);
      }
      let item = entry.slots.get(key);
      if (!item || version !== item.version) {
        const id = item?.id ?? this.serial++;
        item = { id, version, count: upload(id) };
        entry.slots.set(key, item);
      }
      return item;
    }
    // Metal's draw block has no room for a separate copy matrix.
    _copies(o, batch) {
      if (!o.isInstancedMesh || !this.backend.lights) return Plain;
      return batch ? AllCopies : OneCopy;
    }
    _sunDepth(scene, light, camera) {
      const shadow = light.shadow;
      if (
        shadow.map &&
        ((!shadow.autoUpdate && !shadow.needsUpdate) ||
          (this.shadowMap.autoUpdate === false && !this.shadowMap.needsUpdate))
      )
        return;
      const { x: w, y: h } = shadow.mapSize;
      const eye = shadow.camera;
      eye.position.copy(light.getWorldPosition(new Vector3()));
      eye.lookAt(light.target.getWorldPosition(new Vector3()));
      eye.layers.mask = camera.layers.mask;
      eye.updateProjectionMatrix();
      eye.updateWorldMatrix(false, false);
      shadow.matrix.multiplyMatrices(
        eye.projectionMatrix,
        eye.matrixWorldInverse,
      );
      const prev = this.target,
        face = this.cubeFace;
      shadow.map ??= new WebGLRenderTarget(w, h, {
        depthTexture: new DepthTexture(w, h),
      });
      shadow.map.setSize(w, h);
      try {
        this.setRenderTarget(shadow.map);
        this.clear();
        this.render(
          {
            // As in Three, single-sided casters write their far faces, which
            // keeps lit surfaces clear of their own depth without a bias.
            overrideMaterial: (this.depthBack ??= new ShaderMaterial({
              side: BackSide,
            })),
            overrideDouble: (this.depthMaterial ??= new ShaderMaterial({
              side: DoubleSide,
            })),
            traverseVisible: (fn) =>
              scene.traverseVisible((o) => {
                if (o.isMesh && o.castShadow) fn(o);
              }),
          },
          eye,
        );
        shadow.needsUpdate = false;
      } finally {
        this.setRenderTarget(prev, face);
      }
    }
    // Renders every shadowed point and spot light into one depth atlas. A
    // point light takes six tiles, three across and two down.
    _localDepth(scene, camera) {
      const casters = [];
      scene.traverseVisible((o) => {
        if (
          o.castShadow &&
          (o.isPointLight || o.isSpotLight) &&
          camera.layers.test(o.layers) &&
          casters.length < 8
        )
          casters.push(o);
      });
      this.localShadows = null;
      if (!casters.length) return;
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
          const size = Math.max(1, Math.floor(light.shadow.mapSize.x * scale)),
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
      const atlas = (this.shadowAtlas ??= new WebGLRenderTarget(width, height, {
        depthTexture: new DepthTexture(width, height),
      }));
      if (atlas.width !== width || atlas.height !== height)
        atlas.setSize(width, height);
      const state = {
        slots: new Map(),
        tile: new Float32Array(32),
        range: new Float32Array(32),
        filter: new Float32Array(32),
        matrix: new Float32Array(128),
        axes: new Float32Array(54),
        texture: atlas.depthTexture,
      };
      const prev = this.target,
        face = this.cubeFace,
        autoClear = this.autoClear;
      const proxy = {
        // As in Three, single-sided casters write their far faces, which
        // keeps lit surfaces clear of their own depth without a bias.
        overrideMaterial: (this.depthBack ??= new ShaderMaterial({
          side: BackSide,
        })),
        overrideDouble: (this.depthMaterial ??= new ShaderMaterial({
          side: DoubleSide,
        })),
        traverseVisible: (fn) =>
          scene.traverseVisible((o) => {
            if (o.isMesh && o.castShadow) fn(o);
          }),
      };
      const forward = [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0, 0, 1],
        [0, 0, -1],
      ];
      const origin = new Vector3();
      try {
        atlas.scissorTest = false;
        atlas.viewport.set(0, 0, width, height);
        this.setRenderTarget(atlas);
        this.clear();
        this.autoClear = false;
        atlas.scissorTest = true;
        blocks.forEach(({ light, size, x, y }, slot) => {
          const shadow = light.shadow,
            eye = shadow.camera;
          origin.setFromMatrixPosition(light.matrixWorld);
          eye.position.copy(origin);
          eye.far = light.distance || eye.far;
          eye.layers.mask = camera.layers.mask;
          if (light.isSpotLight) eye.fov = (360 / Math.PI) * light.angle;
          eye.updateProjectionMatrix();
          const faces = light.isPointLight ? 6 : 1;
          for (let i = 0; i < faces; i++) {
            if (light.isPointLight) {
              eye.up.set(
                0,
                i === 2 || i === 3 ? 0 : 1,
                i === 2 || i === 3 ? 1 : 0,
              );
              eye.lookAt(
                origin.x + forward[i][0],
                origin.y + forward[i][1],
                origin.z + forward[i][2],
              );
            } else eye.lookAt(light.target.getWorldPosition(new Vector3()));
            eye.updateWorldMatrix(false, false);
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
            this.render(proxy, eye);
          }
          shadow.matrix.multiplyMatrices(
            eye.projectionMatrix,
            eye.matrixWorldInverse,
          );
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
            shadow.matrix.clone().multiply(camera.matrixWorld).elements,
            slot * 16,
          );
        });
      } finally {
        this.autoClear = autoClear;
        this.setRenderTarget(prev, face);
      }
      this.localShadows = state;
    }
    render(scene, camera) {
      if (this.disposed) throw Error("Renderer disposed");
      if (!camera?.isCamera) throw TypeError("Expected a camera");

      const sky = scene.background?.isTexture ? scene.background : null;
      if (scene.background && !sky && !scene.background.isColor)
        throw Error("Unsupported background");
      if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
      camera.updateWorldMatrix(true, false);
      const lighting = this._lighting(scene);
      if (this.shadowMap.enabled && this.backend.shadow)
        scene.traverseVisible((o) => {
          if (
            o.castShadow &&
            o.isDirectionalLight &&
            camera.layers.test(o.layers)
          )
            this._sunDepth(scene, o, camera);
        });
      if (
        this.shadowMap.enabled &&
        this.backend.localShadows &&
        !scene.overrideMaterial
      )
        this._localDepth(scene, camera);
      const shadows = this.localShadows;
      const view = camera.matrixWorldInverse;
      const stats = this.info.render;
      if (this.info.autoReset) this.info.reset();
      stats.frame++;
      // A render inside another must leave the outer one's values alone.
      const d = depth ? this.uniform.slice() : this.uniform;
      d.fill(0);
      d.set(camera.projectionMatrix.elements);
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
      const queue = [],
        found = [],
        ambient = new Color(0),
        dir = new Vector3(0, 1, 0);
      let sun = null;
      scene.traverseVisible((o) => {
        if (!camera.layers.test(o.layers)) return;
        if (
          (o.isDirectionalLight || o.isPointLight || o.isSpotLight) &&
          o.castShadow &&
          this.shadowMap.enabled &&
          !(o.isDirectionalLight && this.backend.shadow) &&
          !((o.isPointLight || o.isSpotLight) && this.backend.localShadows)
        )
          throw Error("Unsupported shadow caster: " + o.constructor.name);
        if (o.isLOD && o.autoUpdate) o.update(camera);
        if (o.isAmbientLight)
          ambient.add(o.color.clone().multiplyScalar(o.intensity / Math.PI));
        else if (o.isDirectionalLight) {
          if (sun) {
            if (d[79] * 16 + 128 >= d.length)
              throw Error("Local light buffer full");
            const light = o.castShadow ? sun : o;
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
        else if (o.isMesh || o.isLine || o.isPoints) {
          record(o, found.length, !o.isSkinnedMesh && o.frustumCulled);
          found.push(o);
        }
      });
      if (sky) {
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
      eye.set(camera.projectionMatrix.elements);
      eye.set(view.elements, 16);
      const count = found.length + !!sky,
        level = depth;
      placements = fit(placements, 2 * count);
      this.backend.arrange(level, records, count, eye, placements);
      found.forEach((o, item) => {
        const z = placements[2 * item];
        if (!placements[2 * item + 1]) return;
        const groups = Array.isArray(o.material) ? o.geometry.groups : [null];
        for (const group of groups) {
          const own = group ? o.material[group.materialIndex] : o.material;
          const m = scene.overrideMaterial
            ? scene.overrideDouble && own?.side !== 0
              ? scene.overrideDouble
              : scene.overrideMaterial
            : own;
          if (!m?.visible) continue;
          if (!(
            m.isMeshBasicMaterial ||
            m.isMeshStandardMaterial ||
            m.isMeshLambertMaterial ||
            m.isMeshPhongMaterial ||
            m.isMeshToonMaterial ||
            m.isLineBasicMaterial ||
            m.isPointsMaterial ||
            m.isShaderMaterial
          ))
            throw Error("Unsupported 3cpp material: " + m.type);
          const at = 4 * queue.length;
          keys = fit(keys, at + 4);
          keys[at] = +translucent(m);
          keys[at + 1] = o.renderOrder;
          keys[at + 2] = z;
          keys[at + 3] = queue.length;
          queue.push({ o, m, group, item });
        }
      });
      this.backend.sort(keys, queue.length);
      const ordered = queue.map((_, i) => queue[keys[4 * i + 3]]);
      if (sky)
        ordered.unshift({
          o: this.skyMesh,
          m: this.skyMesh.material,
          group: null,
          item: found.length,
        });
      // Copied, because instances borrow the space these came from.
      const lights = this.backend.lights && d.slice(128, 128 + 16 * d[79]);
      this.backend.lights?.(lights);
      ambient.toArray(d, 56);
      dir.toArray(d, 64);
      if (sun)
        sun.color
          .clone()
          .multiplyScalar(sun.intensity / Math.PI)
          .toArray(d, 60);
      const bg = this._clearValue(
        scene.background?.isColor ? scene.background : this.clearColor,
      );
      const backend = this.backend;
      this._background = !!scene.background;
      // Set here because the shadow passes above are renders of their own.
      this._radiance = lighting;
      backend.begin(
        this.domElement.width,
        this.domElement.height,
        bg.r,
        bg.g,
        bg.b,
        scene.background ? 1 : this.alpha,
        this,
      );
      depth++;
      try {
        if (!this._white) {
          backend.texture(0, 1, 1, new Uint8Array([255, 255, 255, 255]), false);
          this._white = true;
        }
        let backdropped = false;
        const { onBeforeRender, onAfterRender } = Object3D.prototype,
          radiance = this._radiance;
        const hook = (o, name, ...rest) => {
          if (o[name] === Object3D.prototype[name]) return;
          const { frame } = stats;
          o[name](this, scene, camera, ...rest);
          backend.forget?.();
          if (stats.frame === frame) return;
          this._radiance = radiance;
          backend.lights?.(lights);
        };
        for (const { o, m, group, item } of ordered) {
          if (!backdropped && (m.transmission > 0 || m.transmissionNode)) {
            backend.backdrop?.(this);
            backdropped = true;
          }
          const g = o.geometry,
            wire = !!m.wireframe;
          // Hooks can read these, move the object, or draw something else.
          if (
            o.onBeforeRender !== onBeforeRender ||
            o.onAfterRender !== onAfterRender
          ) {
            o.modelViewMatrix.multiplyMatrices(view, o.matrixWorld);
            o.normalMatrix.getNormalMatrix(o.modelViewMatrix);
            hook(o, "onBeforeRender", g, m, group);
            backend.replace(level, item, o.matrixWorld.elements);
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
          const version = attrs
            .map((a) => {
              if (!a) return "-";
              if (!this.attributes.has(a))
                this.attributes.set(a, this.serial++);
              return [
                this.attributes.get(a),
                (a.data ?? a).version,
                a.count,
              ].join(":");
            })
            .join("/");
          const skin = o.isSkinnedMesh ? o : null;
          const mesh = this._resource(
            skin ?? g,
            wire ? "wire" : o.isLineLoop ? "loop" : "solid",
            skin ? Symbol() : version,
            (id) => {
              const count = backend.uploadPlanes?.(
                id,
                g,
                wire,
                o.isLineLoop,
                skin,
              );
              if (skin && backend.uploadPlanes && count === undefined)
                throw Error("Unsupported skin attributes");
              const uploaded = () => {
                for (const a of attrs) a?.onUploadCallback?.();
              };
              if (count !== undefined) {
                uploaded();
                return count;
              }
              const [v, ix] = pack(g, wire, o.isLineLoop);
              if (skin) pose(v, g, skin.palette());
              backend.upload(id, v, ix);
              uploaded();
              return ix.length;
            },
          );
          const t =
            m.uniforms?.tDiffuse?.value ??
            m.map ??
            (m.envMap?.mapping === 303 ? m.envMap : null);
          const texture = this._map(t);
          const start = Math.max(0, g.drawRange.start, group?.start ?? 0);
          const end = Math.min(
            g.drawRange.start + g.drawRange.count,
            group ? group.start + group.count : Infinity,
          );
          const first = start * (wire ? 2 : 1),
            size = Math.min(mesh.count, end * (wire ? 2 : 1)) - first;
          if (size <= 0) {
            // Visibility hooks can temporarily trim the entire draw range.
            hook(o, "onAfterRender", g, m, group);
            continue;
          }
          const mode = o.isPoints
            ? 2
            : wire || o.isLineSegments
              ? 1
              : o.isLine
                ? 3
                : 0;
          const flags =
            +m.transparent +
            2 * !m.depthTest +
            4 * !m.depthWrite +
            8 * (m.side === BackSide) +
            16 * (m.side === DoubleSide) +
            64 * (m.blending === AdditiveBlending);
          d[51] = m.opacity;
          (m.emissive ?? new Color(0))
            .clone()
            .multiplyScalar(m.emissiveIntensity ?? 0)
            .toArray(d, 52);
          d[55] = m.roughness ?? 0.7;
          d[59] = m.metalness ?? 0;
          d[67] = m.isMeshToonMaterial
            ? 3
            : m.isMeshLambertMaterial
              ? 2
              : +(o.isMesh && !m.isMeshBasicMaterial);
          const ior = m.ior ?? 1.5;
          d[76] = Math.min(
            1,
            ((ior - 1) / (ior + 1)) ** 2 * (m.specularIntensity ?? 1),
          );
          d[77] = m.clearcoat ?? 0;
          d[78] = m.clearcoatRoughness ?? 0;
          const batch = o.isInstancedMesh && backend.copies?.(o, mesh.id);
          const {
            id: program,
            attributes,
            units,
            values,
            together: batched,
          } = this.program(m, this, d, this._copies(o, batch));
          // One draw covers every copy, rather than one each.
          const together = !!backend.copies && (!o.isInstancedMesh || batched);
          backend.uniforms?.(program, values, camera, this);
          const sm =
            o.receiveShadow && this.shadowMap.enabled && sun?.castShadow
              ? sun.shadow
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
          if (m.isShaderMaterial || !units)
            backend.bindSamplers?.(program, values, (t) => this._map(t));
          const lit = this._radiance;
          if (lit && m.isMeshStandardMaterial)
            backend.radiance(program, this._map(lit.texture), [
              lit.info[0],
              lit.info[1],
              lit.info[2],
              scene.environmentIntensity ?? 1,
            ]);
          if (m.isMeshStandardMaterial && backend.environment) {
            const env = m.envMap ?? scene.environment;
            const hasProbe = env?.probeLevels != null;
            backend.environment(
              program,
              hasProbe ? this._map(env) : null,
              env?.probeLevels ?? 0,
              hasProbe
                ? ((m.envMap
                    ? m.envMapIntensity
                    : scene.environmentIntensity) ?? 1)
                : 0,
              camera.matrixWorldInverse.elements,
            );
          }
          if (units) backend.maps(program, m, units, (t) => this._map(t));
          const bindings = attributes.map(({ name, size }, slot) => {
            const a = g.attributes[name] ?? absent(g, name, size);
            if (backend.attribute && a?.itemSize === size) {
              backend.attribute(mesh.id, slot, a, together);
              return a.isInstancedBufferAttribute ? a : null;
            }
            if (!a?.isInstancedBufferAttribute || a.itemSize !== size)
              throw Error("Expected instanced attribute " + name);
            return a;
          });
          const firstSlot = backend.attribute
            ? d.length
            : 128 + (32 - bindings.length) * 4;
          if (
            !m.isShaderMaterial &&
            bindings.length &&
            d[79] * 16 + 128 > firstSlot
          )
            throw Error("Instance data overlaps active lights");
          const savedLights =
            d[79] * 16 + 128 > firstSlot ? d.slice(firstSlot) : null;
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
              : 1;
          if (!Number.isSafeInteger(instances) || instances < 0)
            throw Error("Invalid instance count");
          if (m.isLineDashedMaterial) {
            d[96] = m.scale;
            d[97] = m.dashSize;
            d[98] = m.gapSize;
          }
          d[63] = +m.vertexColors + (this._linear() ? 2 : 0);
          d[72] = m.alphaTest;
          d[75] = (m.size ?? 1) * this.ratio;
          const matrix = new Matrix4(),
            tint = new Color(),
            instanceTint = new Color();
          const draws = together ? Math.min(1, instances) : instances,
            copies = together ? instances : 1,
            apart = o.isInstancedMesh && !batched;
          for (let i = 0; i < draws; i++) {
            if (!together)
              bindings.forEach((a, slot) => {
                if (!a) return;
                if (backend.attribute) return backend.instanceValue(slot, a, i);
                for (let j = 0; j < a.itemSize; j++)
                  d[128 + (31 - slot) * 4 + j] = a.getComponent(i, j);
              });
            if (apart) {
              o.getMatrixAt(i, matrix);
              backend.placeCopy(level, item, matrix.elements);
              // WebGL has uploaded lights into its own block before the draw.
              if (backend.lights) {
                d.set(matrix.elements, 128);
                d.set(o.matrixWorld.elements, 144);
              }
            }
            // A colour graph replaces the material colour but not instance tint.
            if (m.colorNode) tint.setScalar(1);
            else tint.copy(m.color);
            if (apart && o.instanceColor) {
              o.getColorAt(i, instanceTint);
              tint.multiply(instanceTint);
            }
            tint.toArray(d, 48);
            backend.draw(
              program,
              mesh.id,
              texture,
              d,
              flags,
              mode,
              first,
              size,
              copies,
              batched ? batch.id : 0,
              level,
              apart ? -1 : item,
            );
            stats.calls++;
            if (mode === 0) stats.triangles += (size / 3) * copies;
          }
          backend.drawn?.();
          if (savedLights) d.set(savedLights, firstSlot);
          hook(o, "onAfterRender", g, m, group);
        }
      } finally {
        depth--;
        backend.end();
      }
    }
  };
}

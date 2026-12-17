import { Vector4 } from "./spatial.js";
import {
  AdditiveBlending,
  HalfFloatType,
  RGBFormat,
  UnsignedInt101111Type,
} from "./constants.js";
import { materialPrograms, drawFloats } from "./materials.js";
import {
  Color,
  Matrix4,
  Matrix3,
  Vector3,
  Vector2,
  Frustum,
  DoubleSide,
  BackSide,
  SRGBColorSpace,
  RGBAFormat,
  UnsignedByteType,
} from "./core.js";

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
      this.info = {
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
      this.uniform = new Float32Array(drawFloats);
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
        isWebGL2: !!this.backend.activate,
        getMaxAnisotropy: () => {
          const ext = this.extensions.get("EXT_texture_filter_anisotropic");
          return ext
            ? this.getContext().getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)
            : 1;
        },
      };
    }
    compile(scene, camera) {
      if (!camera?.isCamera) throw TypeError("Expected a camera");
      this.backend.activate?.();
      const materials = new Set(),
        scratch = new Float32Array(drawFloats);
      scene.traverse((o) => {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          if (m && !materials.has(m)) {
            this.program(m, this, scratch);
            materials.add(m);
          }
        }
      });
      return materials;
    }
    async compileAsync(scene, camera) {
      return this.compile(scene, camera);
    }
    initTexture(t) {
      if (t.isRenderTargetTexture)
        throw Error("Initialize render target via setRenderTarget");
      this.backend.activate?.();
      this._map(t);
    }
    _map(t) {
      if (t?.isRenderTargetTexture) {
        if (this.target?.texture === t)
          throw Error("Cannot sample current render target");
        const slot = this.resources.get(t)?.slots.get("target");
        if (!slot) throw Error("Render target has not been initialized");
        return slot.id;
      }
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
    clear(color = true, depth = true, stencil = true, keepColor = false) {
      const gl = this.getContext();
      if (color && !keepColor)
        gl.clearColor(
          ...this.clearColor.clone().convertLinearToSRGB().toArray(),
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
          t.depthTexture ||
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
          depth = t.depthBuffer ? gl.createRenderbuffer() : null;
        let cubeHandle;
        const previous = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        const free = () => {
          if (this.target === t) this.setRenderTarget(null);
          this.resources.get(texture)?.free();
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
    render(scene, camera) {
      if (this.disposed) throw Error("Renderer disposed");
      if (!camera?.isCamera) throw TypeError("Expected a camera");
      if (this.shadowMap.enabled)
        throw Error("3cpp generic shadow maps are not implemented");
      if (scene.background && !scene.background.isColor)
        throw Error("Use a Color background");
      if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
      camera.updateWorldMatrix(true, false);
      const view = camera.matrixWorldInverse;
      const stats = this.info.render;
      if (this.info.autoReset) this.info.reset();
      stats.frame++;
      const d = this.uniform;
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
      const frustum = new Frustum().setFromProjectionMatrix(
        new Matrix4().multiplyMatrices(camera.projectionMatrix, view),
      );
      const queue = [],
        ambient = new Color(0),
        dir = new Vector3(0, 1, 0);
      let sun = null;
      scene.traverseVisible((o) => {
        if (!camera.layers.test(o.layers)) return;
        if (o.isLOD && o.autoUpdate) o.update(camera);
        if (o.isAmbientLight)
          ambient.add(o.color.clone().multiplyScalar(o.intensity / Math.PI));
        else if (o.isDirectionalLight) {
          if (sun) throw Error("3cpp currently supports one directional light");
          sun = o;
          dir
            .setFromMatrixPosition(o.matrixWorld)
            .sub(o.target.getWorldPosition(new Vector3()))
            .transformDirection(view);
        } else if (o.isPointLight || o.isSpotLight || o.isHemisphereLight) {
          if (d[79] >= 8) throw Error("Too many local lights (limit 8)");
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
        } else if (o.isLight || (o.isSkinnedMesh && !this.backend.uploadPlanes))
          throw Error("Unsupported 3cpp object: " + o.type);
        else if (o.isMesh || o.isLine || o.isPoints) {
          if (
            !o.isSkinnedMesh &&
            o.frustumCulled &&
            !frustum.intersectsObject(o)
          )
            return;
          const groups = Array.isArray(o.material) ? o.geometry.groups : [null];
          for (const group of groups) {
            const m =
              scene.overrideMaterial ??
              (group ? o.material[group.materialIndex] : o.material);
            if (!m?.visible) continue;
            if (
              !(
                m.isMeshBasicMaterial ||
                m.isMeshStandardMaterial ||
                m.isMeshLambertMaterial ||
                m.isMeshPhongMaterial ||
                m.isLineBasicMaterial ||
                m.isPointsMaterial ||
                m.isShaderMaterial
              )
            )
              throw Error("Unsupported 3cpp material: " + m.type);
            const z = new Vector3()
              .setFromMatrixPosition(o.matrixWorld)
              .applyMatrix4(view).z;
            queue.push({ o, m, group, z });
          }
        }
      });
      if (this.backend.sortQueue) this.backend.sortQueue(queue);
      else
        queue.sort(
          (a, b) =>
            a.m.transparent - b.m.transparent ||
            a.o.renderOrder - b.o.renderOrder ||
            (a.m.transparent ? a.z - b.z : b.z - a.z),
        );
      ambient.toArray(d, 56);
      dir.toArray(d, 64);
      if (sun)
        sun.color
          .clone()
          .multiplyScalar(sun.intensity / Math.PI)
          .toArray(d, 60);
      const bg = (scene.background ?? this.clearColor)
        .clone()
        .convertLinearToSRGB();
      const backend = this.backend;
      this._background = !!scene.background;
      backend.begin(
        this.domElement.width,
        this.domElement.height,
        bg.r,
        bg.g,
        bg.b,
        scene.background ? 1 : this.alpha,
        this,
      );
      try {
        if (!this._white) {
          backend.texture(0, 1, 1, new Uint8Array([255, 255, 255, 255]), false);
          this._white = true;
        }
        for (const { o, m, group } of queue) {
          const g = o.geometry,
            wire = !!m.wireframe;
          o.onBeforeRender(this, scene, camera, g, m, group);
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
              if (skin && count === undefined)
                throw Error("Unsupported skin attributes");
              if (count !== undefined) return count;
              const [v, ix] = pack(g, wire, o.isLineLoop);
              backend.upload(id, v, ix);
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
          if (size <= 0) continue;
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
          d[67] = m.isMeshLambertMaterial
            ? 2
            : +(o.isMesh && !m.isMeshBasicMaterial);
          const ior = m.ior ?? 1.5;
          d[76] = Math.min(
            1,
            ((ior - 1) / (ior + 1)) ** 2 * (m.specularIntensity ?? 1),
          );
          d[77] = m.clearcoat ?? 0;
          d[78] = m.clearcoatRoughness ?? 0;
          const { id: program, attributes, units } = this.program(m, this, d);
          if (m.isShaderMaterial)
            backend.bindSamplers?.(program, m.uniforms, (t) => this._map(t));
          if (units) backend.maps(program, m, units, (t) => this._map(t));
          const bindings = attributes.map(({ name, size }) => {
            const a = g.attributes[name];
            if (!a?.isInstancedBufferAttribute || a.itemSize !== size)
              throw Error("Expected instanced attribute " + name);
            return a;
          });
          const firstSlot = 128 + (32 - bindings.length) * 4;
          if (
            !m.isShaderMaterial &&
            bindings.length &&
            d[79] * 16 + 128 > firstSlot
          )
            throw Error("Instance data overlaps active lights");
          const savedLights =
            d[79] * 16 + 128 > firstSlot ? d.slice(firstSlot) : null;
          const instances = o.isInstancedMesh
            ? o.count
            : g.isInstancedBufferGeometry
              ? Math.min(g.instanceCount, ...bindings.map((a) => a.count))
              : 1;
          if (!Number.isSafeInteger(instances) || instances < 0)
            throw Error("Invalid instance count");
          if (m.isLineDashedMaterial) {
            d[96] = m.scale;
            d[97] = m.dashSize;
            d[98] = m.gapSize;
          }
          d[63] =
            +m.vertexColors +
            (this.target && this.target.texture.colorSpace !== SRGBColorSpace
              ? 2
              : 0);
          d[72] = m.alphaTest;
          d[75] = (m.size ?? 1) * this.ratio;
          const matrix = new Matrix4(),
            tint = new Color();
          for (let i = 0; i < instances; i++) {
            bindings.forEach((a, slot) => {
              for (let j = 0; j < a.itemSize; j++)
                d[128 + (31 - slot) * 4 + j] = a.getComponent(i, j);
            });
            if (o.isInstancedMesh) {
              o.getMatrixAt(i, matrix);
              matrix.premultiply(o.matrixWorld);
            } else matrix.copy(o.matrixWorld);
            o.modelViewMatrix.multiplyMatrices(view, matrix);
            if (o.isSprite) {
              const e = o.modelViewMatrix.elements,
                sx = Math.hypot(e[0], e[1], e[2]),
                sy = Math.hypot(e[4], e[5], e[6]);
              const c = Math.cos(m.rotation),
                s = Math.sin(m.rotation);
              e[0] = sx * c;
              e[1] = sx * s;
              e[2] = 0;
              e[4] = -sy * s;
              e[5] = sy * c;
              e[6] = 0;
              e[12] += (0.5 - o.center.x) * e[0] + (0.5 - o.center.y) * e[4];
              e[13] += (0.5 - o.center.x) * e[1] + (0.5 - o.center.y) * e[5];
            }
            o.normalMatrix.getNormalMatrix(o.modelViewMatrix);
            d.set(o.modelViewMatrix.elements, 16);
            d.set(new Matrix4().setFromMatrix3(o.normalMatrix).elements, 32);
            if (o.instanceColor) {
              o.getColorAt(i, tint);
              tint.multiply(m.color);
            } else tint.copy(m.color);
            tint.toArray(d, 48);
            d.set(matrix.elements, 80);
            backend.draw(
              program,
              mesh.id,
              texture,
              d,
              flags + (matrix.determinant() < 0 ? 32 : 0),
              mode,
              first,
              size,
            );
            stats.calls++;
            if (mode === 0) stats.triangles += size / 3;
          }
          if (savedLights) d.set(savedLights, firstSlot);
          o.onAfterRender(this, scene, camera, g, m, group);
        }
      } finally {
        backend.end();
      }
    }
  };
}

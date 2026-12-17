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
        uv?.getX(i) ?? 0,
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
      this.shadowMap = { enabled: false };
      this.uniform = new Float32Array(drawFloats);
      this.program = materialPrograms(this.backend);
      this._white = false;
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
      stats.calls = stats.triangles = 0;
      stats.frame++;
      const d = this.uniform;
      d.fill(0);
      d.set(camera.projectionMatrix.elements);
      const fog = scene.fog;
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
        } else if (
          o.isLight ||
          o.isSprite ||
          o.isSkinnedMesh ||
          o.isBatchedMesh
        )
          throw Error("Unsupported 3cpp object: " + o.type);
        else if (o.isMesh || o.isLine || o.isPoints) {
          if (o.frustumCulled && !frustum.intersectsObject(o)) return;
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
                m.isPointsMaterial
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
      backend.begin(
        this.domElement.width,
        this.domElement.height,
        bg.r,
        bg.g,
        bg.b,
        scene.background ? 1 : this.alpha,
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
          const mesh = this._resource(
            g,
            wire ? "wire" : o.isLineLoop ? "loop" : "solid",
            version,
            (id) => {
              const [v, ix] = pack(g, wire, o.isLineLoop);
              backend.upload(id, v, ix);
              return ix.length;
            },
          );
          const t = m.map;
          const texture = t?.image
            ? this._resource(t, "map", t.version, (id) =>
                backend.texture(
                  id,
                  t.image.width,
                  t.image.height,
                  pixels(t),
                  t.colorSpace === SRGBColorSpace,
                ),
              ).id
            : 0;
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
            16 * (m.side === DoubleSide);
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
          const program = this.program(m, this, d);
          d[63] = +m.vertexColors;
          d[72] = m.alphaTest;
          d[75] = (m.size ?? 1) * this.ratio;
          const matrix = new Matrix4(),
            tint = new Color();
          for (let i = 0; i < (o.isInstancedMesh ? o.count : 1); i++) {
            if (o.isInstancedMesh) {
              o.getMatrixAt(i, matrix);
              matrix.premultiply(o.matrixWorld);
            } else matrix.copy(o.matrixWorld);
            o.modelViewMatrix.multiplyMatrices(view, matrix);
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
          o.onAfterRender(this, scene, camera, g, m, group);
        }
      } finally {
        backend.end();
      }
    }
  };
}

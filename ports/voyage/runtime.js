import { billboard, drawBelt } from "./belt.js";
import * as N from "../../src/core.js";
import { boundPipeline } from "../../src/pipeline.js";
const programs = await (await fetch("/assets/programs.json")).json();
for (const id of ["Gy17", "Gy18"]) {
  programs[id + "Disk"] = billboard(programs[id]);
  programs[id + "Near"] = programs[id];
}
let counters = {},
  slots = {};
export function begin(key, obj) {
  const id = key + (counters[key] = (counters[key] || 0) + 1);
  slots[id] = obj;
  return id;
}
// GPU expressions have already been lowered to GLSL. The CPU retains only
// their mutable input slots and the compute dispatch size.
export const compiled = new Proxy(
  function () {
    return compiled;
  },
  {
    get(_, k) {
      if (k === "compute") return (count) => ({ count, dispose() {} });
      if (k === "then") return undefined;
      return compiled;
    },
  },
);
export function slot(name, value) {
  const obj = new Proxy(
    { value, array: value },
    {
      get(t, k) {
        return k in t ? t[k] : compiled;
      },
    },
  );
  begin(name, obj);
  return obj;
}
export function textureSlot(value) {
  return slot("QF", value);
}
export class Volume extends N.DataTexture {
  constructor(data, w, h, d) {
    super(data, w, h);
    this.isData3DTexture = true;
    this.image.depth = d;
    begin("zr", this);
  }
}
export class Target {
  constructor(width, height, opts = {}) {
    Object.assign(this, { width, height, depthBuffer: true, samples: 0 }, opts);
    this.id = begin("Lr", this);
    this.textures = Array.from(
      { length: opts.count || 1 },
      (_, i) =>
        (slots[this.id + "." + i] = {
          target: this,
          type: 1009,
          format: 1023,
          minFilter: 1006,
          magFilter: 1006,
          ...opts,
        }),
    );
    this.texture = this.textures[0];
  }
  setSize(w, h) {
    if (w !== this.width || h !== this.height) {
      this.dispose();
      this.width = w;
      this.height = h;
    }
  }
  dispose() {
    this.release?.();
    this.release = null;
  }
}
export class Material extends N.MeshBasicMaterial {
  constructor(opts) {
    super(opts);
    this.key = begin("Gy", this);
  }
}
const quad = new N.BufferGeometry();
quad.setAttribute(
  "position",
  new N.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3),
);
quad.setAttribute("uv", new N.Float32BufferAttribute([0, -1, 0, 1, 2, 1], 2));
export class Quad extends N.Mesh {
  constructor(mat) {
    super(quad, mat);
    this.camera = new N.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }
  render(renderer) {
    renderer.render(this, this.camera);
  }
}
export class Gpu {
  constructor({ canvas }) {
    counters = {};
    slots = {};
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false });
    this.backend = { gl, isWebGLBackend: true };
    this.gl = gl;
    this.domElement = canvas;
    this.debug = {};
    this.coordinateSystem = 2000;
    this.autoClear = true;
    this.pipe = boundPipeline(gl);
    canvas.dataset.pipeline = "3cpp";
    canvas.pipelineStats = this.pipe.stats;
    gl.getExtension("EXT_color_buffer_float");
    gl.getExtension("OES_texture_float_linear");
    gl.getExtension("EXT_float_blend");
    this.target = null;
    this.cache = new Map();
    this.resources = new WeakMap();
    this.arrays = new WeakMap();
  }
  async init() {}
  setSize(w, h) {
    this.domElement.width = w;
    this.domElement.height = h;
  }
  setClearColor(c, a) {
    this.gl.clearColor(0, 0, 0, a);
  }
  getRenderTarget() {
    return this.target;
  }
  getActiveCubeFace() {
    return 0;
  }
  getActiveMipmapLevel() {
    return 0;
  }
  setRenderTarget(t) {
    this.target = t;
  }
  dispose() {
    this.pipe.dispose();
  }
  async computeAsync({ count }) {
    const gl = this.gl,
      spec = programs[count === 128 ** 3 ? "kernel326852" : "kernel226986"];
    const p = this.pipe.link(
      this.pipe.stage(gl.VERTEX_SHADER, spec.vs),
      this.pipe.stage(
        gl.FRAGMENT_SHADER,
        "#version 300 es\nprecision highp float;void main(){}",
      ),
      spec.outputs,
    );
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    const b = gl.createBuffer();
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, b);
    gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, count * 4, gl.STREAM_READ);
    gl.vertexAttribI4ui(0, 0, 0, 0, 0);
    gl.enable(gl.RASTERIZER_DISCARD);
    this.pipe.compute(count, true);
    gl.disable(gl.RASTERIZER_DISCARD);
    const arr = slots["buffer" + counters.buffer].value;
    gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, arr);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.deleteBuffer(b);
  }
  async getArrayBufferAsync(arr) {
    return arr.buffer;
  }
  program(key) {
    if (this.cache.has(key)) return this.cache.get(key);
    const gl = this.gl,
      s = programs[key];
    if (!s) throw Error("Missing program " + key);
    const p = this.pipe.link(
      this.pipe.stage(gl.VERTEX_SHADER, s.vs),
      this.pipe.stage(gl.FRAGMENT_SHADER, s.fs),
    );
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw Error(key + gl.getProgramInfoLog(p));
    gl.useProgram(p);
    let unit = 0,
      index = 0;
    const bindings = s.bindings.map((b) => {
      if (b.uniforms || b.n) {
        const buffer = gl.createBuffer(),
          data = new Float32Array(b.size / 4 || b.n);
        gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, b.name), index);
        return {
          ...b,
          buffer,
          data,
          bits: new Uint32Array(data.buffer),
          index: index++,
        };
      }
      gl.uniform1i(gl.getUniformLocation(p, b.name), unit);
      return { ...b, unit: unit++ };
    });
    const entry = { p, bindings, attrs: s.attrs };
    this.cache.set(key, entry);
    return entry;
  }
  texture(t) {
    const gl = this.gl;
    if (!t) throw Error("Missing texture");
    const { width: w, height: h, data, depth } = t.image || t.target;
    const target = depth ? gl.TEXTURE_3D : gl.TEXTURE_2D;
    let old = this.resources.get(t);
    if (old && old.version === t.version && old.w === w && old.h === h) {
      gl.bindTexture(target, old.handle);
      return old;
    }
    const handle = old?.handle || gl.createTexture();
    gl.bindTexture(target, handle);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const ch = t.format === 1028 ? 0 : t.format === 1030 ? 1 : 2,
      format = [gl.RED, gl.RG, gl.RGBA][ch],
      type =
        t.type === 1015
          ? gl.FLOAT
          : t.type === 1016
            ? gl.HALF_FLOAT
            : gl.UNSIGNED_BYTE;
    const internal = (
      type === gl.FLOAT
        ? [gl.R32F, gl.RG32F, gl.RGBA32F]
        : type === gl.HALF_FLOAT
          ? [gl.R16F, gl.RG16F, gl.RGBA16F]
          : [gl.R8, gl.RG8, gl.RGBA8]
    )[ch];
    if (depth)
      gl.texImage3D(target, 0, internal, w, h, depth, 0, format, type, data);
    else
      gl.texImage2D(target, 0, internal, w, h, 0, format, type, data || null);
    for (const a of ["S", "T", "R"])
      gl.texParameteri(
        target,
        gl["TEXTURE_WRAP_" + a],
        t["wrap" + a] === 1000 ? gl.REPEAT : gl.CLAMP_TO_EDGE,
      );
    gl.texParameteri(
      target,
      gl.TEXTURE_MIN_FILTER,
      t.minFilter === 1008
        ? gl.LINEAR_MIPMAP_LINEAR
        : t.minFilter === 1006
          ? gl.LINEAR
          : gl.NEAREST,
    );
    gl.texParameteri(
      target,
      gl.TEXTURE_MAG_FILTER,
      t.magFilter === 1006 ? gl.LINEAR : gl.NEAREST,
    );
    if (t.generateMipmaps) gl.generateMipmap(target);
    const entry = { handle, version: t.version, internal, w, h };
    this.resources.set(t, entry);
    return entry;
  }
  framebuffer(t) {
    const gl = this.gl;
    if (t.fb) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.ms || t.fb);
      return;
    }
    let buffers = [];
    t.fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    const attachments = t.textures.map((tex, i) => {
      const slot = gl.COLOR_ATTACHMENT0 + i;
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        slot,
        gl.TEXTURE_2D,
        this.texture(tex).handle,
        0,
      );
      return slot;
    });
    const rb = (format, slot) => {
      let b = gl.createRenderbuffer();
      buffers.push(b);
      gl.bindRenderbuffer(gl.RENDERBUFFER, b);
      gl.renderbufferStorageMultisample(
        gl.RENDERBUFFER,
        t.samples,
        format,
        t.width,
        t.height,
      );
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, b);
    };
    if (t.samples) {
      t.ms = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.ms);
      attachments.forEach((a, i) =>
        rb(this.resources.get(t.textures[i]).internal, a),
      );
    }
    gl.drawBuffers(attachments);
    if (t.depthBuffer) rb(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error("Incomplete framebuffer " + t.id);
    t.release = () => {
      for (const tex of t.textures) {
        gl.deleteTexture(this.resources.get(tex).handle);
        this.resources.delete(tex);
      }
      for (const b of buffers) gl.deleteRenderbuffer(b);
      gl.deleteFramebuffer(t.fb);
      if (t.ms) gl.deleteFramebuffer(t.ms);
      t.fb = t.ms = null;
    };
  }
  clear() {
    const gl = this.gl;
    if (this.target) this.framebuffer(this.target);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }
  render(scene, camera) {
    const gl = this.gl,
      screen = !this.target;
    if (screen && !this.screen) {
      this.screen = new Target(gl.canvas.width, gl.canvas.height, {
        type: 1016,
      });
      this.final = new Quad({
        key: "present",
        depthTest: false,
        depthWrite: false,
      });
    }
    if (screen) this.screen.setSize(gl.canvas.width, gl.canvas.height);
    const t = this.target || this.screen;
    this.framebuffer(t);
    gl.viewport(0, 0, t.width, t.height);
    if (this.autoClear) this.clear();
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    const list = [];
    scene.traverseVisible((o) => {
      if (o.isMesh && o.material.visible !== false) list.push(o);
    });
    list.sort(
      (a, b) =>
        Number(!!a.material.transparent) - Number(!!b.material.transparent) ||
        a.renderOrder - b.renderOrder,
    );
    for (const obj of list) this.draw(obj, camera, t);
    if (t.ms) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.ms);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb);
      const slots = t.textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i);
      for (const slot of slots) {
        gl.readBuffer(slot);
        gl.drawBuffers(slots.map((a) => (a === slot ? a : gl.NONE)));
        gl.blitFramebuffer(
          0,
          0,
          t.width,
          t.height,
          0,
          0,
          t.width,
          t.height,
          gl.COLOR_BUFFER_BIT,
          gl.NEAREST,
        );
      }
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.drawBuffers(slots);
    }
    for (const tex of t.textures)
      if (tex.generateMipmaps) {
        this.texture(tex);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    if (screen) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.draw(this.final, this.final.camera, t);
    }
  }
  attribute(a, kind) {
    const gl = this.gl;
    let item = this.resources.get(a);
    if (!item) {
      item = { buffer: gl.createBuffer() };
      this.resources.set(a, item);
    }
    gl.bindBuffer(kind, item.buffer);
    if (item.version !== a.version) {
      if (item.bytes === a.array.byteLength && a.updateRanges?.length) {
        for (const { start, count } of a.updateRanges)
          if (count > 0)
            gl.bufferSubData(
              kind,
              start * a.array.BYTES_PER_ELEMENT,
              a.array,
              start,
              count,
            );
      } else {
        gl.bufferData(kind, a.array, a.usage || gl.STATIC_DRAW);
        item.bytes = a.array.byteLength;
      }
      a.clearUpdateRanges?.();
      item.version = a.version;
    }
  }
  draw(obj, camera, t) {
    const gl = this.gl,
      m = obj.material,
      g = obj.geometry,
      key = m.key;
    const count = Math.min(
        g.drawRange?.count ?? Infinity,
        (g.index || g.attributes.position).count - (g.drawRange?.start || 0),
      ),
      instances = obj.isInstancedMesh
        ? obj.count
        : g.isInstancedBufferGeometry
          ? g.instanceCount
          : 1;
    if (!count || !instances) return;
    if (key === "Gy17" || key === "Gy18") return drawBelt(this, obj, camera, t);
    const { p, bindings, attrs } = this.program(key);
    gl.useProgram(p);
    let arr = 0;
    for (const b of bindings) {
      if (!b.data) {
        let tex = slots[b.tex];
        if (key === "present") tex = t.texture;
        if (key === "Gy29" && b.ref === "QF13") tex = slots.QF12.value;
        if (key === "Gy29" && b.ref === "QF14") tex = slots.QF13.value;
        if (key === "Gy30" && ["QF11", "QF12"].includes(b.ref))
          tex = slots[b.ref === "QF11" ? "QF10" : "QF11"].value;
        if (key === "Gy6" && b.ref === "QF4") tex = slots.QF2.value;
        if (key === "Gy31" && b.ref === "QF5") tex = slots.QF3.value;
        gl.activeTexture(gl.TEXTURE0 + b.unit);
        this.texture(tex);
        continue;
      }
      if (b.n) {
        const values =
          key === "Gy9" || key === "Gy10"
            ? obj.instanceMatrix.array
            : slots["rI" + (key === "Gy22" ? [3, 1, 2][arr++] : 4 + arr++)]
                .value;
        if (ArrayBuffer.isView(values)) b.data.set(values);
        else values.forEach((v, i) => v.toArray(b.data, i * 4));
      } else
        for (const [name, offset, ref, type, constant, role] of b.uniforms) {
          let v = ref ? slots[ref].value : constant;
          if (!ref) {
            if (name === "cameraProjectionMatrix") v = camera.projectionMatrix;
            else if (name === "cameraViewMatrix") v = camera.matrixWorldInverse;
            else if (name === "cameraNear") v = camera.near;
            else if (name === "cameraFar") v = camera.far;
            else if (role === "world") v = obj.matrixWorld;
            else if (type === "vec2") v = [t.width, t.height];
            else if (type === "mat3" && !(obj instanceof Quad))
              v = new N.Matrix3().getNormalMatrix(obj.matrixWorld);
          }
          if (type === "uint" || type === "int") b.bits[offset] = Number(v);
          else if (type === "float") b.data[offset] = v;
          else if (type === "mat3") {
            let a = v.elements || v;
            for (let i = 0; i < 9; i++)
              b.data[offset + i + Math.floor(i / 3)] = a[i];
          } else if (v.toArray) v.toArray(b.data, offset);
          else b.data.set(v, offset);
        }
      gl.bindBufferBase(gl.UNIFORM_BUFFER, b.index, b.buffer);
      gl.bufferData(gl.UNIFORM_BUFFER, b.data, gl.DYNAMIC_DRAW);
    }
    const toggle = (cap, on) => (on ? gl.enable(cap) : gl.disable(cap));
    toggle(gl.DEPTH_TEST, m.depthTest !== false);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(m.depthWrite !== false);
    toggle(gl.SAMPLE_ALPHA_TO_COVERAGE, m.alphaToCoverage);
    toggle(gl.CULL_FACE, m.side !== 2);
    gl.cullFace(m.side === 1 ? gl.FRONT : gl.BACK);
    toggle(gl.BLEND, m.blending === 5 || m.transparent);
    const factor = (f) =>
      ({
        200: gl.ZERO,
        201: gl.ONE,
        204: gl.SRC_ALPHA,
        205: gl.ONE_MINUS_SRC_ALPHA,
      })[f];
    gl.blendFuncSeparate(
      factor(m.blendSrc) ?? gl.SRC_ALPHA,
      factor(m.blendDst) ?? gl.ONE_MINUS_SRC_ALPHA,
      factor(m.blendSrcAlpha) ?? gl.ONE,
      factor(m.blendDstAlpha ?? m.blendDst) ?? gl.ONE_MINUS_SRC_ALPHA,
    );
    let arrays = this.arrays.get(obj);
    if (!arrays) {
      arrays = new Map();
      this.arrays.set(obj, arrays);
    }
    let record = arrays.get(p);
    const current = (name) =>
      name === "?" ? obj.instanceMatrix : g.attributes[name];
    if (
      record &&
      (record.index !== g.index ||
        attrs.some(([name], i) => current(name) !== record.attrs[i]))
    ) {
      gl.deleteVertexArray(record.vao);
      record = null;
    }
    if (record) {
      gl.bindVertexArray(record.vao);
      for (const a of record.attrs)
        if (this.resources.get(a)?.version !== a.version)
          this.attribute(a, gl.ARRAY_BUFFER);
      if (g.index && this.resources.get(g.index)?.version !== g.index.version)
        this.attribute(g.index, gl.ELEMENT_ARRAY_BUFFER);
    } else {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      arrays.set(p, {
        vao,
        index: g.index,
        attrs: attrs.map(([name]) => current(name)),
      });
      let column = 0;
      attrs.forEach(([name, size], i) => {
        const a = name === "?" ? obj.instanceMatrix : g.attributes[name];
        if (!a) throw Error(key + " missing " + name);
        this.attribute(a, gl.ARRAY_BUFFER);
        gl.enableVertexAttribArray(i);
        const type =
          a.array instanceof Uint8Array
            ? gl.UNSIGNED_BYTE
            : a.array instanceof Uint16Array
              ? gl.UNSIGNED_SHORT
              : gl.FLOAT;
        gl.vertexAttribPointer(
          i,
          size,
          type,
          a.normalized,
          name === "?" ? 64 : 0,
          name === "?" ? 16 * column++ : 0,
        );
        gl.vertexAttribDivisor(i, a.isInstancedBufferAttribute ? 1 : 0);
      });
      if (g.index) this.attribute(g.index, gl.ELEMENT_ARRAY_BUFFER);
    }
    const first = g.drawRange?.start || 0;
    if (
      key === "Gy12" &&
      !first &&
      count === (g.index || g.attributes.position).count &&
      instances === 1
    ) {
      this.clip ??= new N.Matrix4();
      this.pipe.drawMeshlets(
        g.attributes.position,
        this.clip
          .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
          .multiply(obj.matrixWorld),
        g.index,
      );
    } else
      this.pipe.draw(
        gl.TRIANGLES,
        first * (g.index?.array.BYTES_PER_ELEMENT || 1),
        count,
        g.index
          ? g.index.array instanceof Uint32Array
            ? gl.UNSIGNED_INT
            : gl.UNSIGNED_SHORT
          : 0,
        instances > 1 ? instances : 0,
      );
    gl.bindVertexArray(null);
  }
}

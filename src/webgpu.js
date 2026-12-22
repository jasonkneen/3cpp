// WebGPU backend. It takes the same GLSL the WebGL backend compiles, rewrites
// it into the Vulkan dialect and has naga translate that to WGSL, so the two
// backends shade from one source.
import { NearestFilter, RepeatWrapping } from "./core.js";
import { drawFloats, mapSlots } from "./materials.js";
import { heap, scene, wasm } from "./native.js";
import { makeRenderer } from "./renderer.js";

let naga;
async function translator() {
  if (naga) return naga;
  const { instance } = await WebAssembly.instantiateStreaming(
    fetch(new URL("naga.wasm", import.meta.url)),
  );
  const wasm = instance.exports;
  const encoder = new TextEncoder(),
    decoder = new TextDecoder();
  return (naga = (source, vertex) => {
    const bytes = encoder.encode(source);
    const pointer = wasm.reserve(bytes.length);
    new Uint8Array(wasm.memory.buffer, pointer, bytes.length).set(bytes);
    const ok = wasm.translate(pointer, bytes.length, vertex ? 1 : 0);
    wasm.release(pointer, bytes.length);
    const text = decoder.decode(
      new Uint8Array(wasm.memory.buffer, wasm.output(), wasm.output_length()),
    );
    if (!ok) throw Error("3cpp shader translation failed\n" + text);
    // GLSL allows derivatives inside branches; WGSL only warns once told to.
    return "diagnostic(off,derivative_uniformity);\n" + text;
  });
}

// std140 size and alignment, which WGSL shares for these types.
const LAYOUT = {
  float: [4, 4],
  int: [4, 4],
  uint: [4, 4],
  bool: [4, 4],
  vec2: [8, 8],
  vec3: [12, 16],
  vec4: [16, 16],
  mat3: [48, 16],
  mat4: [64, 16],
};
const SAMPLER =
  /^[ \t]*uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?(sampler\w+)\s+(\w+)\s*;/gm;
const LOOSE =
  /^[ \t]*uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?(\w+)\s+([^;{]+);/gm;

// Both stages share one binding table: the draw block, the light block, the
// loose uniforms gathered into a block of their own, then each texture with
// its sampler.
const FRAME = "uniform vec2 gpuFrame;\n";
function interface_(vs, fs) {
  const samplers = [],
    members = [];
  for (const source of [vs, fs]) {
    for (const [, type, name] of source.matchAll(SAMPLER))
      if (!samplers.some((s) => s.name === name)) samplers.push({ type, name });
    for (const [, type, names] of source.replace(SAMPLER, "").matchAll(LOOSE))
      for (const item of names.split(",")) {
        const [, name, count] = item.trim().match(/^(\w+)(?:\[(\d+)\])?$/);
        if (!LAYOUT[type]) throw Error("Unsupported shader uniform " + name);
        if (!members.some((m) => m.name === name))
          members.push({ type, name, count: count ? Number(count) : 0 });
      }
  }
  let offset = 0;
  for (const m of members) {
    let [size, align] = LAYOUT[m.type];
    if (m.count) {
      if (align < 16) throw Error("Unsupported uniform array " + m.name);
      m.stride = Math.ceil(size / 16) * 16;
      size = m.stride * m.count;
    }
    offset = Math.ceil(offset / align) * align;
    m.offset = offset;
    offset += size;
  }
  samplers.forEach((s, i) => (s.binding = 3 + 2 * i));
  return { samplers, members, size: Math.max(16, Math.ceil(offset / 16) * 16) };
}

function vulkan(source, vertex, { samplers, members }, varyings) {
  let text = source
    .replace("#version 300 es", "#version 450")
    .replace(/precision\s+\w+\s+\w+\s*;/g, "")
    .replace(/layout\(std140\)\s*uniform\s+Draw\b/, (m) =>
      m.replace("std140", "std140,set=0,binding=0"),
    )
    .replace(/layout\(std140\)\s*uniform\s+LocalLights\b/, (m) =>
      m.replace("std140", "std140,set=0,binding=1"),
    )
    .replace(SAMPLER, (_, type, name) => {
      const { binding } = samplers.find((s) => s.name === name);
      const shadow = type.endsWith("Shadow");
      const kind = type.slice(7).replace("Shadow", "");
      return (
        `layout(set=0,binding=${binding}) uniform texture${kind} ${name}_t;` +
        `layout(set=0,binding=${binding + 1}) uniform sampler${shadow ? "Shadow" : ""} ${name}_s;\n` +
        `#define ${name} ${type}(${name}_t,${name}_s)\n`
      );
    })
    .replace(LOOSE, "");
  const block = members
    .map(
      (m) =>
        (m.type === "bool" ? "uint " + m.name + "_u" : m.type + " " + m.name) +
        (m.count ? "[" + m.count + "]" : "") +
        ";",
    )
    .join("");
  const flags = members
    .filter((m) => m.type === "bool")
    .map((m) => `#define ${m.name} (${m.name}_u!=0u)\n`)
    .join("");
  // Rows count downwards in WebGPU. An offscreen target is drawn upside
  // down so its texture reads as WebGL's would, and gpuFrame carries that
  // sign with the target height for fragment coordinates.
  const coord = vertex
    ? ""
    : "vec4 glFragCoord(){vec4 c=gl_FragCoord;return vec4(c.x,gpuFrame.x>0.?gpuFrame.y-c.y:c.y,c.zw);}\n";
  text = text
    .replace(/\bgl_FragCoord\b/g, "glFragCoord()")
    .replace(
      "\n",
      `\nlayout(std140,set=0,binding=2) uniform Loose {${block}};\n${flags}${coord}`,
    );
  // Varyings pair up by name; WebGPU pairs them by location.
  text = text.replace(
    /^([ \t]*)((?:flat\s+)?)(in|out)\s+(\w+)\s+(\w+)\s*;/gm,
    (all, indent, flat, io, type, name) => {
      if (vertex === (io === "in")) return all;
      if (!varyings.has(name)) varyings.set(name, varyings.size);
      return `${indent}layout(location=${varyings.get(name)}) ${flat}${io} ${type} ${name};`;
    },
  );
  text = text
    .replace(/\bgl_VertexID\b/g, "gl_VertexIndex")
    .replace(/\bgl_InstanceID\b/g, "gl_InstanceIndex")
    .replace(/gl_PointSize\s*=[^;]*;/g, "");
  // Depth runs from zero in WebGPU, and its rows count downwards.
  if (vertex)
    return (
      text.replace(/void\s+main\s*\(\s*(void)?\s*\)/, "void glMain()") +
      "\nvoid main(){glMain();gl_Position.z=.5*(gl_Position.z+gl_Position.w);gl_Position.y*=gpuFrame.x;}\n"
    );
  // The backdrop of a canvas pass is stored top row first.
  return text
    .replace(/\bdFdy\s*\(/g, "-gpuFrame.x*dFdy(")
    .replace(
      /textureLod\(transmissionMap,(\w+),/g,
      "textureLod(transmissionMap,vec2($1.x,gpuFrame.x>0.?1.-$1.y:$1.y),",
    );
}

const TOPOLOGY = ["triangle-list", "line-list", "point-list", "line-strip"];
const VIEW = { "2D": "2d", "3D": "3d", Cube: "cube" };

function connect(canvas, opts) {
  let device, context, format, translate;
  const meshes = new Map(),
    textures = new Map(),
    programs = new Map();
  let lights = new Float32Array(4096);
  let commands = [],
    pass = null;
  // Per-draw uniforms and constant attributes are staged here and uploaded
  // once, before the pass that reads them is encoded.
  const staging = { uniform: new Uint8Array(1 << 16), used: 0, buffer: null };
  const constants = { data: new Float32Array(1 << 10), used: 0, buffer: null };
  const pending = [];
  let lightBuffer, fallback;

  function grow(stage, bytes) {
    if (stage.used + bytes <= stage.uniform.length) return;
    const next = new Uint8Array(
      Math.max(stage.uniform.length * 2, stage.used + bytes),
    );
    next.set(stage.uniform);
    stage.uniform = next;
  }
  function stage(bytes) {
    const offset = Math.ceil(staging.used / 256) * 256;
    staging.used = offset;
    grow(staging, bytes.length);
    staging.uniform.set(bytes, offset);
    staging.used = offset + bytes.length;
    return offset;
  }

  const samplers = new Map();
  function sampler(t, mips, shadow) {
    const wrap = (mode) =>
      mode === RepeatWrapping ? "repeat" : "clamp-to-edge";
    const near = (f) => (f === NearestFilter ? "nearest" : "linear");
    const desc = shadow
      ? { magFilter: "linear", minFilter: "linear", compare: "less-equal" }
      : {
          addressModeU: wrap(t?.wrapS),
          addressModeV: wrap(t?.wrapT),
          addressModeW: wrap(t?.wrapR),
          magFilter: near(t?.magFilter),
          minFilter: near(t?.minFilter),
          mipmapFilter:
            mips && t?.minFilter !== NearestFilter ? "linear" : "nearest",
        };
    const key = JSON.stringify(desc);
    if (!samplers.has(key)) samplers.set(key, device.createSampler(desc));
    return samplers.get(key);
  }

  // WebGPU has no mip generation of its own: each level is drawn from the
  // one above it.
  let mipPipelines;
  function mipmaps(texture, format, levels) {
    mipPipelines ??= new Map();
    if (!mipPipelines.has(format)) {
      const module = device.createShaderModule({
        code: `@vertex fn v(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 return vec4f(f32(i32(i&1u)*4-1),f32(i32(i>>1u)*4-1),0.,1.);}
@group(0) @binding(0) var t:texture_2d<f32>;
@group(0) @binding(1) var s:sampler;
@fragment fn f(@builtin(position) p:vec4f)->@location(0) vec4f{
 return textureSampleLevel(t,s,p.xy/vec2f(max(vec2u(1u),textureDimensions(t)/2u)),0.);}`,
      });
      mipPipelines.set(
        format,
        device.createRenderPipeline({
          layout: "auto",
          vertex: { module },
          fragment: { module, targets: [{ format }] },
        }),
      );
    }
    const pipeline = mipPipelines.get(format);
    const smooth = device.createSampler({
      minFilter: "linear",
      magFilter: "linear",
    });
    const encoder = device.createCommandEncoder();
    for (let level = 1; level < levels; level++) {
      const draw = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: texture.createView({
              format,
              baseMipLevel: level,
              mipLevelCount: 1,
            }),
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      });
      draw.setPipeline(pipeline);
      draw.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            {
              binding: 0,
              resource: texture.createView({
                format,
                baseMipLevel: level - 1,
                mipLevelCount: 1,
              }),
            },
            { binding: 1, resource: smooth },
          ],
        }),
      );
      draw.draw(3);
      draw.end();
    }
    device.queue.submit([encoder.finish()]);
  }

  function put(id, record) {
    textures.get(id)?.texture.destroy();
    record.serial = ++put.serial;
    textures.set(id, record);
  }
  put.serial = 0;

  // A depth or unfilterable texture needs a different binding type from a
  // filterable one, so a program keeps one layout per mix it is given.
  function variant(program, ids) {
    const kinds = program.samplers
      .map((s, i) => {
        const record = textures.get(ids[i]);
        return s.shadow
          ? "c"
          : record?.dimension === s.dimension && record.plain
            ? "u"
            : "f";
      })
      .join("");
    let made = program.variants.get(kinds);
    if (made) return made;
    const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const entries = [
      { binding: 0, visibility: both, buffer: { hasDynamicOffset: true } },
      { binding: 1, visibility: both, buffer: {} },
      { binding: 2, visibility: both, buffer: { hasDynamicOffset: true } },
    ];
    program.samplers.forEach((s, i) =>
      entries.push(
        {
          binding: s.binding,
          visibility: both,
          texture: {
            sampleType: { c: "depth", u: "unfilterable-float", f: "float" }[
              kinds[i]
            ],
            viewDimension: s.dimension,
          },
        },
        {
          binding: s.binding + 1,
          visibility: both,
          sampler: {
            type: { c: "comparison", u: "non-filtering", f: "filtering" }[
              kinds[i]
            ],
          },
        },
      ),
    );
    const group = device.createBindGroupLayout({ entries });
    made = {
      kinds,
      group,
      layout: device.createPipelineLayout({ bindGroupLayouts: [group] }),
    };
    program.variants.set(kinds, made);
    return made;
  }

  function pipeline(program, layout, state, mode, mesh) {
    const slots = program.attributes
      .map((slot) => slot + ":" + (mesh.extra[slot]?.size ?? 0))
      .join();
    if (pass.flip) state ^= 32;
    const key = [
      layout.kinds,
      state,
      mode,
      slots,
      pass.format,
      pass.depth,
      pass.samples,
    ].join("|");
    let made = program.pipelines.get(key);
    if (made) return made;
    const buffers = [
      {
        arrayStride: 44,
        attributes: [
          { shaderLocation: 0, offset: 0, format: "float32x3" },
          { shaderLocation: 1, offset: 12, format: "float32x3" },
          { shaderLocation: 2, offset: 24, format: "float32x3" },
          { shaderLocation: 3, offset: 36, format: "float32x2" },
        ],
      },
    ];
    for (const slot of program.attributes) {
      const size = mesh.extra[slot]?.size;
      buffers.push({
        arrayStride: size ? size * 4 : 16,
        stepMode: size ? "vertex" : "instance",
        attributes: [
          {
            shaderLocation: 4 + slot,
            offset: 0,
            format: size
              ? ["float32", "float32x2", "float32x3", "float32x4"][size - 1]
              : "float32x4",
          },
        ],
      });
    }
    const blend =
      state & 64
        ? {
            color: { srcFactor: "src-alpha", dstFactor: "one" },
            alpha: { srcFactor: "src-alpha", dstFactor: "one" },
          }
        : state & 1
          ? {
              color: {
                srcFactor: "src-alpha",
                dstFactor: "one-minus-src-alpha",
              },
              alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
            }
          : undefined;
    made = device.createRenderPipeline({
      layout: layout.layout,
      vertex: { module: program.vertex, entryPoint: "main", buffers },
      fragment: {
        module: program.fragment,
        entryPoint: "main",
        targets: [{ format: pass.format, blend }],
      },
      primitive: {
        topology: TOPOLOGY[mode],
        stripIndexFormat: mode === 3 ? "uint32" : undefined,
        frontFace: state & 32 ? "cw" : "ccw",
        cullMode: state & 16 ? "none" : state & 8 ? "front" : "back",
      },
      depthStencil: {
        format: pass.depth,
        depthWriteEnabled: !(state & 6),
        depthCompare: state & 2 ? "always" : "less-equal",
      },
      multisample: { count: pass.samples },
    });
    program.pipelines.set(key, made);
    return made;
  }

  function write(program, name, value) {
    const m = program.members.get(name);
    if (!m || value == null) return;
    let v = value.elements ?? value.toArray?.() ?? value;
    if (Array.isArray(v) && typeof v[0] === "object")
      v = v.flatMap((item) => item.elements ?? item.toArray());
    if (typeof v === "number" || typeof v === "boolean") v = [Number(v)];
    const out =
      m.type === "int" || m.type === "bool" ? program.ints : program.floats;
    const width = { mat3: 3, mat4: 4 }[m.type] ? 0 : LAYOUT[m.type][0] / 4;
    const items = Math.max(1, m.count);
    const each = m.type === "mat3" ? 9 : m.type === "mat4" ? 16 : width;
    for (let i = 0; i < items && i * each < v.length; i++) {
      const at = (m.offset + i * (m.stride ?? 0)) / 4;
      if (m.type === "mat3")
        for (let c = 0; c < 3; c++)
          for (let r = 0; r < 3; r++)
            out[at + c * 4 + r] = v[i * 9 + c * 3 + r];
      else for (let j = 0; j < each; j++) out[at + j] = v[i * each + j];
    }
  }

  const backend = {
    name: "WebGPU",
    isWebGPUBackend: true,
    get device() {
      return device;
    },
    async init() {
      if (device) return;
      const adapter = await navigator.gpu?.requestAdapter();
      if (!adapter) throw Error("3cpp needs a WebGPU adapter");
      const features = ["float32-filterable"].filter((f) =>
        adapter.features.has(f),
      );
      device = await adapter.requestDevice({ requiredFeatures: features });
      backend.filterableFloat = features.length > 0;
      device.addEventListener("uncapturederror", (event) =>
        console.error("3cpp WebGPU: " + event.error.message),
      );
      translate = await translator();
      context = canvas.getContext("webgpu");
      format = navigator.gpu.getPreferredCanvasFormat();
      context.configure({
        device,
        format,
        alphaMode: opts.alpha ? "premultiplied" : "opaque",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        viewFormats: [],
      });
      lightBuffer = device.createBuffer({
        size: 16384,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const blank = (dimension, layers) => {
        const texture = device.createTexture({
          size: [1, 1, layers],
          dimension: dimension === "3d" ? "3d" : "2d",
          format: "rgba8unorm",
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        for (let layer = 0; layer < layers; layer++)
          device.queue.writeTexture(
            { texture, origin: [0, 0, layer] },
            new Uint8Array([255, 255, 255, 255]),
            {},
            [1, 1],
          );
        return texture.createView({ dimension });
      };
      fallback = {
        "2d": blank("2d", 1),
        "3d": blank("3d", 1),
        cube: blank("cube", 6),
      };
      const far = device.createTexture({
        size: [1, 1],
        format: "depth24plus",
        usage:
          GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      fallback.depth = far.createView();
      const encoder = device.createCommandEncoder();
      encoder
        .beginRenderPass({
          colorAttachments: [],
          depthStencilAttachment: {
            view: fallback.depth,
            depthClearValue: 1,
            depthLoadOp: "clear",
            depthStoreOp: "store",
          },
        })
        .end();
      device.queue.submit([encoder.finish()]);
      backend.maxTextureSize = device.limits.maxTextureDimension2D;
    },
    lights(data) {
      if (data.length) lights = Float32Array.from(data);
      pending.push(lights);
    },
    upload(id, vertices, indices) {
      const mesh = meshes.get(id) ?? { extra: [] };
      mesh.vertices?.destroy();
      mesh.indices?.destroy();
      const make = (data, usage) => {
        const buffer = device.createBuffer({
          size: Math.max(4, Math.ceil(data.byteLength / 4) * 4),
          usage: usage | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(buffer, 0, data);
        return buffer;
      };
      mesh.vertices = make(vertices, GPUBufferUsage.VERTEX);
      mesh.indices = make(Uint32Array.from(indices), GPUBufferUsage.INDEX);
      mesh.count = indices.length;
      meshes.set(id, mesh);
    },
    attribute(id, slot, a) {
      const mesh = meshes.get(id);
      const version = a.data?.version ?? a.version;
      const current = mesh.extra[slot];
      if (current?.a === a && current.version === version) return;
      current?.buffer?.destroy();
      if (a.isInstancedBufferAttribute) {
        mesh.extra[slot] = { a, version };
        return;
      }
      const array =
        a.array instanceof Float32Array && !a.data
          ? a.array
          : Float32Array.from({ length: a.count * a.itemSize }, (_, i) =>
              a.getComponent(Math.floor(i / a.itemSize), i % a.itemSize),
            );
      const buffer = device.createBuffer({
        size: Math.max(4, array.byteLength),
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(buffer, 0, array);
      mesh.extra[slot] = { a, version, buffer, size: a.itemSize };
    },
    instanceValue(slot, a, i) {
      const index = Math.floor(i / (a.meshPerAttribute ?? 1));
      backend.constant ??= [];
      backend.constant[slot] = [
        a.getX(index),
        a.itemSize > 1 ? a.getY(index) : 0,
        a.itemSize > 2 ? a.getZ(index) : 0,
        a.itemSize > 3 ? a.getW(index) : 1,
      ];
    },
    texture(id, w, h, data, srgb, source) {
      const authored =
        source?.image && source.mipmaps?.[0] === source.image
          ? source.mipmaps
          : null;
      const levels = authored
        ? authored.length
        : 1 + Math.floor(Math.log2(Math.max(w, h)));
      const pixelFormat = srgb ? "rgba8unorm-srgb" : "rgba8unorm";
      const texture = device.createTexture({
        size: [w, h],
        format: pixelFormat,
        mipLevelCount: levels,
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.RENDER_ATTACHMENT,
      });
      device.queue.writeTexture({ texture }, data, { bytesPerRow: w * 4 }, [
        w,
        h,
      ]);
      if (authored)
        authored
          .slice(1)
          .forEach(({ width, height, data }, i) =>
            device.queue.writeTexture(
              { texture, mipLevel: i + 1 },
              data,
              { bytesPerRow: width * 4 },
              [width, height],
            ),
          );
      else if (levels > 1) mipmaps(texture, pixelFormat, levels);
      put(id, {
        texture,
        view: texture.createView(),
        sampler: sampler(source, true),
        dimension: "2d",
      });
    },
    dataTexture(id, t) {
      const { data, width: w, height: h, depth: d = 1 } = t.image;
      let channels = data.length / (w * h * d),
        bytes = data;
      if (![1, 2, 3, 4].includes(channels))
        throw Error("Unsupported channel count " + channels);
      if (channels === 3) {
        // WebGPU has no three-channel formats.
        bytes = new data.constructor((data.length / 3) * 4);
        const one =
          data instanceof Float32Array
            ? 1
            : data instanceof Uint16Array
              ? 0x3c00
              : 255;
        for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
          bytes[j] = data[i];
          bytes[j + 1] = data[i + 1];
          bytes[j + 2] = data[i + 2];
          bytes[j + 3] = one;
        }
        channels = 4;
      }
      const kind =
        data instanceof Uint16Array
          ? "16float"
          : data instanceof Float32Array
            ? "32float"
            : "8unorm";
      const texture = device.createTexture({
        size: [w, h, d],
        dimension: t.isData3DTexture ? "3d" : "2d",
        format: ["", "r", "rg", "", "rgba"][channels] + kind,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      device.queue.writeTexture(
        { texture },
        bytes,
        {
          bytesPerRow: w * channels * bytes.BYTES_PER_ELEMENT,
          rowsPerImage: h,
        },
        [w, h, d],
      );
      put(id, {
        texture,
        view: texture.createView(),
        sampler: sampler(t, false),
        dimension: t.isData3DTexture ? "3d" : "2d",
        plain: kind === "32float" && !backend.filterableFloat,
      });
    },
    compile(id, vs, fs) {
      vs = vs.replace("\n", "\n" + FRAME);
      fs = fs.replace("\n", "\n" + FRAME);
      const shape = interface_(vs, fs);
      const varyings = new Map();
      const module = (source, vertex) =>
        device.createShaderModule({
          code: translate(vulkan(source, vertex, shape, varyings), vertex),
        });
      const vertex = module(vs, true),
        fragment = module(fs, false);
      for (const s of shape.samplers) {
        s.shadow = s.type.endsWith("Shadow");
        s.dimension = VIEW[s.type.slice(7).replace("Shadow", "")];
      }
      const data = new ArrayBuffer(shape.size);
      programs.set(id, {
        vertex,
        fragment,
        variants: new Map(),
        // Textures the material declares itself, as opposed to the ones the
        // renderer adds for shadows and probes with a precision qualifier.
        authored: Array.from(
          (vs + "\n" + fs).matchAll(/uniform\s+sampler[23]D\s+(\w+)\s*;/g),
          (m) => m[1],
        ).filter((x, i, a) => x !== "baseMap" && a.indexOf(x) === i),
        samplers: shape.samplers,
        members: new Map(shape.members.map((m) => [m.name, m])),
        bytes: new Uint8Array(data),
        floats: new Float32Array(data),
        ints: new Int32Array(data),
        attributes: Array.from(
          vs.matchAll(/layout\(location=(\d+)\)\s*in\s/g),
          (m) => Number(m[1]) - 4,
        ).filter((slot) => slot >= 0),
        bound: new Map(),
        pipelines: new Map(),
        groups: new Map(),
      });
    },
    uniforms(key, values, camera, renderer) {
      const program = programs.get(key);
      for (const name of program.members.keys())
        write(
          program,
          name,
          name === "toneMappingExposure"
            ? (renderer.toneMappingExposure ?? 1)
            : name === "logDepthBufFC"
              ? 2 / Math.log2(camera.far + 1)
              : name === "cameraPosition"
                ? camera.matrixWorld.elements.slice(12, 15)
                : name === "viewMatrix"
                  ? camera.matrixWorldInverse
                  : name === "isOrthographic"
                    ? !!camera.isOrthographicCamera
                    : values[name]?.value,
        );
    },
    bindSamplers(key, uniforms, resolve) {
      const program = programs.get(key);
      for (const name of program.authored) {
        const value = uniforms[name]?.value;
        if (!value) throw Error("Unbound texture " + name);
        program.bound.set(name, resolve(value));
      }
    },
    maps(key, material, units, resolve) {
      const program = programs.get(key);
      write(program, "mapStrength", [
        material.normalScale?.x ?? 1,
        material.normalScale?.y ?? 1,
        material.aoMapIntensity ?? 1,
      ]);
      for (let i = 0; i < units.length; i++) {
        if (units[i] !== i) continue;
        const texture = material[mapSlots[i]];
        if (texture.matrixAutoUpdate) texture.updateMatrix();
        write(program, "uvTransform" + i, texture.matrix);
        if (i) program.bound.set("detailMap" + i, resolve(texture));
      }
    },
    attachment(id, w, h, pixelFormat, source) {
      const texture = device.createTexture({
        size: [w, h],
        format: pixelFormat,
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.RENDER_ATTACHMENT |
          GPUTextureUsage.COPY_SRC,
      });
      const isDepth = pixelFormat.startsWith("depth");
      put(id, {
        texture,
        view: texture.createView(),
        sampler: sampler(source, false),
        dimension: "2d",
        depth: isDepth,
        plain: isDepth,
      });
    },
    // The attachments a pass on the current target writes.
    surface(renderer, r, g, b, a, clearColor, clearDepth) {
      const target = renderer.target;
      const record = target && renderer.targets.get(target);
      const w = target ? target.width : canvas.width,
        h = target ? target.height : canvas.height;
      let depthTexture =
        record?.depth != null && textures.get(record.depth).texture;
      // The canvas is drawn multisampled and resolved when antialiasing is on.
      const samples = !target && opts.antialias ? 4 : 1;
      if (!depthTexture) {
        const holder = record ?? backend;
        if (holder.ownDepth?.width !== w || holder.ownDepth.height !== h) {
          holder.ownDepth?.destroy();
          holder.ownColor?.destroy();
          const own = (pixelFormat) =>
            device.createTexture({
              size: [w, h],
              format: pixelFormat,
              sampleCount: samples,
              usage: GPUTextureUsage.RENDER_ATTACHMENT,
            });
          holder.ownDepth = own("depth24plus");
          holder.ownColor = samples > 1 ? own(format) : null;
        }
        depthTexture = holder.ownDepth;
      }
      const shown = !record && context.getCurrentTexture().createView();
      const scale = (v) =>
        v.toArray().map((n) => Math.floor(n * renderer.ratio));
      return {
        format: record ? textures.get(record.color).texture.format : format,
        depth: depthTexture.format,
        flip: !!target,
        samples,
        width: w,
        height: h,
        viewport: target ? target.viewport.toArray() : scale(renderer.viewport),
        scissor: target
          ? target.scissorTest && target.scissor.toArray()
          : renderer.scissorTest && scale(renderer.scissor),
        color: {
          view: record
            ? textures.get(record.color).view
            : samples > 1
              ? backend.ownColor.createView()
              : shown,
          resolveTarget: samples > 1 ? shown : undefined,
          clearValue: [r, g, b, a],
          loadOp: clearColor ? "clear" : "load",
          storeOp: "store",
        },
        depthStencil: {
          view: depthTexture.createView(),
          depthClearValue: 1,
          depthLoadOp: clearDepth ? "clear" : "load",
          depthStoreOp: "store",
        },
      };
    },
    clear(color, depthToo, renderer) {
      const c = renderer._clearValue(renderer.clearColor);
      const cleared = backend.surface(
        renderer,
        c.r,
        c.g,
        c.b,
        renderer.alpha,
        color,
        depthToo,
      );
      const encoder = device.createCommandEncoder();
      encoder
        .beginRenderPass({
          colorAttachments: [cleared.color],
          depthStencilAttachment: cleared.depthStencil,
        })
        .end();
      device.queue.submit([encoder.finish()]);
    },
    begin(w, h, r, g, b, a, renderer) {
      const clear = renderer.autoClear || renderer._background;
      pass = backend.surface(
        renderer,
        r,
        g,
        b,
        a,
        clear && renderer.autoClearColor,
        clear && renderer.autoClearDepth,
      );
      commands = [];
    },
    // Binds the filtered environment atlas a physical material is lit by.
    radiance(key, id, info) {
      const program = programs.get(key);
      if (!program.members.has("radianceInfo")) return;
      write(program, "radianceInfo", info);
      program.bound.set("radianceMap", id);
    },
    shadow(key, shadow, id, world) {
      const program = programs.get(key);
      if (!program.members.has("sunParams")) return;
      write(program, "sunParams", [
        id == null ? 0 : shadow.intensity,
        shadow?.bias ?? 0,
        shadow?.normalBias ?? 0,
        shadow?.radius ?? 1,
      ]);
      if (id != null)
        write(program, "sunMatrix", shadow.matrix.clone().multiply(world));
      program.bound.set("sunDepth", id ?? -1);
    },
    localShadows(key, state, receive, resolve) {
      const program = programs.get(key);
      if (!program.members.has("localShadowOn")) return;
      write(program, "localShadowOn", state && receive ? 1 : 0);
      if (!state) return;
      program.bound.set("localShadowMap", resolve(state.texture));
      write(program, "localShadowTile", state.tile);
      write(program, "localShadowRange", state.range);
      write(program, "localShadowFilter", state.filter);
      write(program, "localShadowMatrix", state.matrix);
      write(program, "localShadowAxes", state.axes);
    },
    ...scene,
    draw(key, id, t, d, state, mode, first, n, copies, batch, depth, item) {
      // The engine worked out where the object is; see Placed in scene.hpp.
      const at = wasm._placedItem(depth, item) >> 2,
        { f32 } = heap();
      d.set(f32.subarray(at, at + 32), 16);
      d.set(f32.subarray(at + 32, at + 48), 80);
      if (f32[at + 48]) state += 32;
      const program = programs.get(key),
        mesh = meshes.get(id);
      if (!mesh || first + n > mesh.count) return;
      const ids = program.samplers.map((s) =>
        s.name === "baseMap"
          ? t
          : s.name === "transmissionMap"
            ? "backdrop"
            : (program.bound.get(s.name) ?? -1),
      );
      const fixed = program.attributes.map((slot) => {
        if (mesh.extra[slot]?.buffer) return -1;
        const at = constants.used;
        if (at + 4 > constants.data.length) {
          const next = new Float32Array(constants.data.length * 2);
          next.set(constants.data);
          constants.data = next;
        }
        constants.data.set(backend.constant?.[slot] ?? [0, 0, 0, 1], at);
        constants.used += 4;
        return at * 4;
      });
      write(program, "gpuFrame", [pass.flip ? -1 : 1, pass.height]);
      const layout = variant(program, ids);
      commands.push({
        program,
        mesh,
        ids,
        fixed,
        layout,
        pipeline: pipeline(program, layout, state, mode, mesh),
        draw: stage(new Uint8Array(d.buffer, d.byteOffset, drawFloats * 4)),
        loose: stage(program.bytes),
        first,
        n,
      });
    },
    flush() {
      const fit = (holder, bytes, usage) => {
        if (holder.buffer && holder.buffer.size >= bytes) return;
        holder.buffer?.destroy();
        holder.buffer = device.createBuffer({
          size: Math.max(1 << 16, 2 ** Math.ceil(Math.log2(bytes))),
          usage: usage | GPUBufferUsage.COPY_DST,
        });
        holder.epoch = (holder.epoch ?? 0) + 1;
      };
      // The last draw's blocks are bound at their full declared size.
      fit(staging, staging.used + 1024, GPUBufferUsage.UNIFORM);
      fit(constants, constants.used * 4 + 16, GPUBufferUsage.VERTEX);
      device.queue.writeBuffer(
        staging.buffer,
        0,
        staging.uniform,
        0,
        staging.used,
      );
      device.queue.writeBuffer(
        constants.buffer,
        0,
        constants.data,
        0,
        constants.used,
      );
      const light = pending.pop();
      if (light) device.queue.writeBuffer(lightBuffer, 0, light);
      pending.length = 0;
      const encoder = device.createCommandEncoder();
      const draws = encoder.beginRenderPass({
        colorAttachments: [pass.color],
        depthStencilAttachment: pass.depthStencil,
      });
      const rows = (y, h) => (pass.flip ? y : pass.height - y - h);
      const [x, y, w, h] = pass.viewport;
      draws.setViewport(x, rows(y, h), w, h, 0, 1);
      if (pass.scissor) {
        const [sx, sy, sw, sh] = pass.scissor;
        draws.setScissorRect(sx, rows(sy, sh), sw, sh);
      }
      for (const c of commands) {
        const { program } = c;
        const key =
          staging.epoch +
          c.layout.kinds +
          ":" +
          c.ids.map((id) => textures.get(id)?.serial ?? 0).join();
        let group = program.groups.get(key);
        if (!group) {
          const entries = [
            { binding: 0, resource: { buffer: staging.buffer, size: 1024 } },
            { binding: 1, resource: { buffer: lightBuffer } },
            {
              binding: 2,
              resource: { buffer: staging.buffer, size: program.bytes.length },
            },
          ];
          program.samplers.forEach((s, i) => {
            const record = textures.get(c.ids[i]);
            const kind = c.layout.kinds[i];
            const usable =
              record?.dimension === s.dimension && (!s.shadow || record.depth);
            entries.push(
              {
                binding: s.binding,
                resource: usable
                  ? record.view
                  : s.shadow
                    ? fallback.depth
                    : fallback[s.dimension],
              },
              {
                binding: s.binding + 1,
                resource:
                  kind === "c"
                    ? sampler(null, false, true)
                    : kind === "u"
                      ? sampler({
                          minFilter: NearestFilter,
                          magFilter: NearestFilter,
                        })
                      : usable
                        ? record.sampler
                        : sampler(null, false),
              },
            );
          });
          group = device.createBindGroup({ layout: c.layout.group, entries });
          if (program.groups.size > 256) program.groups.clear();
          program.groups.set(key, group);
        }
        draws.setPipeline(c.pipeline);
        draws.setBindGroup(0, group, [c.draw, c.loose]);
        draws.setVertexBuffer(0, c.mesh.vertices);
        program.attributes.forEach((slot, i) =>
          c.fixed[i] < 0
            ? draws.setVertexBuffer(i + 1, c.mesh.extra[slot].buffer)
            : draws.setVertexBuffer(i + 1, constants.buffer, c.fixed[i]),
        );
        draws.setIndexBuffer(c.mesh.indices, "uint32");
        draws.drawIndexed(c.n, 1, c.first);
      }
      draws.end();
      device.queue.submit([encoder.finish()]);
      commands = [];
      staging.used = constants.used = 0;
      // Anything drawn to this target afterwards adds to what is there.
      pass.color.loadOp = pass.depthStencil.depthLoadOp = "load";
    },
    end() {
      backend.flush();
      pass = null;
    },
    // Copies the frame drawn so far, with mips, for transmissive surfaces.
    // The canvas holds display-encoded colour, so its copy is viewed as sRGB
    // and filtering and the mip chain average light rather than encoded
    // values.
    backdrop(renderer) {
      backend.flush();
      const record = renderer.target && renderer.targets.get(renderer.target);
      const source = record
        ? textures.get(record.color).texture
        : context.getCurrentTexture();
      // The output target holds display-encoded colour, like the canvas.
      const encoded =
        !record ||
        (renderer.target === renderer._outputTarget &&
          source.format === "rgba8unorm");
      const viewFormat = encoded ? source.format + "-srgb" : source.format;
      const levels =
        1 + Math.floor(Math.log2(Math.max(source.width, source.height)));
      const texture = device.createTexture({
        size: [source.width, source.height],
        format: source.format,
        viewFormats: [viewFormat],
        mipLevelCount: levels,
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.RENDER_ATTACHMENT,
      });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToTexture({ texture: source }, { texture }, [
        source.width,
        source.height,
      ]);
      device.queue.submit([encoder.finish()]);
      mipmaps(texture, viewFormat, levels);
      put("backdrop", {
        texture,
        view: texture.createView({ format: viewFormat }),
        sampler: device.createSampler({
          minFilter: "linear",
          magFilter: "linear",
          mipmapFilter: "linear",
        }),
        dimension: "2d",
      });
    },
    async read(id, x, y, width, height) {
      const { texture } = textures.get(id);
      const half = texture.format === "rgba16float";
      if (!half && texture.format !== "rgba8unorm")
        throw Error("Cannot read back " + texture.format);
      const pixel = half ? 8 : 4;
      const stride = Math.ceil((width * pixel) / 256) * 256;
      const buffer = device.createBuffer({
        size: stride * height,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const encoder = device.createCommandEncoder();
      // Targets are stored bottom row first.
      encoder.copyTextureToBuffer(
        { texture, origin: [x, texture.height - y - height] },
        { buffer, bytesPerRow: stride },
        [width, height],
      );
      device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const mapped = new Uint8Array(buffer.getMappedRange());
      const bytes = new Uint8Array(width * height * pixel);
      for (let row = 0; row < height; row++)
        bytes.set(
          mapped.subarray(row * stride, row * stride + width * pixel),
          (height - 1 - row) * width * pixel,
        );
      buffer.destroy();
      return half ? new Uint16Array(bytes.buffer) : bytes;
    },
    release(id, texture) {
      if (texture) {
        textures.get(id)?.texture.destroy();
        textures.delete(id);
        return;
      }
      const mesh = meshes.get(id);
      if (!mesh) return;
      mesh.vertices.destroy();
      mesh.indices.destroy();
      for (const extra of mesh.extra) extra?.buffer?.destroy();
      meshes.delete(id);
    },
    dispose() {
      for (const id of [...meshes.keys()]) backend.release(id, false);
      for (const id of [...textures.keys()]) backend.release(id, true);
      staging.buffer?.destroy();
      constants.buffer?.destroy();
      lightBuffer?.destroy();
      backend.ownDepth?.destroy();
      backend.ownColor?.destroy();
      context?.unconfigure();
    },
  };
  return backend;
}

const Base = makeRenderer(connect);
export class WebGPURenderer extends Base {
  constructor(opts) {
    super(opts);
    this.isWebGLRenderer = false;
    this.isWebGPURenderer = true;
  }
  async init() {
    await this.backend.init();
    return this;
  }
  // Three's WebGPU renderer writes extra buffers through an MRT node. 3cpp
  // draws one colour attachment, so only clearing the setting is accepted.
  setMRT(mrt) {
    if (mrt) throw Error("Multiple render targets are not supported");
    return this;
  }
  getMRT() {
    return null;
  }
  setOutputRenderTarget(target) {
    this._outputTarget = target ?? null;
  }
  getOutputRenderTarget() {
    return this._outputTarget ?? null;
  }
  initRenderTarget(target) {
    const previous = this.target,
      face = this.cubeFace;
    this.setRenderTarget(target);
    this.setRenderTarget(previous, face);
  }
  async renderAsync(scene, camera) {
    this.render(scene, camera);
  }
  // Rows come back top first, counted from the top, as Three's WebGPU
  // renderer returns them.
  async readRenderTargetPixelsAsync(target, x, y, width, height) {
    if (!this.targets.has(target)) this.initRenderTarget(target);
    return this.backend.read(
      this.targets.get(target).color,
      x,
      y,
      width,
      height,
    );
  }
}

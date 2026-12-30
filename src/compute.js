import { NodeBuilder } from "./tsl.js";
import { storageFormats, storageFormat } from "./storage-format.js";

// One 16-byte column per value, including scalars. Use typed columns so
// integer IDs keep all 32 bits and matrices keep their std140 column stride.
function parameters(nodes) {
  const layout = ["uvec4 run;"], names = [], updates = [];
  let slots = 1;
  for (const [node, name] of nodes) {
    const t = node.nodeType, matrix = t.startsWith("mat");
    const n = Number(t.at(-1)) || 1;
    const integer = /^(int|ivec)/.test(t), unsigned = /^(uint|uvec|bool|bvec)/.test(t);
    const type = integer ? "ivec4" : unsigned ? "uvec4" : "vec4";
    const id = "slot" + slots;
    const count = node.isUniformArrayNode ? node.count : 1;
    const start = slots;
    slots += count * (matrix ? n : 1);
    layout.push(type + " " + id + "[" + (slots-start) + "];");
    const column = i => id + "[" + i + "]." + "xyzw".slice(0,n);
    function value(i) {
      const expression = matrix ? Array.from({length:n},(_,j) => column(i*n+j)).join(",") : column(i);
      return t + "(" + expression + ")";
    }
    const expr = node.isUniformArrayNode ? t + "[" + count + "](" +
      Array.from({length:count}, (_,i) => value(i)).join(",") + ")" : value(0);
    names.push("#define " + name + " " + expr);
    const Type = integer ? Int32Array : unsigned ? Uint32Array : Float32Array;
    updates.push({node, Type, start, n, matrix, count});
  }
  const bytes = new Uint32Array(slots * 4);
  for (const item of updates) item.out = new item.Type(bytes.buffer);
  return {
    source: ["layout(std140,set=0,binding=0) uniform Arguments {",...layout,"};",...names].join("\n"),
    bytes,
    write(frame, count) {
      bytes[0] = count;
      for (const {node, out, start, n, matrix, count} of updates) {
        node.update?.(frame);
        for (let i = 0; i < count; ++i) {
          const v = node.isUniformArrayNode ? node.value[i] : node.value;
          const offset = (start + i * (matrix ? n : 1)) * 4;
          if (n === 1) out[offset] = v;
          else {
            const a = v.elements ?? v.toArray?.() ?? v;
            for (let j = 0; j < (matrix ? n : 1); ++j)
              for (let k = 0; k < n; ++k) out[offset + j*4 + k] = a[j*n + k];
          }
        }
      }
    },
  };
}

class ComputeBuilder extends NodeBuilder {
  compute = true;
  sampled = new Set();
  resources = [];
  slots = new Map();
  layout = [];

  bind(node, kind) {
    const slot = this.resources.length + 1;
    this.resources.push({slot, node, kind});
    return slot;
  }
  storageBuffer(node) {
    const a = node.value;
    if (this.slots.has(a)) return this.slots.get(a);
    const slot = this.bind(node, 0), name = "elements" + slot;
    const base = a.array instanceof Uint32Array ? "u" : a.array instanceof Int32Array ? "i" : "";
    const type = a.itemSize === 1 ? (base === "u" ? "uint" : base ? "int" : "float") :
      base + "vec" + a.itemSize;
    if (type !== node.bufferType || a.itemSize > 4)
      throw TypeError("Expected " + node.bufferType + " storage elements, got " + type);
    this.slots.set(a, name);
    this.layout.push("layout(std430,set=0,binding=" + slot + ") " +
      (node.access === "readOnly" ? "readonly " : "") +
      "buffer Data" + slot + " { " + type + " " + name + "[]; };");
    return name;
  }
  storageImage(node) {
    const t = node.value;
    if (this.slots.has(t)) return this.slots.get(t);
    if (!t.isStorageTexture) throw TypeError("textureStore expects a StorageTexture");
    const slot = this.bind(node, 1), name = "target" + slot;
    this.slots.set(t, name);
    this.layout.push("layout(" + storageFormats[storageFormat(t)] + ",set=0,binding=" + slot +
      ") writeonly uniform image" + (t.isArrayTexture ? "2DArray " : t.isStorage3DTexture ? "3D " : "2D ") + name + ";");
    return name;
  }
  sampledTextures() {
    for (const [index, node] of this.textures.entries()) {
      const name = "nodeTexture" + index;
      const slot = this.bind(node, 1);
      // Naga emits no sampler reference for texelFetch or textureSize, so
      // those declarations have no corresponding WebGPU bind group entry.
      const sampler = this.sampled.has(node) ? this.bind(node, 2) : 1024 + index;
      this.layout.push("layout(set=0,binding=" + slot + ") uniform " +
        node.samplerType.replace("sampler","texture") + " " + name + "_t;",
        "layout(set=0,binding=" + sampler + ") uniform sampler " + name + "_s;",
        "#define " + name + " " + node.samplerType + "(" + name + "_t," + name + "_s)");
    }
  }
}
export function compileCompute(kernel) {
  const s = new ComputeBuilder();
  s.build(kernel.computeNode);
  s.sampledTextures();
  const uniforms = parameters(s.parameters);
  const [x,y,z] = kernel.workgroupSize;
  const source = [
    "#version 450",
    "layout(local_size_x=" + x + ",local_size_y=" + y + ",local_size_z=" + z + ") in;",
    uniforms.source, ...s.layout, s.helpers(),
    "void main() {",
    "uint nodeIndex = gl_GlobalInvocationID.x + " + x + "u * gl_NumWorkGroups.x *",
    " (gl_GlobalInvocationID.y + " + y + "u * gl_NumWorkGroups.y * gl_GlobalInvocationID.z);",
    "if (nodeIndex >= run.x) return;",
    ...s.lines, "}",
  ].join("\n");
  return { source, uniforms, resources:s.resources };
}

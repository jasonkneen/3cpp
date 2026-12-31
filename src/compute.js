import { NodeBuilder } from "./tsl.js";
import { subgroupExtensions } from "./subgroup-extensions.js";
import { storageFormats, storageFormat } from "./storage-format.js";

// One 16-byte column per value, including scalars. Use typed columns so
// integer IDs keep all 32 bits and matrices keep their std140 column stride.
export function parameters(nodes) {
  const layout = ["uvec4 run;"], names = [], updates = [];
  let slots = 1;
  for (const [node, name] of nodes) {
    const t = node.isUniformArrayNode ? node.bufferType : node.nodeType, matrix = t.startsWith("mat");
    const n = Number(t.at(-1)) || 1;
    const integer = /^(int|ivec)/.test(t), unsigned = /^(uint|uvec|bool|bvec)/.test(t);
    const type = integer ? "ivec4" : unsigned ? "uvec4" : "vec4";
    const id = "slot" + slots;
    const count = node.count ?? 1;
    const start = slots;
    slots += count * (matrix ? n : 1);
    layout.push(type + " " + id + "[" + (slots-start) + "];");
    const column = i => id + "[" + i + "]." + "xyzw".slice(0,n);
    function value(i) {
      const expression = matrix ? Array.from({length:n},(_,j) => column(i*n+j)).join(",") : column(i);
      return t + "(" + expression + ")";
    }
    const expr = node.count ? t + "[" + count + "](" +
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
    write(count) {
      bytes[0] = count;
      for (const {node, out, start, n, matrix, count} of updates) {
        for (let i = 0; i < count; ++i) {
          let v = node.count ? node.value[i] : node.value;
          const width = matrix ? n*n : n;
          if (node.count && width > 1 && typeof v === "number")
            v = node.value.subarray ? node.value.subarray(i*width,(i+1)*width) :
              node.value.slice(i*width,(i+1)*width);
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

export class ComputeBuilder extends NodeBuilder {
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
    const struct = node.structTypeNode;
    const matrix=!base && a.itemSize===16 && node.bufferType==="mat4";
    const type = struct ? struct.declare(this) : matrix ? "mat4" : a.itemSize === 1 ? (base === "u" ? "uint" : base ? "int" : "float") :
      base + "vec" + a.itemSize;
    if (struct ? struct.getLength() !== a.itemSize : type !== node.bufferType || (a.itemSize > 4 && !matrix))
      throw TypeError("Expected " + node.bufferType + " storage elements, got " + type);
    this.slots.set(a, name);
    this.layout.push("layout(std430,set=0,binding=" + slot + ") " +
      (node.access === "readOnly" ? "readonly " : "") +
      "buffer Data" + slot + " { " + type + " " + name + "[]; };");
    return name;
  }
  workgroupArray(node) {
    if (this.slots.has(node)) return this.slots.get(node);
    const name = this.unique("shared");
    this.layout.push("shared " + node.bufferType + " " + name + "[" + node.bufferCount + "];");
    this.slots.set(node, name);
    return name;
  }
  assign(target, name, op, expr) {
    let root = target;
    while (root.isSplitNode || root.isArrayElementNode || root.isMemberNode)
      root = root.isMemberNode ? root.structNode : root.node;
    if (root.isStorageBufferNode && root.access === "readOnly")
      throw Error("Cannot write to read-only storage");
    const guard = root.isStorageBufferNode ? "if(CPP3_ACTIVE) " : "";
    if (root.isWorkgroupInfoNode)
      expr = "CPP3_ACTIVE ? (" + expr + ") : " + target.nodeType + "(0)";
    this.lines.push(guard + name + op + expr + ";");
  }
  atomic(op, name, index, type, value) {
    let call;
    const store = op === "Store";
    if (this.webgpu) {
      // The GLSL reader does not parse atomic intrinsics. The translation
      // pass replaces these typed helpers with native WGSL operations.
      const fn = "cpp3atomic_" + op.toLowerCase() + "_" + name;
      const body = store ? name + "[i]=v;" : "return " + name + "[i];";
      this.functions.add({code:(store ? "void" : type) + " " + fn +
        "(uint i," + type + " v){" + body + "}"});
      call = fn + "(uint(" + index + ")," + value + ")";
    } else {
      if (op === "Sub") value = type + "(0) - " + value;
      if (op === "Load" || op === "Sub") op = "Add";
      const fn = store ? "atomicExchange" : "atomic" + op;
      call = fn + "(" + name + "[uint(" + index + ")]," + value + ")";
    }
    // Materialize each return value once, even if the graph uses it twice.
    const id = store ? "" : this.unique("atomic");
    if (id) this.lines.push(type + " " + id + "=" + type + "(0);");
    this.lines.push("if(CPP3_ACTIVE) " + (id ? id + "=" : "") + call + ";");
    return id;
  }
  barrier(scope) {
    this.hasBarrier = true;
    if (this.webgpu) {
      const fn = "cpp3barrier_" + scope;
      this.functions.add({code:"void " + fn + "(){}"});
      this.lines.push(fn + "();");
    } else {
      if (scope === "storage") this.lines.push("memoryBarrierBuffer();");
      if (scope === "texture") this.lines.push("memoryBarrierImage();");
      this.lines.push("barrier();");
    }
  }
  storageImage(node,write) {
    const t=node.value,level=node.mipLevel,access=node.access;
    if (!t.isStorageTexture) throw TypeError("Expected a storage texture");
    if (write && access==="readOnly") throw Error("Cannot write a read-only storage texture");
    if (!write && access==="writeOnly") throw Error("Cannot load a write-only storage texture");
    const {width,height,depth}=t.image;
    const last=t.generateMipmaps ? Math.floor(Math.log2(Math.max(width,height,t.is3DTexture ? depth : 1))) : 0;
    if (level>last) throw RangeError("Storage mip level exceeds the texture size");
    // A read/write pair at the same level shares one binding. Distinct mip
    // levels occupy disjoint subresources, including all slices of an array.
    let levels=this.slots.get(t);
    if (!levels) this.slots.set(t,levels=new Map());
    if (levels.has(level)) {
      const existing=levels.get(level);
      if (existing.access!==access) throw Error("Use one access mode per storage texture level");
      return existing.name;
    }
    const slot=this.bind(node,3+level),name="target"+slot;
    levels.set(level,{name,access});
    const qualifier=access==="readOnly" ? "readonly " : access==="writeOnly" ? "writeonly " : "";
    const dimension=t.isArrayTexture ? "2DArray" : t.isStorage3DTexture ? "3D" : "2D";
    this.layout.push("layout("+storageFormats[storageFormat(t)]+",set=0,binding="+slot+") "+
      qualifier+"uniform image"+dimension+" "+name+";");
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
export function compileCompute(kernel, webgpu = false, subgroupsAvailable = true) {
  const s = new ComputeBuilder();
  s.webgpu = webgpu;
  s.subgroupsAvailable = subgroupsAvailable;
  s.build(kernel.computeNode);
  const synchronized = s.hasBarrier || s.link.subgroups;
  if (s.hasReturn && synchronized) throw Error("Early return can skip a compute barrier or subgroup operation");
  s.sampledTextures();
  const uniforms = parameters(s.parameters);
  const [x,y,z] = kernel.workgroupSize;
  const source = [
    "#version 450",
    s.link.subgroups && !webgpu ? subgroupExtensions : "",
    "layout(local_size_x=" + x + ",local_size_y=" + y + ",local_size_z=" + z + ") in;",
    uniforms.source, ...s.structs.values(), ...s.layout, s.helpers(false),
    "void main() {",
    "uint nodeIndex = gl_GlobalInvocationID.x + " + x + "u * gl_NumWorkGroups.x *",
    " (gl_GlobalInvocationID.y + " + y + "u * gl_NumWorkGroups.y * gl_GlobalInvocationID.z);",
    // Every lane must reach synchronization points, including padded lanes.
    // Guard their side effects instead of exiting a partial group early.
    synchronized ? "#define CPP3_ACTIVE (nodeIndex < run.x)" :
      "#define CPP3_ACTIVE true\nif (nodeIndex >= run.x) return;",
    ...s.lines, "}",
  ].join("\n");
  return { source, uniforms, resources:s.resources, parameters:s.parameters, updates:[...s.updateNodes] };
}

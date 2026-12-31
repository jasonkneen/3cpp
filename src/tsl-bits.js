// Integer operations shared by fragment, vertex and compute graphs. WebGL2
// has no 4x8 packing or bit-count intrinsics, so lower those to ES 3.00.
import { Node, nodeObject, convert, addMethodChaining } from "./tsl-core.js";
import { SIZE, scalarType, vectorType } from "./tsl-types.js";

function components(node) {
  const n = SIZE[node.nodeType];
  if (!n || n > 4 || node.nodeType.startsWith("mat"))
    throw TypeError("Expected a numeric scalar or vector");
  return n;
}
export class BitcastNode extends Node {
  constructor(valueNode, conversionType, inputType = null) {
    const value = nodeObject(valueNode);
    const n = components(value);
    const from = scalarType(inputType ?? value.nodeType);
    const to = scalarType(conversionType);
    if (![from,to].every(t => ["float","uint","int"].includes(t)))
      throw TypeError("Invalid bitcast " + from + " to " + to);
    const type = vectorType(to,n);
    const input = convert(value,vectorType(from,n));
    super(type,[input],s => {
      const x = s.build(input);
      if (to === from) return x;
      if (from !== "float" && to !== "float") return type+"("+x+")";
      const fn = from + "BitsTo" + to[0].toUpperCase() + to.slice(1);
      return fn+"("+x+")";
    });
    this.valueNode = value;
    this.inputType = inputType;
    this.conversionType = conversionType;
    this.isBitcastNode = true;
  }
}
export const bitcast = (...args) => new BitcastNode(...args);
export const floatBitsToInt = x => bitcast(x,"int","float");
export const floatBitsToUint = x => bitcast(x,"uint","float");
export const intBitsToFloat = x => bitcast(x,"float","int");
export const uintBitsToFloat = x => bitcast(x,"float","uint");

const counts = { code: String.raw`
uint nodeCountOnes(uint x) {
  x = x - ((x >> 1u) & 0x55555555u);
  x = (x & 0x33333333u) + ((x >> 2u) & 0x33333333u);
  x = (x + (x >> 4u)) & 0x0f0f0f0fu;
  return (x * 0x01010101u) >> 24u;
}
uint nodeCountLeading(uint x) {
  x |= x >> 1u;
  x |= x >> 2u;
  x |= x >> 4u;
  x |= x >> 8u;
  x |= x >> 16u;
  return nodeCountOnes(~x);
}
uint nodeCountTrailing(uint x) {
  return nodeCountOnes((x-1u) & ~x);
}
` };
const counters = {
  countOneBits:"nodeCountOnes", countLeadingZeros:"nodeCountLeading", countTrailingZeros:"nodeCountTrailing",
};
export class BitcountNode extends Node {
  getInputType(builder) { return this.aNode.getNodeType(builder); }
  static COUNT_ONE_BITS = "countOneBits";
  static COUNT_LEADING_ZEROS = "countLeadingZeros";
  static COUNT_TRAILING_ZEROS = "countTrailingZeros";
  constructor(method, value) {
    const input = nodeObject(value,"uint"), n = components(input);
    const type = vectorType(scalarType(input.nodeType) === "int" ? "int" : "uint", n);
    const x = convert(input,vectorType("uint",n));
    const fn = counters[method];
    if (!fn) throw TypeError("Unknown bit count method " + method);
    super(type,[x],s => {
      s.functions.add(counts);
      const ref = s.build(x);
      const values = [..."xyzw".slice(0,n)].map(k => fn+"("+ref+(n===1 ? "" : "."+k)+")");
      return type+"("+values.join(",")+")";
    });
    this.method = method;
    this.aNode = input;
    this.isBitcountNode = true;
  }
}
export const countOneBits = x => new BitcountNode("countOneBits",x);
export const countLeadingZeros = x => new BitcountNode("countLeadingZeros",x);
export const countTrailingZeros = x => new BitcountNode("countTrailingZeros",x);

const packBytes = { code: `
uint nodePackBytes(uvec4 bytes) {
  bytes &= uvec4(255u);
  return bytes.x | (bytes.y<<8u) | (bytes.z<<16u) | (bytes.w<<24u);
}
uvec4 nodeReadBytes(uint bits) {
  return (uvec4(bits) >> uvec4(0u,8u,16u,24u)) & uvec4(255u);
}
ivec4 nodeReadSignedBytes(uint bits) {
  return ivec4(nodeReadBytes(bits) ^ uvec4(128u)) - ivec4(128);
}
` };
const packedOperations = {
  pack4xI8:["uint","ivec4", x => "nodePackBytes(uvec4("+x+"))"],
  pack4xI8Clamp:["uint","ivec4", x => "nodePackBytes(uvec4(clamp("+x+",-128,127)))"],
  pack4xU8:["uint","uvec4", x => "nodePackBytes("+x+")"],
  pack4xU8Clamp:["uint","uvec4", x => "nodePackBytes(min("+x+",255u))"],
  unpack4xI8:["ivec4","uint", x => "nodeReadSignedBytes("+x+")"],
  unpack4xU8:["uvec4","uint", x => "nodeReadBytes("+x+")"],
  dot4I8Packed:["int","uint", (x,y) => dotBytes("nodeReadSignedBytes",x,y)],
  dot4U8Packed:["uint","uint", (x,y) => dotBytes("nodeReadBytes",x,y)],
};
function dotBytes(read,x,y) {
  const product = "("+read+"("+x+")*"+read+"("+y+"))";
  return "("+[..."xyzw"].map(k=>product+"."+k).join("+")+")";
}
export class Packed4x8IntegerNode extends Node {
  static PACK4X_I8 = "pack4xI8";
  static PACK4X_I8_CLAMP = "pack4xI8Clamp";
  static PACK4X_U8 = "pack4xU8";
  static PACK4X_U8_CLAMP = "pack4xU8Clamp";
  static UNPACK4X_I8 = "unpack4xI8";
  static UNPACK4X_U8 = "unpack4xU8";
  static DOT4_I8_PACKED = "dot4I8Packed";
  static DOT4_U8_PACKED = "dot4U8Packed";
  constructor(method,a,b=null) {
    const [type,inputType,expression] = packedOperations[method];
    const nodes = [a,...(method.startsWith("dot") ? [b] : [])].map(v=>convert(nodeObject(v,scalarType(inputType)),inputType));
    super(type,nodes,s => {
      s.functions.add(packBytes);
      return expression(...nodes.map(v=>s.build(v)));
    });
    this.method = method;
    this.aNode = nodes[0];
    this.bNode = nodes[1] ?? null;
    this.isPacked4x8IntegerNode = true;
  }
  getInputType() { return packedOperations[this.method][1]; }
}
const packed = method => (...args) => new Packed4x8IntegerNode(method,...args);
export const pack4xI8 = packed("pack4xI8"), pack4xI8Clamp = packed("pack4xI8Clamp");
export const pack4xU8 = packed("pack4xU8"), pack4xU8Clamp = packed("pack4xU8Clamp");
export const unpack4xI8 = packed("unpack4xI8"), unpack4xU8 = packed("unpack4xU8");
export const dot4I8Packed = packed("dot4I8Packed"), dot4U8Packed = packed("dot4U8Packed");

function pairFn(encoding) {
  switch (encoding) {
    case "snorm": return "Snorm2x16";
    case "unorm": return "Unorm2x16";
    case "float16": return "Half2x16";
    default: throw TypeError("Unknown float packing " + encoding);
  }
}
export class PackFloatNode extends Node {
  constructor(encoding,value,layout = null) {
    const input = nodeObject(value);
    layout ??= input.nodeType === "vec4" ? "4x8" : "2x16";
    const v = convert(input,layout === "4x8" ? "vec4" : "vec2");
    super("uint",[v],s => {
      const x = s.build(v);
      if (layout === "2x16") return "pack"+pairFn(encoding)+"("+x+")";
      s.functions.add(packBytes);
      return encoding === "snorm" ? "nodePackBytes(uvec4(ivec4(floor(clamp("+x+",-1.,1.)*127.+.5))))" :
        "nodePackBytes(uvec4(floor(clamp("+x+",0.,1.)*255.+.5)))";
    });
    this.vectorNode = input;
    this.encoding = encoding;
    this.layout = layout;
    this.isPackFloatNode = true;
  }
}
export class UnpackFloatNode extends Node {
  constructor(encoding,value,layout = "2x16") {
    const input = convert(nodeObject(value,"uint"),"uint");
    super(layout === "4x8" ? "vec4" : "vec2",[input],s => {
      const x = s.build(input);
      if (layout === "2x16") return "unpack"+pairFn(encoding)+"("+x+")";
      s.functions.add(packBytes);
      return encoding === "snorm" ? "max(vec4(nodeReadSignedBytes("+x+"))/127.,vec4(-1.))" :
        "(vec4(nodeReadBytes("+x+"))/255.)";
    });
    this.uintNode = input;
    this.encoding = encoding;
    this.layout = layout;
    this.isUnpackFloatNode = true;
  }
}
export const packSnorm2x16 = x => new PackFloatNode("snorm",x,"2x16");
export const packUnorm2x16 = x => new PackFloatNode("unorm",x,"2x16");
export const packHalf2x16 = x => new PackFloatNode("float16",x,"2x16");
export const packSnorm4x8 = x => new PackFloatNode("snorm",x,"4x8");
export const packUnorm4x8 = x => new PackFloatNode("unorm",x,"4x8");
export const unpackSnorm2x16 = x => new UnpackFloatNode("snorm",x,"2x16");
export const unpackUnorm2x16 = x => new UnpackFloatNode("unorm",x,"2x16");
export const unpackHalf2x16 = x => new UnpackFloatNode("float16",x,"2x16");
export const unpackSnorm4x8 = x => new UnpackFloatNode("snorm",x,"4x8");
export const unpackUnorm4x8 = x => new UnpackFloatNode("unorm",x,"4x8");

for (const [name,fn] of Object.entries({
  bitcast,floatBitsToInt,floatBitsToUint,intBitsToFloat,uintBitsToFloat,
  countOneBits,countLeadingZeros,countTrailingZeros,
  pack4xI8,pack4xI8Clamp,pack4xU8,pack4xU8Clamp,unpack4xI8,unpack4xU8,dot4I8Packed,dot4U8Packed,
  packSnorm2x16,packUnorm2x16,packHalf2x16,packSnorm4x8,packUnorm4x8,
  unpackSnorm2x16,unpackUnorm2x16,unpackHalf2x16,unpackSnorm4x8,unpackUnorm4x8,
})) addMethodChaining(name,fn);

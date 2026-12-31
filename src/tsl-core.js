// Node graphs for 3cpp materials. Callers build expressions with the same
// surface as Three's shading language and the material pipeline lowers them
// to GLSL ES 3.00 statements inside the shared fragment template.
import { nodeJSON, writeNode, readInputs } from "./node-document.js";
import { clipDriver } from "./clipping.js";
import { NodeCache, NodeAttribute, NodeUniform, NodeVarying, NodeCode, NodeVar } from "./node-frame.js";
import { UpdateList } from "./builder-stages.js";
import { FunctionBuilder, functionLayout, functionArgs } from "./builder-functions.js";
import { pboTexture, texelRead } from "./storage-pbo.js";
import { paddedType, uniformArrayData, unpackUniform } from "./uniform-array.js";
import { BlendMode, Color4, NodeAccess, NodeUtils, NodeUpdateType, getTextureType, mergeContext } from "./tsl-utils.js";
import { Color, MathUtils, Vector3 } from "./math.js";
import noise from "./shaders/mx_noise.glsl";
import { flipped, textureExpression } from "./tsl-sampling.js";
import { WebGLRenderTarget, CubeRenderTarget, DepthTexture, Texture, CubeTexture, Source } from "./render-target.js";
import { DynamicDrawUsage, HalfFloatType, MaterialBlending, NoBlending, StaticDrawUsage } from "./constants.js";
import { StorageBufferAttribute, StorageInstancedBufferAttribute } from "./storage-attributes.js";
import { BufferAttribute, InstancedBufferAttribute, InterleavedBuffer, InstancedInterleavedBuffer,
  InterleavedBufferAttribute } from "./geometry.js";
export { StorageBufferAttribute, StorageInstancedBufferAttribute };

import { SIZE, scalarType, vectorType, VECTOR, isInteger, promotedComponent } from "./tsl-types.js";
const AXES = { r: "x", g: "y", b: "z", a: "w", s: "x", t: "y", p: "z", q: "w" };

const modifiers=/^(set|flip)([XYZW]{1,4}|[RGBA]{1,4}|[STPQ]{1,4})$/;
const handler = {
  has(target,key) {
    return Reflect.has(target,key) || typeof key==="string" && modifiers.test(key);
  },
  get(target, key, receiver) {
    if (typeof key === "symbol" || key in target)
      return Reflect.get(target, key, receiver);
    if (target.structTypeNode && !target.count && target.structTypeNode.getMemberType(null,key) !== "void")
      return new MemberNode(receiver,key);
    if (/^[xyzw]{1,4}$|^[rgba]{1,4}$|^[stpq]{1,4}$/.test(key))
      return receiver.swizzle(key);
    if (/^\d+$/.test(key)) return receiver.element(+key);
    const modify = modifiers.exec(key);
    if (modify) {
      const axes = modify[2].toLowerCase();
      return modify[1] === "set" ? value => new SetNode(receiver,axes,value) :
        () => new FlipNode(receiver,axes);
    }
    return undefined;
  },
  set(target, key, value, receiver) {
    if (typeof key === "string" && !(key in target) && target.structTypeNode &&
        !target.count && target.structTypeNode.getMemberType(null,key) !== "void") {
      new MemberNode(receiver,key).assign(value);
      return true;
    }
    if (typeof key === "string" && !(key in target) &&
        /^(?:[xyzw]{1,4}|[rgba]{1,4}|[stpq]{1,4})$/.test(key)) {
      receiver.swizzle(key).assign(value);
      return true;
    }
    return Reflect.set(target, key, value, receiver);
  },
};

let nodeID = 0;
export class Node {
  constructor(nodeType = null, deps = [], emit, inline = false) {
    this.isNode = true;
    this.assignable = false;
    this.id = ++nodeID;
    this.version = 0;
    this.nodeType = nodeType;
    this.deps = deps;
    this.emit = emit;
    this.inline = inline;
    return new Proxy(this, handler);
  }
  toJSON(meta) { return nodeJSON(this,meta); }
  serialize(data) { writeNode(this,data); }
  deserialize(data) { Object.assign(this,readInputs(data.inputNodes,data.meta.nodes)); }
  swizzle(key) { return new SplitNode(this,key); }
  get uuid() { return this._uuid ??= MathUtils.generateUUID(); }
  set uuid(value) { this._uuid = value; }
  get type() { return this.constructor.name; }
  set type(value) { Object.defineProperty(this,"type",{value,writable:true,configurable:true}); }
  isCacheable() { return !this.inline; }
  customCacheKey() { return this.id; }
  isAssign(builder) { return builder.getDataFromNode(this).assign; }
  isAssignable(builder) { return !builder.getDataFromNode(this).forceDeclaration && this.assignable; }
  toAssignable() { this.assignable=true; return this.toStack(); }
  getHash() { return this.uuid; }
  getCacheKey() {
    const data = [];
    this.traverse(n=>data.push(n.id,n.version));
    return NodeUtils.hashArray(data);
  }
  getSerializeChildren() {
    const edges=[];
    for (const property of Object.getOwnPropertyNames(this)) {
      if (property.startsWith("_") || property==="deps") continue;
      const value=this[property];
      if (!value || value===this) continue;
      if (value.isNode) edges.push({property,childNode:value});
      else if (Array.isArray(value)) {
        value.forEach((childNode,index)=>{
          if (childNode?.isNode && childNode!==this) edges.push({property,index,childNode});
        });
      } else if (typeof value==="object" && (value.constructor===Object || !Object.getPrototypeOf(value))) {
        for (const [index,childNode] of Object.entries(value))
          if (childNode?.isNode && childNode!==this) edges.push({property,index,childNode});
      }
    }
    return edges;
  }
  getChildren() {
    const children=this.getSerializeChildren().map(edge=>edge.childNode);
    // Some intrinsic operators store their inputs only in the compiler DAG.
    for (const dep of this.deps) if (dep?.isNode && dep!==this && !children.includes(dep)) children.push(dep);
    return children;
  }
  traverse(callback) {
    const pending = [this], seen = new Set();
    while (pending.length) {
      const node = pending.pop();
      if (seen.has(node)) continue;
      seen.add(node);
      callback(node);
      if (node.getChildren) pending.push(...[...node.getChildren()].reverse());
    }
  }
  onUpdate(fn,type = NodeUpdateType.OBJECT) { this.updateType = type; this.update = fn; return this; }
  onFrameUpdate(fn) { return this.onUpdate(fn,"frame"); }
  onRenderUpdate(fn) { return this.onUpdate(fn,"render"); }
  onObjectUpdate(fn) { return this.onUpdate(fn,"object"); }
  onReference(fn) { this.updateReference = fn; return this; }
  updateReference() { return this; }
  update(frame) { this.dispatchEvent({type:"update",frame}); }
  updateBefore(frame) { this.dispatchEvent({type:"updateBefore",frame}); }
  updateAfter(frame) { this.dispatchEvent({type:"updateAfter",frame}); }
  getUpdateType() { return this.updateType ?? "none"; }
  getUpdateBeforeType() { return this.updateBeforeType ?? "none"; }
  getUpdateAfterType() { return this.updateAfterType ?? "none"; }
  getArrayCount() { return this.count ?? null; }
  getElementType() { return this.count ? this.nodeType :
    /^mat/.test(this.nodeType) ? "vec"+this.nodeType.at(-1) : scalarType(this.nodeType); }
  getMemberType(_,name) { return this[name]?.nodeType ?? null; }
  isGlobal() { return !!this.global; }
  getScope() { return this; }
  getShared(builder) {
    const shared=builder.getNodeFromHash(this.getHash(builder));
    if (shared && shared!==this) return shared;
    const callback=builder.context.overrideNodes?.get(this);
    if (!callback) return this;
    const overrides=builder.getDataFromNode(this).overrides ??= new Map();
    if (!overrides.has(callback)) {
      // A replacement may refer to the original input in its own graph.
      overrides.set(callback,null);
      try {
        const value=nodeObject(callback(builder));
        overrides.set(callback,value.overrideNode(this,null));
      } catch (error) {
        overrides.delete(callback);
        throw error;
      }
    }
    return overrides.get(callback) ?? this;
  }
  setup(builder) {
    const props=builder.getNodeProperties(this);
    let i=0;
    for (const child of this.getChildren()) props["node"+i++]=child;
    return props.outputNode;
  }
  analyze(builder,output=null) {
    const count=builder.increaseUsage(this);
    if (this.parents===true) {
      const stages=builder.getDataFromNode(this,"any").stages ??= {};
      (stages[builder.shaderStage] ??= []).push(output);
    }
    if (count===1) for (const child of Object.values(builder.getNodeProperties(this)))
      if (child?.isNode) child.build(builder,this);
  }
  generate(builder,output) {
    const {outputNode}=builder.getNodeProperties(this);
    if (outputNode) return outputNode.build(builder,output);
    if (this.emit) return this.emit(builder);
    if (this.nodeType!=="void") throw TypeError(this.type+" needs a setup result or a generate method");
    return "";
  }
  build(builder,output=null) {
    if (builder.buildStage==="setup" || builder.buildStage==="analyze")
      return builder.prepareNode(this,output);
    const expr=builder.build(this);
    return cast(expr,this.emit ? this.nodeType : this.getNodeType(builder),output);
  }
  generateNodeType(builder,output=null) {
    const child=builder?.getNodeProperties(this).outputNode;
    return child ? child.getNodeType(builder,output) : this.nodeType;
  }
  setName(name) { this.name = name; return this; }
  label(name) { return this.setName(name); }
  get(key) { return this.structTypeNode ? new MemberNode(this,key) : this[key]; }
  set needsUpdate(value) { if (value) ++this.version; }
  getNodeType(builder,output=null) { return this.generateNodeType(builder,output); }
  addEventListener(type, fn) {
    const listeners = this.listeners ??= new Map();
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners?.get(type)?.delete(fn); }
  hasEventListener(type, fn) { return this.listeners?.get(type)?.has(fn) ?? false; }
  dispatchEvent(event) {
    for (const fn of [...(this.listeners?.get(event.type) ?? [])])
      fn.call(this, { ...event, target:this });
  }
  dispose() { this.dispatchEvent({ type:"dispose" }); }
  compute(count, size) { return compute(this, count, size); }
  computeKernel(size) { return computeKernel(this, size); }
  getSelf() { return this; }
  toVar(name) { return new VarNode(this, name); }
  toConst(name) { return new VarNode(this, name, true); }
  assign(value) { return assign(this, value); }
  select(yes, no) { return select(this, yes, no); }
  toVarying(name) { return varying(this, name); }
  element(index) { return new ArrayElementNode(this, nodeObject(index,"int")); }
  append() { append(this); return this; }
  toStack() { return append(this); }
  convert(types) {
    const wanted = types.split("|");
    if (wanted.includes(this.nodeType)) return this;
    return construct(wanted[wanted.length - 1], this);
  }
}

function literal(type, value) {
  if (type === "bool") return value ? "true" : "false";
  if (type === "uint") return (value >>> 0) + "u";
  if (type === "int") {
    const whole = Math.trunc(value) | 0;
    return whole < 0 ? "(" + whole + ")" : String(whole);
  }
  if (!Number.isFinite(value)) return "0.0";
  const text = String(value);
  const number = /[.e]/.test(text) ? text : text + ".0";
  return value < 0 ? "(" + number + ")" : number;
}
export class TempNode extends Node {
  hasDependencies(builder) { return (builder?.getDataFromNode(this).usageCount ?? 0) > 1; }
}
const axesOf = components=>[...components].map(c=>AXES[c] ?? c).join("");
export class SplitNode extends Node {
  constructor(node,components = "x") {
    node = nodeObject(node);
    const axes = axesOf(components), n = SIZE[node.nodeType];
    const type = vectorType(scalarType(node.nodeType), axes.length);
    if (!axes.length || axes.length > 4 || /[^xyzw]/.test(axes)) throw Error("Invalid swizzle " + components);
    super(type,[node],s=>{
      const v = s.build(node);
      if (n === 1) return cast(v,node.nodeType,type);
      const source = this.getVectorLength() > n ?
        cast(v,node.nodeType,vectorType(scalarType(node.nodeType),this.getVectorLength())) : v;
      return "("+source+")."+axes;
    },true);
    this.node = node;
    this.components = axes;
    this.isSplitNode = true;
    this.readOnly = node.readOnly;
  }
  getVectorLength() { return 1+Math.max(...[...this.components].map(c=>"xyzw".indexOf(c))); }
  getComponentType() { return scalarType(this.node.nodeType); }
}
export const split = (node,components)=>new SplitNode(node,components);
export class SetNode extends TempNode {
  constructor(source,components,target) {
    const original = nodeObject(source), axes = axesOf(components);
    const t = original.nodeType, size = SIZE[t];
    if (![1,2,3,4].includes(size) || [...axes].some(k=>"xyzw".indexOf(k)>=size))
      throw RangeError("Cannot replace "+components+" in "+t);
    const value = nodeObject(target,scalarType(t));
    super(t,[original,value],s=>{
      const id = s.unique("replace");
      s.lines.push(t+" "+id+"="+s.build(original)+";");
      const replacement = cast(s.build(value),value.nodeType,vectorType(scalarType(t),axes.length));
      if (size === 1) s.lines.push(id+"="+replacement+";");
      else if (new Set(axes).size === axes.length) s.lines.push(id+"."+axes+"="+replacement+";");
      else for (const [i,axis] of [...axes].entries())
        s.lines.push(id+"."+axis+"=("+replacement+")."+"xyzw"[i]+";");
      return id;
    },true);
    this.sourceNode = original;
    this.targetNode = value;
    this.components = axes;
  }
}
export class FlipNode extends SetNode {
  constructor(source,components) {
    const node = nodeObject(source);
    super(node,components,oneMinus(node.swizzle(components)));
  }
}
export class ConvertNode extends Node {
  constructor(value,convertTo) {
    const node = nodeObject(value);
    const choices = convertTo.split("|");
    const type = choices.find(t=>t === node.nodeType) ??
      choices.find(t=>SIZE[t] === SIZE[node.nodeType]) ?? choices.at(-1);
    super(type,[node],s=>node.build(s,type));
    this.node = node;
    this.convertTo = convertTo;
    this.isConvertNode = true;
  }
}
export const convert = (value,type)=>new ConvertNode(value,type);
export class JoinNode extends TempNode {
  constructor(values = [],type = null) {
    const nodes = values.map(v=>nodeObject(v));
    const n = nodes.reduce((sum,v)=>sum+SIZE[v.nodeType],0);
    type ??= NodeUtils.getTypeFromLength(n);
    if (!type || n !== SIZE[type]) throw TypeError(type + " needs " + SIZE[type] + " components, got " + n);
    super(type,nodes,s=>type+"("+nodes.map(v=>cast(s.build(v),v.nodeType,
      vectorType(scalarType(type),SIZE[v.nodeType]))).join(",")+")");
    this.nodes = nodes;
    this.isJoinNode = true;
  }
}
export class InputNode extends Node {
  constructor(value,type,emit=null,inline=true) {
    super(inferType(value,type),[],emit ?? (s=>s.parameter(this)),inline);
    this.value=value;
    this.precision=null;
    this.isInputNode=true;
  }
  isCacheable() { return false; }
  getInputType(builder) { return this.value?.isColor ? "color" : this.getNodeType(builder); }
  setPrecision(precision) { this.precision=precision; return this; }
}
export class ConstNode extends InputNode {
  generateConst(builder) { return builder.generateConst(this.getNodeType(builder),this.value); }
  constructor(value, nodeType = NodeUtils.getValueType(value)) {
    const type = nodeType === "color" ? "vec3" : nodeType;
    super(value,type, () => {
      if (SIZE[type] === 1) return literal(type,this.value);
      const values = this.value?.elements ?? this.value?.toArray?.() ?? this.value;
      return type+"("+Array.from(values,x=>literal(scalarType(type),x)).join(",")+")";
    }, true);
    this.isConstNode = true;
    this.isWeak = false;
    this.assignable = true;
    this.readOnly = true;
  }
}
const constant = (type, value) => new ConstNode(value, type);

export function nodeObject(value, hint = null) {
  if (value?.isNode) return value;
  if (typeof value === "number") {
    const node=constant(isInteger(hint) ? hint : "float",value);
    node.isWeak=typeof hint!=="string";
    return node;
  }
  if (typeof value === "boolean") return constant("bool", value);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) return construct(VECTOR[value.length], ...value);
  if (value?.isMatrix2 || value?.isMatrix3 || value?.isMatrix4) return new ConstNode(value);
  if (value?.isColor) return construct("vec3", value.r, value.g, value.b);
  if (value?.isVector4)
    return construct("vec4", value.x, value.y, value.z, value.w);
  if (value?.isVector3) return construct("vec3", value.x, value.y, value.z);
  if (value?.isVector2) return construct("vec2", value.x, value.y);
  throw TypeError("Cannot convert value to a shader node: " + value);
}

// Converts an already built expression between value types.
function cast(expr, from, to) {
  if (from === to || !to || to === "void") return expr;
  if (/^mat/.test(to) || /^mat/.test(from)) return to + "(" + expr + ")";
  const a = SIZE[from],
    b = SIZE[to];
  if (to === "bool" && from?.startsWith("bvec")) return "all(" + expr + ")";
  if (a === 1 && b === 1) return to + "(" + expr + ")";
  if (a === 1) return to + "(" + expr + ")";
  if (b === 1) return cast(expr + ".x", scalarType(from), to);
  if (b < a) return cast(expr + "." + "xyzw".slice(0, b), vectorType(scalarType(from), b), to);
  const tail = Array.from({length:b-a}, (_,i) => a+i===3 ? "1" : "0");
  return to + "(" + [expr,...tail].join(",") + ")";
}
const wide = (nodes) => VECTOR[Math.max(...nodes.map((n) => SIZE[n.nodeType]))];

function construct(type, ...args) {
  if (!args.length) args = [type.startsWith("mat") ? 1 : 0];
  if (args.every(v=>typeof v === "number" || typeof v === "boolean")) {
    if (SIZE[type] === 1)
      return constant(type,type === "bool" ? !!args[0] : Number(args[0]));
    if (type.startsWith("mat") && (args.length === 1 || args.length === SIZE[type])) {
      const value = NodeUtils.getValueFromType(type);
      if (args.length === 1) value.elements = Array.from(value.elements,v=>v*args[0]);
      else value.set(...args);
      return constant(type,value);
    }
    if (args.length === SIZE[type] || args.length === 1)
      return constant(type,NodeUtils.getValueFromType(type,...args));
  }
  if (args.length === 1) {
    const value = nodeObject(args[0]);
    return value.nodeType === type ? value : convert(value,type);
  }
  return new JoinNode(args,type);
}
export const float = (...a) => construct("float", ...a);
export const int = (...a) => construct("int", ...a);
export const uint = (...a) => construct("uint", ...a);
export const bool = (...a) => construct("bool", ...a);
export const vec2 = (...a) => construct("vec2", ...a);
export const vec3 = (...a) => construct("vec3", ...a);
export const vec4 = (...a) => construct("vec4", ...a);
export const ivec2 = (...a) => construct("ivec2", ...a);
export const ivec3 = (...a) => construct("ivec3", ...a);
export const ivec4 = (...a) => construct("ivec4", ...a);
export const uvec2 = (...a) => construct("uvec2", ...a);
export const uvec3 = (...a) => construct("uvec3", ...a);
export const uvec4 = (...a) => construct("uvec4", ...a);
export const bvec2 = (...a) => construct("bvec2", ...a);
export const bvec3 = (...a) => construct("bvec3", ...a);
export const bvec4 = (...a) => construct("bvec4", ...a);
export const mat2 = (...a) => construct("mat2", ...a);
export const mat3 = (...a) => construct("mat3", ...a);
export const mat4 = (...a) => construct("mat4", ...a);
export const color = (...args) => args.some(v=>v?.isNode) ? vec3(...args) :
  constant("vec3",new Color(...args));

const VECTOR_COMPARE = {
  "<":"lessThan", "<=":"lessThanEqual", ">":"greaterThan",
  ">=":"greaterThanEqual", "==":"equal", "!=":"notEqual",
};
function commonType(a,b) {
  const base=promotedComponent([a,b]);
  return vectorType(base,Math.max(SIZE[a.nodeType],SIZE[b.nodeType]));
}
export class OperatorNode extends TempNode {
  constructor(op,first,second,...rest) {
    let a = nodeObject(first);
    if (rest.length) {
      a = new OperatorNode(op,a,second,...rest.slice(0,-1));
      second = rest.at(-1);
    }
    const shift = op === "<<" || op === ">>";
    const b = second == null ? null : nodeObject(second,shift ? scalarType(a.nodeType) : null);
    const comparison = VECTOR_COMPARE[op], logical = ["&&","||","^^","!"].includes(op);
    const matrix = [a,b].find(n=>n?.nodeType.startsWith("mat"));
    const other = matrix === a ? b : a;
    const type = matrix ? (other?.nodeType.startsWith("vec") ? "vec"+matrix.nodeType.at(-1) : matrix.nodeType) :
      b && !shift ? commonType(a,b) : a.nodeType;
    if (["&","|","^","~","<<",">>"].includes(op) && !isInteger(scalarType(type)))
      throw TypeError("Operator "+op+" requires integers");
    const result = comparison ? vectorType("bool",SIZE[type]) : logical ? "bool" : type;
    super(result,b ? [a,b] : [a],s=>{
      const term = node=>{
        if (matrix) return node.nodeType.startsWith("vec") ?
          cast(s.build(node),node.nodeType,"vec"+matrix.nodeType.at(-1)) : s.build(node);
        if (shift && node === b) return s.build(node);
        if (node.isWeak && isInteger(scalarType(type))) {
          const scalar=scalarType(type);
          return cast(literal(scalar,node.value),scalar,type);
        }
        return cast(s.build(node),node.nodeType,logical ? "bool" : type);
      };
      const left = term(a);
      if (!b) return "("+op+left+")";
      const right = term(b);
      if (comparison && SIZE[type]>1) return comparison+"("+left+","+right+")";
      if (op==="%" && !isInteger(scalarType(type))) return "mod("+left+","+right+")";
      if (op==="^^") return "("+left+"!="+right+")";
      return "("+left+op+right+")";
    });
    this.op = op;
    this.aNode = a;
    this.bNode = b;
    this.isOperatorNode = true;
    this.assignable = true;
  }
  getOperatorMethod() { return VECTOR_COMPARE[this.op] ?? this.op; }
}
const operator = symbol => (...args)=>new OperatorNode(symbol,...args);
export const add = operator("+"), sub = operator("-"), mul = operator("*"), div = operator("/");
export const bitXor = operator("^"), bitAnd = operator("&"), bitOr = operator("|"), bitNot = operator("~");
export const shiftLeft = operator("<<"), shiftRight = operator(">>");
export const lessThan = operator("<"), lessThanEqual = operator("<="), greaterThan = operator(">"),
  greaterThanEqual = operator(">="), equal = operator("=="), notEqual = operator("!=");
export const and = operator("&&"), or = operator("||"), xor = operator("^^"), not = operator("!");
export class ConditionalNode extends Node {
  constructor(condition,yes,no) {
    const c = nodeObject(condition), a = nodeObject(yes);
    const b = nodeObject(no ?? 0,scalarType(a.nodeType));
    const type = a.nodeType === b.nodeType ? a.nodeType : commonType(a,b);
    super(type,[c,a,b],s=>{
      const test = s.build(c), x = cast(s.build(a),a.nodeType,type), y = cast(s.build(b),b.nodeType,type);
      if (SIZE[c.nodeType]>1 && SIZE[c.nodeType] === SIZE[type]) {
        const parts = [..."xyzw".slice(0,SIZE[type])].map(k=>"("+test+"."+k+"?"+x+"."+k+":"+y+"."+k+")");
        return type+"("+parts.join(",")+")";
      }
      return "("+cast(test,c.nodeType,"bool")+"?"+x+":"+y+")";
    });
    this.condNode = c;
    this.ifNode = a;
    this.elseNode = b;
    this.isConditionalNode = true;
  }
}
export const select = (...args)=>new ConditionalNode(...args);

// Every argument is widened to one float type, which keeps each call a valid
// genType overload whatever mix of scalars and vectors the graph supplies.
const mathTypes = new Map();
export class MathNode extends TempNode {
  static isMethod(name) { return name==="clamp" || mathTypes.has(name); }
  constructor(method,a,b = null,c = null) {
    const nodes = [a,b,c].filter(v=>v!=null).map(v=>nodeObject(v));
    const {glsl=method,result="wide",template,input} = mathTypes.get(method) ?? {};
    const type = input ?? wide(nodes);
    const preserve = ["abs","sign","min","max","clamp"].includes(method) &&
      nodes.every(n=>isInteger(scalarType(n.nodeType)));
    const t = preserve ? vectorType(scalarType(nodes[0].nodeType),SIZE[type]) : type;
    super(result === "wide" ? t : result,nodes,s=>{
      const built = nodes.map(n=>cast(s.build(n),n.nodeType,t));
      return template ? template(...built) : glsl+"("+built.join(",")+")";
    });
    this.method = method;
    this.aNode = nodes[0]; this.bNode = nodes[1]; this.cNode = nodes[2];
    this.inputType = t;
    this.isMathNode = true;
  }
  getInputType() { return this.inputType; }
}
function builtin(glsl, result = "wide", template, input, name = glsl) {
  mathTypes.set(name,{glsl,result,template,input});
  return (...args) => new MathNode(name,...args);
}
const functions = {
  abs: builtin("abs"),
  sign: builtin("sign"),
  floor: builtin("floor"),
  ceil: builtin("ceil"),
  round: builtin("round"),
  trunc: builtin("trunc"),
  fract: builtin("fract"),
  sin: builtin("sin"),
  cos: builtin("cos"),
  tan: builtin("tan"),
  sinh: builtin("sinh"),
  cosh: builtin("cosh"),
  tanh: builtin("tanh"),
  faceForward: builtin("faceforward"),
  asin: builtin("asin"),
  acos: builtin("acos"),
  atan: builtin("atan"),
  atan2: builtin("atan"),
  sqrt: builtin("sqrt"),
  inverseSqrt: builtin("inversesqrt"),
  exp: builtin("exp"),
  exp2: builtin("exp2"),
  log: builtin("log"),
  log2: builtin("log2"),
  radians: builtin("radians"),
  degrees: builtin("degrees"),
  dFdx: builtin("dFdx"),
  dFdy: builtin("dFdy"),
  fwidth: builtin("fwidth"),
  min: builtin("min"),
  max: builtin("max"),
  pow: builtin("pow"),
  mod: operator("%"),
  step: builtin("step"),
  mix: builtin("mix"),
  clamp: (x, low = 0, high = 1) => new MathNode("clamp",x,low,high),
  smoothstep: builtin("smoothstep"),
  reflect: builtin("reflect"),
  cross: builtin("cross", "vec3", null, "vec3"),
  normalize: builtin("normalize"),
  length: builtin("length", "float"),
  distance: builtin("distance", "float"),
  dot: builtin("dot", "float"),
  saturate: builtin("saturate", "wide", (x) => "clamp(" + x + ",0.0,1.0)"),
  negate: builtin("negate", "wide", (x) => "(-" + x + ")"),
  oneMinus: builtin("oneMinus", "wide", (x) => "(1.0-" + x + ")"),
  reciprocal: builtin("reciprocal", "wide", (x) => "(1.0/" + x + ")"),
  pow2: builtin("pow2", "wide", (x) => "(" + x + "*" + x + ")"),
  pow3: builtin("pow3", "wide", (x) => "(" + x + "*" + x + "*" + x + ")"),
  pow4: builtin(
    "pow4",
    "wide",
    (x) => "((" + x + "*" + x + ")*(" + x + "*" + x + "))",
  ),
};
export const {
  abs,
  sign,
  floor,
  ceil,
  round,
  trunc,
  fract,
  sin,
  cos,
  tan,
  sinh,
  cosh,
  tanh,
  faceForward,
  asin,
  acos,
  atan,
  atan2,
  sqrt,
  inverseSqrt,
  exp,
  exp2,
  log,
  log2,
  radians,
  degrees,
  dFdx,
  dFdy,
  fwidth,
  min,
  max,
  pow,
  mod,
  step,
  mix,
  clamp,
  smoothstep,
  reflect,
  cross,
  normalize,
  length,
  distance,
  dot,
  saturate,
  negate,
  oneMinus,
  reciprocal,
  pow2,
  pow3,
  pow4,
} = functions;

export const inversesqrt = inverseSqrt;
export const faceforward = faceForward;
export function refract(incident, normal, eta) {
  const i = nodeObject(incident),
    n = nodeObject(normal),
    e = nodeObject(eta);
  const type = wide([i, n]);
  return new Node(
    type,
    [i, n, e],
    (s) =>
      "refract(" +
      cast(s.build(i), i.nodeType, type) +
      "," +
      cast(s.build(n), n.nodeType, type) +
      "," +
      cast(s.build(e), e.nodeType, "float") +
      ")",
  );
}
export function remap(value, inLow, inHigh, outLow = 0, outHigh = 1) {
  const t = div(sub(value, inLow), sub(inHigh, inLow));
  return add(mul(t, sub(outHigh, outLow)), outLow);
}
export function remapClamp(value, inLow, inHigh, outLow = 0, outHigh = 1) {
  const t = clamp(div(sub(value, inLow), sub(inHigh, inLow)));
  return add(mul(t, sub(outHigh, outLow)), outLow);
}
// Live graph inputs are passed through the renderer's ordinary uniform
// packer. The graph is cached while the underlying value can change.
function inferType(value, explicit) {
  if (explicit === "color") return "vec3";
  if (explicit) return explicit;
  if (value?.isMatrix2) return "mat2";
  if (value?.isMatrix3) return "mat3";
  if (value?.isMatrix4) return "mat4";
  if (value?.isColor || value?.isVector3) return "vec3";
  if (value?.isVector2) return "vec2";
  if (value?.isVector4) return "vec4";
  if (typeof value === "boolean") return "bool";
  if (Array.isArray(value) || ArrayBuffer.isView(value)) return VECTOR[value.length];
  return "float";
}
export class UniformGroupNode extends Node {
  constructor(name, shared = false, order = 1) {
    super("void");
    this.isUniformGroup = true;
    this.name = name;
    this.shared = shared;
    this.order = order;
  }
}
export const uniformGroup = (name, order) => new UniformGroupNode(name, false, order);
export const sharedUniformGroup = (name, order) => new UniformGroupNode(name, true, order);
export const objectGroup = uniformGroup("object");
export const renderGroup = sharedUniformGroup("render");
export const frameGroup = sharedUniformGroup("frame");
export class UniformNode extends InputNode {
  constructor(value,type,emit=null,inline=true) {
    super(value,type,emit,inline);
    this.isUniformNode = true;
    this.groupNode = objectGroup;
    this.name = "";
  }
  setName(name) { this.name = name; return this; }
  label(name) { return this.setName(name); }
  getUniformHash(builder) { return this.getHash(builder); }
  getSharedNode(builder) {
    const hash=this.getUniformHash(builder);
    const node=builder.getNodeFromHash(hash);
    if (node) return node;
    builder.setHashNode(this,hash);
    return this;
  }
  setGroup(group) { this.groupNode = group; return this; }
  getGroup() { return this.groupNode; }
  onRenderUpdate(fn) { this.callback = fn; this.updateType = "render"; return this; }
  onObjectUpdate(fn) { this.callback = fn; this.updateType = "object"; return this; }
  onFrameUpdate(fn) { this.callback = fn; this.updateType = "frame"; return this; }
  update(frame) {
    if (!this.callback) return;
    const value = this.callback(frame, this);
    if (value !== undefined) this.value = value;
  }
}
function lookup(root,keys) {
  for (const key of keys) root=root?.[key];
  return root;
}
function referenceType(type) {
  return type==="texture" || type==="cubeTexture" ? "vec4" : inferType(null,type);
}
export class ReferenceBaseNode extends UniformNode {
  constructor(property,type,object=null,count=null) {
    super(null,referenceType(type));
    this.property=property;
    this.properties=property.split(".");
    this.uniformType=type;
    this.reference=this.object=object;
    this.count=count;
    this.group=this.node=null;
    this.updateType="object";
    this.isReferenceNode=true;
    this.emit=s=>s.build(this.setup(s));
  }
  updateReference(frame) { return this.reference=this.object ?? frame.object; }
  getValueFromReference(object=this.reference) { return lookup(object,this.properties); }
  setGroup(group) {
    this.group=group;
    this.node?.setGroup?.(group);
    return super.setGroup(group);
  }
  setName(name) {
    this.node?.setName?.(name);
    return super.setName(name);
  }
  element(index) { return new ReferenceElementNode(this,nodeObject(index,"int")); }
  setNodeType(type) {
    this.nodeType=referenceType(type);
    this.uniformType=type;
    const value=this.getValueFromReference();
    if (type==="texture" || type==="cubeTexture") {
      this.fallback=type==="texture" ? new Texture() : new CubeTexture();
      this.node=type==="texture" ? texture(value ?? this.fallback) : cubeTexture(value ?? this.fallback);
      // Sampling a clone still updates its base, even when the reference
      // itself is not an expression in the shader.
      this.node.onObjectUpdate(frame=>{
        const value=this.getValueFromReference(this.updateReference(frame));
        this.node.value=value ?? this.fallback;
      });
    } else if (this.count!=null) {
      this.node=new BufferNode(value,this.nodeType,this.count);
    } else if (Array.isArray(value)) {
      this.node=uniformArray(value,this.nodeType);
    } else this.node=uniform(value,this.nodeType);
    if (this.group) this.node.setGroup?.(this.group);
    if (this.name) this.node.setName?.(this.name);
  }
  generateNodeType(builder) {
    if (!this.node) this.setup(builder);
    return this.node.nodeType;
  }
  setup(builder) {
    if (builder) this.updateReference(builder);
    this.updateValue();
    return this.node;
  }
  update(frame) {
    if (frame) this.updateReference(frame);
    this.updateValue();
  }
  updateValue() {
    if (!this.node) this.setNodeType(this.uniformType);
    const value=this.getValueFromReference();
    this.value=value;
    if (this.node.isUniformArrayNode) {
      this.node.array=value;
      // A reference may switch objects several times in the same draw pass.
      this.node.updateType="object";
    } else this.node.value=value ?? this.fallback;
  }
  sample(...args) { return this.setup().sample(...args); }
  load(...args) { return this.setup().load(...args); }
}
export class ReferenceNode extends ReferenceBaseNode {}
export const reference$1=(...args)=>new ReferenceBaseNode(...args);
export class MaterialReferenceNode extends ReferenceNode {
  constructor(property, type, material = null) {
    super(property, type, material);
    this.isMaterialReferenceNode = true;
  }
  updateReference(frame) { return this.reference=this.object ?? frame.material; }
}
export class UserDataNode extends ReferenceNode {
  updateReference(frame) { return this.reference=this.object ?? frame.object?.userData; }
}
export const uniform = (value, type) => new UniformNode(value?.isNode ? value.value : value, type ?? value?.nodeType);
export const reference = (...args) => new ReferenceNode(...args);
export const materialReference = (...args) => new MaterialReferenceNode(...args);
export const userData = (...args) => new UserDataNode(...args);
export const referenceBuffer = (name, type, count, object) => reference(name, type, object, count);
export class ArrayElementNode extends Node {
  constructor(node, index) {
    const type = node.count != null || node.isBufferNode ? node.nodeType :
      node.nodeType.startsWith("mat") ? "vec" + node.nodeType.at(-1) : scalarType(node.nodeType);
    super(type,[node,index],s=>{
      const expr=s.build(node)+"[int("+s.build(index)+")]";
      const buffer=node.isReferenceNode ? node.node : node;
      return buffer?.isUniformArrayNode ? unpackUniform(buffer,expr) : expr;
    },true);
    this.node = node;
    this.indexNode = index;
    this.isArrayElementNode = true;
    this.readOnly = node.readOnly;
    if (node.structTypeNode) this.structTypeNode = node.structTypeNode;
  }
}
export class ReferenceElementNode extends ArrayElementNode {
  constructor(reference,index) {
    super(reference,nodeObject(index,"int"));
    this.nodeType=referenceType(reference.uniformType);
    this.referenceNode=reference;
    this.isReferenceElementNode=true;
  }
  generateNodeType() { return this.nodeType; }
}
export const element = (node, index) => nodeObject(node).element(index);

export function sRGBTransferEOTF(value) {
  const c = nodeObject(value);
  const curve = c.add(.055).max(0).div(1.055).pow(2.4);
  return c.lessThanEqual(.04045).select(c.div(12.92),curve);
}
export function addMethodChaining(name, method) {
  if (typeof method !== "function") throw TypeError("Expected a node factory for " + name);
  if (!(name in Node.prototype))
    Node.prototype[name] = function (...args) {
      // Fn calls retain the captured statements and their return expression.
      // Only a statement stack consumes method arguments without a receiver.
      return this.isStackNode && !this.outputNode ? this.addToStack(method(...args)) : method(this,...args);
    };
  if (!(name+"Assign" in Node.prototype))
    Node.prototype[name+"Assign"] = function (...args) { return this.assign(method(this,...args)); };
}
export const addNodeElement = addMethodChaining;
const chain = {
  ...functions,
  remap, remapClamp, refract, transformDirection,
  add,
  sub,
  mul,
  div,
  bitXor,
  bitNot,
  xor,
  bitAnd,
  bitOr,
  shiftLeft,
  shiftRight,
  lessThan,
  lessThanEqual,
  greaterThan,
  greaterThanEqual,
  equal,
  notEqual,
  and,
  or,
  not,
};
for (const [name, fn] of Object.entries(chain))
  addMethodChaining(name,fn);
export const mixElement = (t,a,b)=>mix(a,b,t);
export const stepElement = (x,edge)=>step(edge,x);
export const smoothstepElement = (x,a,b)=>smoothstep(a,b,x);
Node.prototype.mix = function(a,b) { return mixElement(this,a,b); };
Node.prototype.step = function(edge) { return stepElement(this,edge); };
Node.prototype.smoothstep = function(a,b) { return smoothstepElement(this,a,b); };

// Surface inputs resolve to the names each shader stage uses for them.
const input = (type, name, fragment, vertex = fragment) =>
  Object.assign(new Node(
    type,
    [],
    (s) => {
      s.inputs.add(name);
      if (!s.vertex) return typeof fragment==="function" ? fragment(s) : fragment;
      return typeof vertex==="function" ? vertex(s) : vertex;
    },
    true,
  ),{inputName:name});
const viewPoint = "(modelViewMatrix*vec4(transformed,1.)).xyz";
export const positionLocal = input(
  "vec3",
  "positionLocal",
  "nodePositionLocal",
  "transformed",
);
export const positionWorld = input(
  "vec3",
  "positionWorld",
  "nodePositionWorld",
  "(modelMatrix*vec4(transformed,1.)).xyz",
);
export const positionView = input(
  "vec3",
  "positionView",
  "(-vViewPosition)",
  s=>s.context.setupPositionView ? s.build(vec3(s.context.setupPositionView())) : viewPoint,
);
export const positionViewDirection = input(
  "vec3",
  "viewDirection",
  "(projectionMatrix[3][3]==1.?vec3(0.,0.,1.):normalize(vViewPosition))",
  s=>"(projectionMatrix[3][3]==1.?vec3(0.,0.,1.):normalize(-" + s.build(positionView) + "))",
);
export const normalLocal = input(
  "vec3",
  "normalLocal",
  "nodeNormalLocal",
  "objectNormal",
);
export const normalView = input(
  "vec3",
  "normalView",
  s=>s.context.normalBuild ? "nonPerturbedNormal" : "normal",
  "normalize(normalMatrix*normal)",
);
export const normalWorld = input(
  "vec3",
  "normalWorld",
  s=>"normalize(transpose(mat3(viewMatrix))*"+s.build(normalView)+")",
  "normalize(mat3(modelMatrix)*normal)",
);
export const cameraPosition = input("vec3", "cameraPosition", "cameraPosition");
// The interpolated normal before it is turned to face the viewer.
export const normalViewGeometry = input(
  "vec3",
  "normalViewGeometry",
  "normalize(viewNormal)",
  "normalize(mat3(normalMatrix)*normal)",
);
const direction = (value, wrap) => {
  const v = nodeObject(value);
  return new Node("vec3", [v], (s) =>
    wrap(cast(s.build(v), v.nodeType, "vec3"), s),
  );
};
export function negateOnBackSide(value) {
  const v = nodeObject(value);
  return new Node(v.nodeType, [v], (s) =>
    s.vertex ? s.build(v) : "(" + s.build(v) + "*faceDirection)",
  );
}
export const directionToFaceDirection = negateOnBackSide;
export const transformNormalToView = (value) =>
  direction(value, (v,s) => {
    const basis=s.context?.modelNormalViewMatrix;
    return "normalize("+(basis ? s.build(basis) : "mat3(normalMatrix)")+"*"+v+")";
  });
export function transformDirection(first, second) {
  const a = nodeObject(first), b = nodeObject(second);
  const [m, d] = a.nodeType.startsWith("mat") ? [a,b] : [b,a];
  if (m.nodeType !== "mat3" && m.nodeType !== "mat4")
    throw TypeError("transformDirection requires a mat3 or mat4");
  // Translation must not affect a direction. Both argument orders apply M * d.
  const v = vec3(d);
  const normalized = normalize(m.nodeType === "mat4" ? m.mul(vec4(v,0)).xyz : m.mul(v));
  return d.nodeType === "vec4" ? vec4(normalized,1) : normalized;
}
function matrix(size,emit) { return new Node("mat"+size,[],emit,true); }
export const cameraViewMatrix = matrix(4, () => "viewMatrix");
const modelExpressions = {
  worldMatrix:"modelMatrix",
  position:"modelMatrix[3].xyz",
  viewPosition:"modelViewMatrix[3].xyz",
  scale:"vec3(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz),length(modelMatrix[2].xyz))",
  direction:"normalize(modelMatrix[2].xyz)",
};
const objectType = scope => scope === "worldMatrix" ? "mat4" : scope === "radius" ? "float" : "vec3";
export class Object3DNode extends Node {
  static WORLD_MATRIX = "worldMatrix";
  static POSITION = "position";
  static VIEW_POSITION = "viewPosition";
  static SCALE = "scale";
  static DIRECTION = "direction";
  static RADIUS = "radius";
  constructor(scope,object3d=null) {
    super(objectType(scope),[],s=>this.generate(s),true);
    this.object3d = object3d;
    this.scope = scope;
    this.updateType = "object";
    this.uniformNode = uniform(null,this.nodeType);
  }
  generate(builder) { return builder.build(this.uniformNode); }
  update(frame) {
    const object = this.object3d ?? frame.object;
    const world = object.matrixWorld;
    const u = this.uniformNode;
    if (this.scope === "worldMatrix") u.value = world;
    else if (this.scope === "radius") {
      const geometry = frame.object?.geometry ?? object.geometry;
      if (geometry && !geometry.boundingSphere) geometry.computeBoundingSphere();
      u.value = (geometry?.boundingSphere?.radius ?? 0)*world.getMaxScaleOnAxis();
    } else {
      const vector = u.value ??= new Vector3();
      if (this.scope === "direction") object.getWorldDirection(vector);
      else if (this.scope === "scale") vector.setFromMatrixScale(world);
      else {
        vector.setFromMatrixPosition(world);
        if (this.scope === "viewPosition") vector.applyMatrix4(frame.camera.matrixWorldInverse);
      }
    }
  }
  serialize(data) { data.scope = this.scope; }
  deserialize(data) {
    this.scope = data.scope;
    this.uniformNode.nodeType = this.nodeType = objectType(this.scope);
  }
}
export class ModelNode extends Object3DNode {
  // Built-in draw matrices already include the current hardware instance.
  // Use those directly instead of a CPU update for each object or copy.
  generate(builder) {
    if (!builder.compute && Object.hasOwn(modelExpressions,this.scope)) {
      builder.updateNodes.delete(this);
      const expression = modelExpressions[this.scope];
      if (builder.vertex || !builder.link.instanced) return expression;
      // Matrix attributes exist only in the vertex stage. Pass the derived
      // vector, or individual columns for a complete world transform.
      const fields = builder.link.modelFields ??= new Map();
      const field = (type,expr)=>{
        if (!fields.has(expr)) fields.set(expr,varying(new Node(type,[],()=>expr,true)));
        return builder.build(fields.get(expr));
      };
      if (this.nodeType==="mat4")
        return "mat4("+[0,1,2,3].map(i=>field("vec4",expression+"["+i+"]")).join(",")+")";
      return field(this.nodeType,expression);
    }
    return super.generate(builder);
  }
  update(frame) { this.object3d = frame.object; super.update(frame); }
}
export const objectWorldMatrix = object => new Object3DNode("worldMatrix",object);
export const objectPosition = object => new Object3DNode("position",object);
export const objectViewPosition = object => new Object3DNode("viewPosition",object);
export const objectScale = object => new Object3DNode("scale",object);
export const objectDirection = object => new Object3DNode("direction",object);
export const objectRadius = object => new Object3DNode("radius",object);
export const modelWorldMatrix = new ModelNode("worldMatrix");
export const modelWorldMatrixInverse = matrix(4, s => "inverse("+s.build(modelWorldMatrix)+")");
export class MemberNode extends Node {
  constructor(structNode,property) {
    const type = structNode.structTypeNode.getMemberType(null,property);
    if (type === "void") throw TypeError("Unknown struct member " + property);
    super(type.glslName ?? type,[structNode],s=>s.build(structNode)+"."+property,true);
    if (type.isStructTypeNode) this.structTypeNode = type;
    this.structNode = structNode;
    this.readOnly = structNode.readOnly;
    this.property = property;
    this.isMemberNode = true;
  }
  getScope() { return this.structNode.getScope(); }
  hasMember() { return true; }
}
export class BufferNode extends UniformNode {
  constructor(value,type="vec4",count=0) {
    super(value,type.glslName ?? type);
    this.bufferType = type;
    this.bufferCount = count;
    this.count = count || value.count || value.length/SIZE[type];
    if (!Number.isSafeInteger(this.count) || this.count < 1) throw RangeError("Invalid buffer length");
    this.isBufferNode = true;
    this.updateRanges = [];
    this.readOnly = true;
    if (type.isStructTypeNode) this.structTypeNode = type;
  }
  getInputType() { return "buffer"; }
  getArrayCount() { return null; }
  getElementType() { return this.nodeType; }
  addUpdateRange(start,count) { this.updateRanges.push({start,count}); }
  clearUpdateRanges() { this.updateRanges.length = 0; }
}
export const buffer = (...args) => new BufferNode(...args);
export class UniformArrayNode extends BufferNode {
  constructor(array,type=null) {
    const element=type ?? NodeUtils.getValueType(array[0]) ?? inferType(array[0]);
    const logical=inferType(array[0],element);
    if (!SIZE[logical]) throw TypeError("Invalid uniform array element type "+element);
    super(array,logical,Math.max(array.length,1));
    this.array=array;
    this.value=null;
    this.elementType=element;
    this.bufferCount=0;
    this.bufferType=paddedType(element,false);
    this.updateType="render";
    this.isUniformArrayNode=true;
    this.emit=s=>{
      this.setup(s);
      return s.parameter(this);
    };
  }
  getElementType() { return this.elementType; }
  getPaddedType(builder) { return paddedType(this.elementType,!!builder?.renderer?.backend?.isWebGLBackend); }
  generateNodeType(builder) { return this.getPaddedType(builder); }
  updateBuffer() { uniformArrayData(this); }
  update() { this.updateBuffer(); }
  setup(builder) {
    this.bufferType=this.getPaddedType(builder);
    this.count=Math.max(1,this.array.length);
    this.updateBuffer();
    return super.setup(builder);
  }
}
export const uniformArray = (...args) => new UniformArrayNode(...args);
export const time = uniform(0).setGroup(renderGroup).onRenderUpdate(frame=>frame.time);
export const deltaTime = uniform(0).setGroup(renderGroup).onRenderUpdate(frame=>frame.deltaTime);
export const frameId = uniform(0,"uint").setGroup(renderGroup).onRenderUpdate(frame=>frame.frameId);
export function uv(index = 0) {
  return index ? attribute("uv" + index, "vec2") : input("vec2", "uv", "baseUV", "uv");
}
export class AttributeNode extends Node {
  constructor(name,type=null) {
    if (type && !/^(float|vec[234])$/.test(type)) throw Error("Unsupported attribute type "+type);
    super(type ?? "vec3",[],s=>this.generate(s),true);
    this.infer=type==null;
    this.setAttributeName(name);
    this.isAttributeNode=true;
  }
  getAttributeName() { return this.attributeName; }
  setAttributeName(name) {
    if (typeof name!=="string" || !/^[A-Za-z_]\w*$/.test(name)) throw Error("Invalid attribute name");
    this.attributeName=name;
    return this;
  }
  getHash(builder) { return this.getAttributeName(builder); }
  getContextAttribute(builder) {
    return builder.context.getAttribute?.(this.getAttributeName(builder),builder) ?? null;
  }
  generateNodeType(builder) {
    if (!builder) return this.nodeType;
    const node=this.getContextAttribute(builder);
    if (node && node!==this) return node.getNodeType(builder);
    return this.infer ? attributeType(builder.getGeometryAttribute(this.getAttributeName(builder))) : this.nodeType;
  }
  generate(s) {
    const name=this.getAttributeName(s),node=this.getContextAttribute(s);
    if (node && node!==this)
      return cast(s.isolated({getAttribute:null},node),node.getNodeType(s),this.nodeType);
    if (name==="uv") return uv().build(s,this.nodeType);
    if (name==="position") return positionGeometry.build(s,this.nodeType);
    if (name==="normal") return normalGeometry.build(s,this.nodeType);
    const attr=s.getGeometryAttribute(name);
    if (s.geometry && !attr) return s.generateConst(this.nodeType);
    const type=attr ? attributeType(attr) : this.nodeType;
    s.attributes.set(name,type);
    return cast(s.vertex ? name : "nodeAttribute_"+name,type,this.nodeType);
  }
}
export const attribute = (...args) => new AttributeNode(...args);
function attributeType(attribute) {
  const n=attribute?.itemSize;
  return n===16 ? "mat4" : n===9 ? "mat3" : VECTOR[n] ?? "float";
}

// Resolve each draw against the current object, including when another
// mesh sharing the material replaces a stream without recompiling it.
export class ReferenceAttributeNode extends Node {
  constructor(property,type=null,object=null) {
    const keys=property.split(".");
    super(type ?? attributeType(lookup(object,keys)),[],s=>s.build(this.setup(s)),true);
    this.property=property;
    this.properties=keys;
    this.object=object;
    this.infer=type==null;
    this._streams=new Map();
  }
  getValueFromReference(object) { return lookup(object,this.properties); }
  getAttribute(object) {
    const ref=this.object ?? object;
    return this.getValueFromReference(ref) ?? ref?.geometry?.attributes?.[this.property];
  }
  getNodeType(builder) { return builder ? this.generateNodeType(builder) : this.nodeType; }
  generateNodeType(builder) {
    return this.infer ? attributeType(this.getAttribute(builder.object)) : this.nodeType;
  }
  setup(builder) {
    const attribute=this.getAttribute(builder.object);
    if (!attribute) throw Error("Missing reference attribute "+this.property);
    const type=this.generateNodeType(builder);
    this.nodeType=type;
    if (this._streams.has(type)) return this._streams.get(type);
    const width=Number(type.at(-1)) || 1, matrix=type.startsWith("mat");
    if (!/^(float|vec[234]|mat[34])$/.test(type)) throw Error("Unsupported attribute type "+type);
    const columns=Array.from({length:matrix ? width : 1},(_,column)=>{
      const input=new BufferAttributeNode({itemSize:width},matrix ? "vec"+width : type);
      const views=new WeakMap();
      input.resolveAttribute=object=>{
        const a=this.getAttribute(object);
        if (a?.itemSize!==SIZE[type]) throw Error("Expected "+type+" stream at "+this.property);
        if (!matrix) return a;
        let view=views.get(a);
        if (!view) {
          view={
            data:a.data ?? a,itemSize:width,count:a.count,meshPerAttribute:a.meshPerAttribute,
            isInstancedBufferAttribute:!!a.isInstancedBufferAttribute || !!a.data?.isInstancedInterleavedBuffer,
            getComponent:(i,j)=>a.getComponent(i,width*column+j),
          };
          for (const [j,axis] of ["X","Y","Z","W"].entries()) view["get"+axis]=i=>view.getComponent(i,j);
          views.set(a,view);
        }
        return view;
      };
      return input;
    });
    const node=matrix ? construct(type,...columns) : columns[0];
    this._streams.set(type,node);
    return node;
  }
}
export const referenceAttribute=(...args)=>new ReferenceAttributeNode(...args);
export class BufferAttributeNode extends InputNode {
  constructor(value, type = null, stride = 0, offset = 0) {
    if (value.isStorageBufferNode) value = value.value;
    const resolved = type ?? VECTOR[value.itemSize];
    if (!resolved) throw TypeError("Buffer attribute type is required");
    super(value,resolved,s => {
      if (!s.buffers.has(this)) s.buffers.set(this, "nodeBuffer" + s.buffers.size);
      const name = s.buffers.get(this);
      s.attributes.set(name, resolved);
      return s.vertex ? name : "nodeAttribute_" + name;
    }, true);
    this.attribute=value.isBufferAttribute && !stride && !offset ? value : null;
    this.usage=value.usage ?? value.data?.usage ?? StaticDrawUsage;
    this.bufferType = resolved;
    this.bufferStride = stride;
    this.bufferOffset = offset;
    this.instanced = !!(value.isInstancedBufferAttribute || value.isInstancedInterleavedBuffer || value.data?.isInstancedInterleavedBuffer);
    this.isBufferAttributeNode = true;
  }
  getInputType() { return "bufferAttribute"; }
  getObjectAttribute() { return this.attribute; }
  setInstanced(flag=true) {
    if (this.instanced!==flag) this.attribute=null;
    this.instanced=flag;
    return this;
  }
  setUsage(value) {
    this.usage=value;
    const buffer=this.attribute?.data ?? this.attribute;
    if (buffer) buffer.usage=value;
    return this;
  }
  setup() {
    if (this.attribute || this.resolveAttribute) return;
    const value=this.value,size=SIZE[this.bufferType],array=value.array ?? value;
    if (this.bufferStride || this.bufferOffset || value.isInterleavedBuffer) {
      const Buffer=this.instanced ? InstancedInterleavedBuffer : InterleavedBuffer;
      const buffer=value.isInterleavedBuffer ? value : new Buffer(array,this.bufferStride || size);
      buffer.setUsage(this.usage);
      this.attribute=new InterleavedBufferAttribute(buffer,size,this.bufferOffset,value.normalized);
    } else {
      const Buffer=this.instanced ? InstancedBufferAttribute : BufferAttribute;
      this.attribute=new Buffer(array,size,value.normalized).setUsage(this.usage);
    }
  }
}
export const bufferAttribute = (...args) => new BufferAttributeNode(...args);
export const instancedBufferAttribute = (...args) => bufferAttribute(...args).setInstanced();
export const dynamicBufferAttribute = (...args)=>bufferAttribute(...args).setUsage(DynamicDrawUsage);
export const instancedDynamicBufferAttribute = (...args)=>instancedBufferAttribute(...args).setUsage(DynamicDrawUsage);

function textureResource(value) {
  return value?.isTextureNode ? value : new TextureNode(value);
}
export class TextureNode extends UniformNode {
  constructor(value = new Texture(), coordinate = null, level = null, bias = null) {
    const array = !!value?.isDataArrayTexture || !!value?.isArrayTexture || !!value?.isCompressedArrayTexture;
    const threeD = !!value?.isData3DTexture || !!value?.isStorage3DTexture;
    const cube = !!value?.isCubeTexture;
    super(value,"vec4",s => {
      const contextual = (this.defaultUV || s.context.forceUVContext) && s.context.getUV;
      let coord = contextual ? contextual(this,s) ?? this.uvNode : this.uvNode;
      if (this.updateMatrix && this.sampler) coord = this.getTransformedUV(coord);
      if (s.context.shiftUV) coord = s.context.shiftUV(coord);
      return textureExpression(s,this,coord);
    },false);
    if (value?.isDepthTexture) this.nodeType = "float";
    this.defaultUV = coordinate == null;
    this.uvNode = this.defaultUV ? this.getDefaultUV() : nodeObject(coordinate);
    this.updateMatrix = this.defaultUV && !array && !cube && !threeD;
    this.levelNode = level == null ? null : nodeObject(level);
    this.biasNode = bias == null ? null : nodeObject(bias);
    this.depthNode = this.offsetNode = this.compareNode = this.gradNode = this.gatherNode = null;
    this.isTextureNode = true;
    this.mergeable = this.sampler = true;
    this.samplerType = array ? "sampler2DArray" : cube ? "samplerCube" : threeD ? "sampler3D" : "sampler2D";
  }
  get value() { return this.referenceNode ? this.referenceNode.value : this._value; }
  set value(value) {
    if (this.referenceNode) this.referenceNode.value=value;
    else this._value=value;
  }
  setupUV(builder,coord) {
    const base=this.getBase(), t=base.value;
    if (t.isCubeTexture) {
      const mirror=builder.webgpu || (!base.renderedCube && !t.isRenderTargetTexture && !t.isDepthTexture);
      return mirror ? vec3(coord.x.negate(),coord.yz) : coord;
    }
    if (!builder.isFlipY() || !flipped(t)) return coord;
    if (this.sampler) return vec2(coord.x,float(1).sub(coord.y));
    const height=int(textureSize(this,this.levelNode ?? 0).y);
    return ivec2(int(coord.x),height.sub(int(coord.y)).sub(int(1)));
  }
  generateUV(builder,coord) {
    const three=this.samplerType==="sampler3D" || this.samplerType==="samplerCube";
    return coord.build(builder,(this.sampler ? "" : "i")+(three ? "vec3" : "vec2"));
  }
  generateOffset(builder,offset) {
    return offset.build(builder,this.samplerType==="sampler3D" ? "ivec3" : "ivec2");
  }
  generateSnippet(b,name,uv,level,bias,layer,ref,grad,channel,offset,flip) {
    const t=this.value;
    if (bias!=null) return b.generateTextureBias(t,name,uv,bias,layer,offset);
    if (grad) return b.generateTextureGrad(t,name,uv,grad,layer,offset);
    if (channel!=null) return ref!=null ?
      b.generateTextureGatherCompare(t,name,uv,ref,layer,offset,flip) :
      b.generateTextureGather(t,name,uv,channel,layer,offset,flip);
    if (ref!=null) return b.generateTextureCompare(t,name,uv,ref,layer,offset);
    if (!this.sampler) return b.generateTextureLoad(t,name,uv,level,layer,offset);
    if (level!=null) return b.generateTextureLevel(t,name,uv,level,layer,offset);
    return b.generateTexture(t,name,uv,layer,offset);
  }
  getBase() { return this.referenceNode?.getBase() ?? this; }
  getUniformHash(builder) {
    const base=this.getBase();
    if (!base.mergeable) return base.getHash(builder);
    return this.mergeable ? this.value.uuid : this.getHash(builder);
  }
  getInputType() { return this.value.isDepthTexture ? "depthTexture" : "texture"; }
  getDefaultUV() { return uv(this.value?.channel ?? 0); }
  setUpdateMatrix(value) { this.updateMatrix = value; return this; }
  getTransformedUV(at) {
    const base = this.getBase();
    const matrix = base.matrixUniform ??= uniform(base.value.matrix,"mat3").onRenderUpdate(()=>{
      if (base.value.matrixAutoUpdate) base.value.updateMatrix();
      return base.value.matrix;
    });
    return matrix.mul(vec3(at,1)).xy;
  }
  _copyTo(n) {
    n.referenceNode = this.getBase();
    for (const field of ["uvNode","levelNode","depthNode","offsetNode","compareNode","gradNode",
        "gatherNode","biasNode","sampler","defaultUV","updateMatrix","mergeable","nodeType","precision","groupNode"])
      n[field] = this[field];
    return n;
  }
  clone() { return this._copyTo(new this.constructor(this.value,this.uvNode)); }
  sample(coord) {
    const n = this.clone();
    n.uvNode = nodeObject(coord);
    n.defaultUV = n.updateMatrix = false;
    return n;
  }
  uv(coord) { return this.sample(coord); }
  load(coord) { return this.sample(coord).setSampler(false); }
  level(value) { const n=this.clone(); n.levelNode=nodeObject(value); return n; }
  depth(value) { const n=this.clone(); n.depthNode=nodeObject(value); return n; }
  bias(value) { const n=this.clone(); n.biasNode=nodeObject(value); return n; }
  blur(value) { return this.bias(nodeObject(value).mul(maxMipLevel(this))); }
  grad(x,y) { const n=this.clone(); n.gradNode=[nodeObject(x),nodeObject(y)]; return n; }
  compare(value) { const n=this.clone(); n.compareNode=nodeObject(value); n.nodeType="float"; return n; }
  isSampleCompare() { return !!this.compareNode || !!this._samplerComparison; }
  offset(value) { const n=this.clone(); n.offsetNode=nodeObject(value); return n; }
  gather(channel=0) {
    const n=this.clone();
    n.gatherNode=nodeObject(channel,"int");
    n.nodeType="vec4";
    return n;
  }
  getSampler() { return this.sampler; }
  setSampler(value) { this.sampler = value; return this; }
  size(level) { return textureSize(this,level); }
}
export class Texture3DNode extends TextureNode {
  isTexture3DNode = true;
  getInputType() { return "texture3D"; }
  getDefaultUV() { return vec3(.5); }
  setUpdateMatrix() { return this; }
  normal(coords) {
    const at = nodeObject(coords);
    const slopes = [vec3(.01,0,0),vec3(0,.01,0),vec3(0,0,.01)].map(step =>
      this.sample(at.sub(step)).r.sub(this.sample(at.add(step)).r));
    let result = normalize(vec3(...slopes));
    for (const sign of [-1,1]) for (let i=2; i>=0; --i) {
      const c = at["xyz"[i]];
      const limit = sign>0 ? c.lessThan(.0001) : c.greaterThan(.9999);
      result = limit.select(vec3(...[0,1,2].map(k=>i===k?sign:0)),result);
    }
    return result;
  }
}
export class CubeTextureNode extends TextureNode {
  isCubeTextureNode = true;
  getInputType() { return this.value.isDepthTexture ? "cubeDepthTexture" : "cubeTexture"; }
  getDefaultUV() {
    const incident=positionViewDirection.negate();
    const ray=this.value?.mapping===302 ?
      refract(incident,normalView,materialReference("refractionRatio","float")) :
      incident.reflect(normalView);
    return transformDirection(cameraWorldMatrix,ray);
  }
  setUpdateMatrix() { return this; }
}
function textureFor(Class,value,coord,level,bias) {
  if (value?.isReferenceNode) value=value.setup();
  if (value?.isTextureNode) {
    let n = coord == null ? value.clone() : value.sample(coord);
    if (level != null) n = n.level(level);
    return bias == null ? n : n.bias(bias);
  }
  if (!value?.isTexture) throw TypeError("texture() expects a texture");
  return new Class(value,coord,level,bias);
}
export const texture = (value=new Texture(),...rest) => textureFor(TextureNode,value,...rest);
export const texture3D = (...args) => textureFor(Texture3DNode,...args);
export const cubeTextureBase = (value=new CubeTexture(),...rest) => new CubeTextureNode(value,...rest);
export const cubeTexture = (value=new CubeTexture(),...rest) => textureFor(CubeTextureNode,value,...rest);
export const uniformTexture = value => Object.assign(texture(value),{mergeable:false});
export const uniformCubeTexture = value => Object.assign(cubeTexture(value),{mergeable:false});
export const textureLoad = (t,p,level=0) => textureResource(t).load(p).level(level);
export const textureLevel = (t,p,level) => texture(t,p).level(level);
export const texture3DLevel = (t,p,level) => texture3D(t,p).level(level);
export const texture3DLoad = (t,p,level=0) => texture3D(t,p,level).setSampler(false);
export class MaxMipLevelNode extends UniformNode {
  constructor(node) {
    super(0,"float");
    this.textureNode=textureResource(node);
    this.isMaxMipLevelNode=true;
    this.updateType="render";
    this.update();
  }
  get texture() { return this.textureNode.value; }
  update() {
    const first = this.texture.images?.[0] ?? this.texture.image;
    const image = first?.image ?? first;
    if (image?.width) this.value = Math.log2(Math.max(image.width,image.height));
  }
}
export const maxMipLevel = t => new MaxMipLevelNode(t);
export class TextureSizeNode extends Node {
  constructor(value, level = 0) {
    const t = textureResource(value), mip = nodeObject(level,"int");
    const type = t.samplerType === "sampler3D" || t.samplerType === "sampler2DArray" ? "uvec3" : "uvec2";
    super(type, [mip], s => type+"("+s.generateTextureSize(t.value,s.sampler(t.getBase()),
      "int("+s.build(mip)+")")+")");
    this.textureNode = t;
    this.isTextureSizeNode = true;
  }
}
export const textureSize = (...args) => new TextureSizeNode(...args);
function dependsOnTexture(root) {
  const seen = new Set(),
    stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (seen.has(node)) continue;
    seen.add(node);
    if (node.isTextureNode) return true;
    stack.push(...node.deps);
  }
  return false;
}
// Forward differences of the height are taken by resampling textures at
// neighbouring pixels. A height with no texture input has no such difference,
// so the shading normal is the interpolated one, as in Three.
function bumpExpression(height,scale,normal) {
  const h = nodeObject(height),
    k = nodeObject(scale);
  if (!dependsOnTexture(h)) return normal;
  return new Node("vec3", [h, k, normal], (s) => {
    const sample = (shift) =>
      cast(s.isolated({ shiftUV: shift }, h), h.nodeType, "float");
    const base = sample((at) => at);
    const dx = sample((at) => add(at, dFdx(at)));
    const dy = sample((at) => add(at, dFdy(at)));
    s.functions.add("bump");
    return (
      "nodePerturbNormal("+s.build(normal)+",vec2(" +
      dx +
      "-" +
      base +
      "," +
      dy +
      "-" +
      base +
      ")*" +
      cast(s.build(k), k.nodeType, "float") +
      ")"
    );
  });
}

export class BumpMapNode extends TempNode {
  constructor(textureNode,scaleNode=null,normalNode=normalView) {
    const result = bumpExpression(textureNode,scaleNode ?? 1,normalNode);
    super("vec3",[result],s=>s.build(result),true);
    Object.assign(this,{textureNode,scaleNode,normalNode,isBumpMapNode:true});
  }
}
export const bumpMap = (...args)=>new BumpMapNode(...args);

const chunks = {
  noise,
  frame: `
mat3 nodeTangentFrame(vec3 N,vec2 st){
 vec3 q0=dFdx(-vViewPosition),q1=dFdy(-vViewPosition);
 vec2 st0=dFdx(st),st1=dFdy(st);
 vec3 q1perp=cross(q1,N),q0perp=cross(N,q0);
 vec3 T=q1perp*st0.x+q0perp*st1.x,B=q1perp*st0.y+q0perp*st1.y;
 float det=max(dot(T,T),dot(B,B));
 float scale=det==0.?0.:inversesqrt(det);
 return mat3(T*scale,B*scale,N);
}`,
  bump: `
vec3 nodePerturbNormal(vec3 surfaceNormal,vec2 dHdxy){
 vec3 sigmaX=normalize(dFdx(-vViewPosition)),sigmaY=normalize(dFdy(-vViewPosition));
 vec3 r1=cross(sigmaY,surfaceNormal),r2=cross(surfaceNormal,sigmaX);
 float det=dot(sigmaX,r1)*(gl_FrontFacing?1.:-1.);
 vec3 gradient=sign(det)*(dHdxy.x*r1+dHdxy.y*r2);
 return normalize(abs(det)*surfaceNormal-gradient);
}`,
};

export class NodeBuilder extends FunctionBuilder {
  constructor(vertex = false, textures = [], link = {}) {
    super();
    // Public builders take (object, renderer, parser). The internal stage
    // compiler shares a link record and texture list across both shaders.
    if (typeof vertex!=="boolean") {
      const object=vertex, renderer=textures;
      this.parser=link;
      this.compute=object?.isComputeNode ? object : null;
      link={object,renderer,material:object?.material ?? null};
      textures=[];
      vertex=false;
      this._stage=null;
      this.nodes=[];
    }
    this.vertex = vertex;
    this.lines = [];
    this.names = new Map();
    this.inputs = new Set();
    this.attributes = new Map();
    // Fragment shading and the final output share one set of declarations.
    const stage = vertex ? "vertexHelpers" : "fragmentHelpers";
    const helpers = link[stage] ??= { functions:new Set(), structs:new Map() };
    this.functions = helpers.functions;
    this.codes={};
    this.structs = helpers.structs;
    this.textures = textures;
    this.link = link;
    this.camera=link.renderer?.nodeFrame?.camera ?? null;
    this.scene=link.renderer?.nodeFrame?.scene ?? null;
    this.clippingContext = link.clippingContext ?? null;
    this.hardwareClipping = !!this.clippingContext?.hardware;
    this.globalCache = this.cache = new NodeCache();
    this.updateNodes = link.updateNodes ??= this._stage===null ? new UpdateList() : new Set();
    this.parameters = link.parameters ??= new Map();
    this.varyings = link.varyings ??= new Map();
    this.buffers = link.buffers ??= new Map();
    this.context = mergeContext(link.renderer?.contextNode?.getFlowContextData?.(),
      link.material?.contextNode?.getFlowContextData?.());
    this.count = 0;
  }
  get shaderStage() { return this._stage!==undefined ? this._stage : this.compute ? "compute" : this.vertex ? "vertex" : "fragment"; }
  set shaderStage(value) { this.setShaderStage(value); }
  setShaderStage(value) { this._stage=value;this.vertex=value==="vertex"; }
  getShaderStage() { return this.shaderStage; }
  setBuildStage(value) { this.buildStage=value; }
  getBuildStage() { return this.buildStage ?? null; }
  setContext(value) { this.context=value; }
  getContext() { return this.context; }
  addContext(value) {
    const previous=this.context;
    this.context=mergeContext(previous,value);
    return previous;
  }
  getSharedContext() {
    const shared={...this.context};
    for (const key of ["material","getUV","getOutput","getTextureLevel","getAO","getGI","getShadow","nodeLoop","nodeBlock"])
      delete shared[key];
    return shared;
  }
  format(value,from,to) {
    if (this.isReference(to) || this.isReference(from)) return value;
    const text=cast(value,this.getVectorType(from),this.getVectorType(to));
    return this.webgpu && text!==value ? text.replace(/^([biu]?vec[234]|mat[234]|float|int|uint)\(/,
      (_,type)=>this.getType(type)+"(") : text;
  }
  getHash() { return this.vertexShader+this.fragmentShader+this.computeShader; }
  getAttribute(name,type=null) {
    const attrs=this._inputAttrs ??= new Map();
    if (!attrs.has(name)) {
      const attr=this.getGeometryAttribute(name);
      attrs.set(name,new NodeAttribute(name,type ?? (attr ? this.getTypeFromAttribute(attr) : null)));
    }
    return attrs.get(name);
  }
  getAttributesArray() { return [...(this._inputAttrs?.values() ?? []),...this.bufferAttributes]; }
  getUniformFromNode(node,type,stage=this.shaderStage,name=null) {
    const data=this.getDataFromNode(node,stage,this.globalCache);
    if (!data.uniform) {
      const index=this._declarationIndex++;
      if (type==="buffer" && !this.webgpu) name=null;
      const binding=new NodeUniform(name ?? "nodeUniform"+index,type,node);
      this.registerDeclaration(binding,stage);
      (this.uniforms[stage] ??= []).push(binding);
      this._bindUniform(binding,stage,data);
      data.uniform=binding;
    }
    return data.uniform;
  }
  getNodeUniform(uniform,type=uniform.type) {
    const width=this.getTypeLength(type),matrix=this.isMatrix(type);
    if (width===0) throw TypeError("Unknown uniform type "+type);
    const kind=type==="color" ? "Color" : matrix ? "Matrix"+type.at(-1) : width===1 ? "Number" : "Vector"+width;
    const itemSize=width===9 ? 12 : width;
    const boundary=matrix ? (width===4 ? 8 : itemSize*4) : width===3 ? 16 : width*4;
    return {name:uniform.name,nodeUniform:uniform,value:uniform.value,boundary,itemSize,offset:0,index:0,
      ["is"+kind+"Uniform"]:true,getValue:()=>uniform.value,getType:()=>uniform.type};
  }
  getVaryingFromNode(node,name=null,type=node.getNodeType(this),interpolation=null,sampling=null) {
    const data=this.getDataFromNode(node,"any");
    if (data.varying) return data.varying;
    // Named varyings are shared across the fragment and output graphs.
    if (name && node.isVaryingNode) {
      const table=this.link.namedVaryings ??= new Map();
      if (table.has(name)) return data.varying=table.get(name);
      if (!/^[a-zA-Z_][A-Za-z0-9_]*$/.test(name) || name.startsWith("gl_"))
        throw TypeError("Invalid varying name "+name);
      this.varyings.set(node,name);
    }
    const varying=new NodeVarying(name ?? this.varying(node),type,interpolation,sampling);
    if (name && node.isVaryingNode) this.link.namedVaryings.set(name,varying);
    this._varyingList.push(varying);
    return data.varying=varying;
  }
  getVarFromNode(node,name=null,type=node.getNodeType(this),stage=this.shaderStage,readOnly=false,local=false,key="variable") {
    const data=this.getDataFromNode(node,stage);
    const property=this.getSubBuildProperty(key);
    if (!data[property]) {
      if (name==null) {
        const sequence=readOnly ? "nodeConst" : "nodeVar";
        const index=this.vars[sequence] ?? 0;
        this.vars[sequence]=index+1;
        name=sequence+index;
      }
      const value=new NodeVar(this.getSubBuildProperty(name),type,readOnly,node.getArrayCount?.(this),local);
      this.registerDeclaration(value,stage);
      if (!readOnly && !local) (this.vars[stage] ??= []).push(value);
      data[property]=value;
    }
    return data[property];
  }
  getCodeFromNode(node,type,stage=this.shaderStage) {
    const data=this.getDataFromNode(node,stage);
    if (!data.code) {
      data.code=new NodeCode(this.unique("code"),type);
      (this.codes[stage] ??= []).push(data.code);
    }
    return data.code;
  }
  getCodes(stage=this.shaderStage) {
    return (this.codes[stage] ?? []).map(entry=>entry.code+"\n").join("");
  }
  needsPreviousData() { return !!this.link.previous || !!this.renderer?.getMRT?.()?.has("velocity"); }
  getVertexIndex() { return "uint(gl_VertexID)"; }
  getInstanceIndex() { return this.compute ? "nodeIndex" : "(uint(gl_InstanceID)+uint(extra[2].x))"; }
  getDrawIndex() {
    return this.object?._batchOwner ? "("+this.getInstanceIndex()+"+uint(extra[2].y))" : "0u";
  }
  isAvailable(feature) {
    if (feature==="float32Filterable") return !!this.renderer?.hasFeature?.("float32-filterable");
    if (feature==="clipDistance") return !!clipDriver(this.renderer);
    if (feature==="storageBuffer" || feature==="indirectStorageBuffer")
      return this.compute || !!this.renderer?.backend?.isWebGPUBackend || this.renderer?.backend?.name==="Metal";
    if (feature==="swizzleAssign") return true;
    return !!this.renderer?.hasFeature?.(feature);
  }
  enableHardwareClipping(count) {
    if (!Number.isInteger(count) || count<1 || count>8 || !this.isAvailable("clipDistance"))
      throw Error("Hardware clipping requires 1 to 8 clip distances on a supported device");
    this.hardwareClipping=true;
    this.clipDistanceCount=count;
  }
  getClipDistance() { return "gl_ClipDistance"; }
  enableSubGroups() {
    if (this.shaderStage==="vertex") throw Error("Subgroups cannot run in the vertex stage");
    const backend=this.renderer?.backend;
    const webgpu=this.webgpu ?? backend?.isWebGPUBackend;
    if (this.compute ? this.subgroupsAvailable===false : webgpu ?
        backend?.device?.features.has("subgroups")===false :
        !backend?.isMetalBackend && backend?.name!=="Metal")
      throw Error("This shader requires a device with subgroup support");
    this.link.subgroups=true;
    return webgpu;
  }
  subgroupInput(name,builtin) {
    if (!this.enableSubGroups()) return builtin;
    this.functions.add({code:"uint "+name+";"});
    return name;
  }
  getSubgroupSize() { return this.subgroupInput("cpp3SubgroupSize","gl_SubgroupSize"); }
  getInvocationSubgroupIndex() { return this.subgroupInput("cpp3SubgroupLane","gl_SubgroupInvocationID"); }
  getSubgroupIndex() {
    if (!this.compute) throw Error("subgroupIndex requires a compute shader");
    return this.subgroupInput("cpp3SubgroupId","gl_SubgroupID");
  }
  hasBuiltin(name) {
    return this.shaderStage==="compute" && (Object.hasOwn(computeSymbols,name) ||
      Object.values(computeSymbols).includes(name) || (name==="subgroupSize" && this.isAvailable("subgroups")));
  }
  getInvocationLocalIndex() {
    if (!this.compute) throw Error("invocationLocalIndex requires a compute shader");
    return "gl_LocalInvocationIndex";
  }
  createRenderTarget(width,height,options) { return new WebGLRenderTarget(width,height,options); }
  createCubeRenderTarget(size,options) { return new CubeRenderTarget(size,options); }
  get renderer() { return this.link.renderer; }
  get material() { return this.link.material; }
  set material(value) { this.link.material=value; }
  get object() { return this.link.object; }
  get geometry() { return this.object?.geometry; }
  getGeometryAttribute(name) {
    (this.link.geometryInputs ??= new Set()).add(name);
    return this.geometry?.attributes[name];
  }
  hasGeometryAttribute(name) { return !!this.getGeometryAttribute(name); }
  getSubBuild() { return this.subBuild; }
  getCache() { return this.cache; }
  setCache(cache) { this.cache = cache; }
  getCacheFromNode(node,parent=true) {
    const data = this.getDataFromNode(node);
    return data.cache ??= new NodeCache(parent ? this.cache : null);
  }
  getDataFromNode(node,stage=this.shaderStage,cache=null) {
    cache ??= node.isGlobal?.(this) ? this.globalCache : this.cache;
    let data=cache.getData(node);
    if (!data) cache.setData(node,data=Object.create(null));
    const entry=data[stage] ??= {};
    if (!this.subBuildLayers.length) return entry;
    const subBuilds=data.any?.subBuilds, layer=this.getClosestSubBuild(subBuilds);
    if (!layer) return entry;
    const scoped=entry.subBuildsCache ??= Object.create(null);
    return scoped[layer] ??= {subBuilds};
  }
  unique(prefix) {
    return "node_" + prefix + (this.vertex ? "_v" : "_f") + this.count++;
  }
  parameter(node) {
    if (node.getSharedNode) node=node.getSharedNode(this);
    if (!this.parameters.has(node))
      this.parameters.set(node, "nodeUniform" + this.parameters.size);
    return this.parameters.get(node);
  }
  varying(node) {
    if (!this.varyings.has(node))
      this.varyings.set(node, "nodeVarying" + this.varyings.size);
    return this.varyings.get(node);
  }
  sampler(value) {
    if (value._inspectorNode) this.updateNodes.add(value._inspectorNode);
    if (value.updateType || value.updateBeforeType || value.updateAfterType) this.updateNodes.add(value);
    if (value.passNode && !(this.object?.isQuadMesh && value.passNode.isReflectorBaseNode))
      (this.link.passes ??= new Set()).add(value.passNode);
    if (value.getSharedNode) value=value.getSharedNode(this);
    let index = this.textures.indexOf(value);
    if (index < 0) index = this.textures.push(value) - 1;
    return "nodeTexture" + index;
  }
  helpers(includeStructs = true) {
    const code = new Set([...this.functions].map(name => name.code ?? chunks[name]));
    return [...(includeStructs ? this.structs.values() : []), ...code].join("\n") + "\n";
  }
  addStack() {
    this.stacks.push(getCurrentStack());
    this.stack=new StackNode(this.stack);
    setCurrentStack(this.stack);
    return this.stack;
  }
  removeStack() {
    const stack=this.stack;
    if (!stack) throw Error("No shader stack to remove");
    for (const node of stack.nodes) this.getDataFromNode(node).stack=stack;
    this.stack=stack.parent;
    setCurrentStack(this.stacks.pop());
    return stack;
  }
  prepareNode(node,output=null) {
    if (!node.emit) {
      const shared=this.getNodeFromHash(node.getHash(this));
      if (shared && shared!==node) return this.prepareNode(shared,output);
    }
    const props=this.getNodeProperties(node);
    if (!props.initialized) {
      this.addNode(node);
      const previous=this.buildStage;
      this.addChain(node);
      this.buildStage="setup";
      try {
        if (node.emit) {
          // Intrinsics have already captured their expression and arguments.
          // Never run the sampling or reference callbacks during analysis.
          const children=node.isStackNode ? [...node.nodes,node.outputNode] : node.deps;
          children.forEach((child,i)=>props["node"+i]=child);
        } else {
          node.updateReference(this);
          const stack=this.addStack();
          try {
            props.outputNode=node.setup(this) ?? props.outputNode;
            if (props.outputNode!=null) props.outputNode=nodeObject(props.outputNode);
            if (stack.nodes.length) {
              stack.outputNode=props.outputNode;
              props.outputNode=stack;
            }
          } finally { this.removeStack(); }
        }
        for (const child of Object.values(props)) {
          if (!child?.isNode) continue;
          if (child.parents===true) (this.getNodeProperties(child).parents ??= []).push(node);
          if (!child.emit) child.build(this);
        }
        props.initialized=true;
        this.addSequentialNode(node);
      } catch (error) {
        delete this.getDataFromNode(node,"any").properties;
        throw error;
      } finally {
        this.removeChain(node);
        this.buildStage=previous;
      }
    }
    if (this.buildStage==="analyze") {
      node.analyze(this,output);
      return null;
    }
    return props.outputNode;
  }
  _customExpression(node) {
    const previous=this.buildStage;
    try {
      const data=this.getDataFromNode(node);
      if (!data.usageCount) {
        this.buildStage="analyze";
        this.prepareNode(node);
      }
      this.buildStage="generate";
      this.addChain(node);
      try {
        const type=node.getNodeType(this) ?? "void";
        const code=node.generate(this,type);
        if (!code && type!=="void") throw TypeError("No expression generated by "+node.type);
        return {type,code:code ?? ""};
      } finally { this.removeChain(node); }
    } finally { this.buildStage=previous; }
  }
  // Emits dependencies first without recursing through long hash chains.
  build(root) {
    if (root===undefined) {
      for (const _ of this._buildSteps()) { /* finish each pass synchronously */ }
      return this;
    }
    const done = this.names;
    const stack = [[root, false]];
    while (stack.length) {
      const [node, ready] = stack.pop();
      if (done.has(node)) continue;
      if (!ready) {
        if (!node.emit || this.context.overrideNodes?.has(node)) {
          const shared=node.getShared(this);
          if (shared!==node) {
            const expr=this.build(shared);
            done.set(node,cast(expr,shared.getNodeType(this),node.nodeType));
            continue;
          }
        }
        stack.push([node, true]);
        // LIFO scheduling must preserve left-to-right graph order. Shared
        // nodes use the first definition encountered for a given hash.
        for (let i=node.deps.length-1;i>=0;i--) {
          const dep=node.deps[i];
          if (!done.has(dep)) stack.push([dep, false]);
        }
        continue;
      }
      if (node._inspectorNode) this.updateNodes.add(node._inspectorNode);
      if (node.updateType || node.updateBeforeType || node.updateAfterType) this.updateNodes.add(node);
      const custom=node.emit ? null : this._customExpression(node);
      const type=custom ? custom.type : node.nodeType;
      const expr=custom ? custom.code : node.emit(this);
      if (node.inline || type==="void") done.set(node, expr);
      else {
        const name = (this.vertex ? "v" : "n") + this.count++;
        this.lines.push(type + " " + name + "=" + expr + ";");
        done.set(node, name);
      }
    }
    return done.get(root);
  }
  // Rebuilds a subgraph under another context with its own statements, so
  // nothing built outside can observe the override.
  isolated(context, root, inherit=false) {
    const names = this.names,
      previous = this.context;
    this.names = inherit ? new Map(names) : new Map();
    if (!inherit) for (const [node,id] of names) {
      // Context changes must not redeclare mutable variables.
      if ((node.isVarNode || node.isPropertyNode || node.isAtomicFunctionNode) &&
          !context.overrideNodes?.has(node)) this.names.set(node,id);
    }
    this.context = mergeContext(previous,context);
    try {
      return this.build(root);
    } finally {
      this.names = names;
      this.context = previous;
    }
  }
}

// Lowers named outputs to statements for one shader stage. Returns the body,
// each output's expression, the surface inputs read and resources to bind.
export function compileNodes(outputs, vertex = false, textures = [], link = {}, nodeMaterial = null) {
  const stage = new NodeBuilder(vertex, textures, link);
  const methods = nodeMaterial?.nodeMaterial ?? nodeMaterial;
  if (stage.clippingContext && nodeMaterial?.isNodeMaterial) {
    stage.stack = new StackNode();
    const coverage = vertex ? methods.setupHardwareClipping.call(nodeMaterial,stage) :
      methods.setupClipping.call(nodeMaterial,stage);
    stage.materialClipping = true;
    stage.build(stage.stack);
    if (coverage) stage.build(coverage);
    stage.materialClipping = false;
  }
  const results = {};
  if (nodeMaterial?.isNodeMaterial && !vertex && !nodeMaterial.fragmentNode) {
    methods.setupAmbientOcclusion.call(nodeMaterial,stage);
    const ao=stage.context.ambientOcclusion;
    if (ao!=null) stage.lines.push("indirectAO="+nodeObject(ao).build(stage,"float")+";");
    const indirect=!nodeMaterial.lightsNode ? stage.context.getGI?.(null,stage) : null;
    if (indirect!=null) results.gi=nodeObject(indirect).build(stage,"vec3");
  }
  for (const [key, { node, type }] of Object.entries(outputs)) {
    const value = nodeObject(node);
    results[key] = value.build(stage,type);
  }
  if (link.nodes) for (const node of stage.names.keys()) link.nodes.add(node);
  return {
    results,
    body: stage.lines.join("\n"),
    inputs: stage.inputs,
    attributes: stage.attributes,
    textures: stage.textures,
    parameters: stage.parameters,
    varyings: stage.varyings,
    buffers: stage.buffers,
    functions: stage.helpers(),
  };
}

// Statement graphs. A function records a fresh block on each invocation.
// Evaluation stays in the shader, including conditional texture reads.
let block = null;
export const getCurrentStack = () => block;
export function setCurrentStack(stack) { block = stack; }
function withStack(stack,fn) {
  const parent = block;
  block = stack;
  try { return fn(); }
  finally { block = parent; }
}
function capture(fn) {
  const body = new StackNode(block);
  body.value = withStack(body,fn);
  return body;
}
function statement(emit) {
  if (!block) throw Error("A shader statement needs a Fn() block");
  const n = new Node("void",[],s=>{ emit(s); return ""; },true);
  return append(n);
}
function emitBlock(s, body, nested = false) {
  const names = s.names;
  if (nested) s.names = new Map(names);
  const current=body._currentNode;
  s.setActiveStack(body);
  try {
    for (const node of body.nodes) {
      body._currentNode=node;
      s.build(node);
    }
  } finally {
    body._currentNode=current;
    s.removeActiveStack(body);
    s.names=names;
  }
}
export function append(value) {
  if (block) block.addToStack(value);
  return value;
}
export const Stack = append;
export class StackNode extends Node {
  constructor(parent = null) {
    super("void",[],s=>{
      emitBlock(s,this);
      return this.outputNode ? s.build(this.outputNode) : "";
    },true);
    this.parent = parent;
    this.nodes = [];
    this.outputNode = null;
    this.isStackNode = true;
  }
  get outputNode() { return this._output; }
  set outputNode(value) { this._output = value; this.nodeType = value?.nodeType ?? "void"; }
  addToStack(node,index=-1) {
    if (!node?.isNode) throw TypeError("Expected a shader node");
    if (index < 0) this.nodes.push(node);
    else this.nodes.splice(index,0,node);
    return this;
  }
  addToStackBefore(node,before=null) { return this.addToStack(node,before ? this.nodes.indexOf(before) : 0); }
  If(test,action) { this.branch = withStack(this,()=>If(test,action)); return this; }
  ElseIf(test,action) { withStack(this,()=>this.branch.ElseIf(test,action)); return this; }
  Else(action) { withStack(this,()=>this.branch.Else(action)); return this; }
  Switch(value) { this.branch = Switch(value); return this; }
  Case(...args) { withStack(this,()=>this.branch.Case(...args)); return this; }
  Default(action) { withStack(this,()=>this.branch.Default(action)); return this; }
}
export const stack = parent => new StackNode(parent);
export class VarNode extends Node {
  setAssignable(value) { this.assignable=value; return this; }
  getAssignable() { return this.assignable; }
  constructor(value, name = null, readOnly = false) {
    const node = nodeObject(value);
    super(node.nodeType, [node], s => {
      const id = s.unique("local");
      const dimension = node.count ? "[" + node.count + "]" : "";
      s.lines.push(node.nodeType + " " + id + dimension + "=" + s.build(node) + ";");
      return id;
    }, true);
    this.name = name;
    this.readOnly = readOnly;
    this.node=node;
    this.isVarNode = true;
    if (node.count) this.count = node.count;
    if (node.structTypeNode) this.structTypeNode = node.structTypeNode;
    append(this);
  }
}
export const Var = (v, name) => new VarNode(v, name);
export const Const = (v, name) => new VarNode(v, name, true);
export class PropertyNode extends Node {
  constructor(type, name = null, varying = false) {
    super(type, [], s => {
      if (varying) return s.varying(this);
      const id = s.unique("property");
      s.lines.push(type + " " + id + "=" + type + "(0);");
      return id;
    }, true);
    this.name = name;
    this.isPropertyNode = true;
    this.varying = varying;
    if (!varying) append(this);
  }
}
export const property = (type, name) => new PropertyNode(type, name);
export const varyingProperty = (type, name) => new PropertyNode(type, name, true);
// GLSL ES 3.00 has no noperspective. Interpolate value*w and w using
// identical sample locations, then divide in the fragment. WebGPU and
// Metal can carry the interpolation qualifiers directly.
function interpolationMode(v,backend) {
  const type=v.interpolationType ?? "perspective", sampling=v.interpolationSampling;
  const integer=/^(?:int|uint|[iu]vec)/.test(v.type);
  if (type==="flat" || integer) return {qualifier:"flat "};
  if (!["perspective","linear","smooth","noperspective"].includes(type) ||
      ![null,"center","centroid","sample"].includes(sampling))
    throw TypeError("Unsupported interpolation for "+v.name);
  const linear=type==="linear" || type==="noperspective";
  const es=!(backend?.isWebGPUBackend || backend?.isMetalBackend || backend?.name==="Metal");
  const location=sampling==="centroid" ? "centroid " : sampling==="sample" && !es ? "sample " : "";
  const qualifier=(linear && !es ? "noperspective " : "smooth ")+location;
  const weight=linear && es ? (location ? "cpp3CentroidW" : "cpp3LinearW") : null;
  return {qualifier,weight};
}
export class VaryingNode extends Node {
  constructor(value, name = null) {
    const node = nodeObject(value);
    super(node.nodeType, [], s => this.generate(s), true);
    this.node = node;
    this.name = name;
    this.isVaryingNode = true;
    this.global = true;
    this.interpolationType = this.interpolationSampling = null;
  }
  getHash(builder) { return this.name || super.getHash(builder); }
  generateNodeType(builder) { return this.node.getNodeType(builder); }
  setInterpolation(type,sampling=null) {
    this.interpolationType=type;
    this.interpolationSampling=sampling;
    return this;
  }
  setupVarying(builder) {
    const data=builder.getNodeProperties(this);
    if (!data.varying) {
      data.node=this.node;
      data.varying=builder.getVaryingFromNode(this,this.name,this.getNodeType(builder),
        this.interpolationType,this.interpolationSampling);
    }
    if (builder.shaderStage==="fragment") data.varying.needsInterpolation=true;
    return data.varying;
  }
  generate(builder) {
    const node=this.node;
    if (builder.vertex || (builder.context.inlineVaryings && !node.isIndexNode &&
        (!node.isAttributeNode || node.getContextAttribute(builder)))) return builder.build(node);
    const v=this.setupVarying(builder);
    if (v.interpolationType || v.interpolationSampling) {
      const modes=builder.link.interpolation ??= new Map();
      if (!modes.has(v.name)) modes.set(v.name,interpolationMode(v,builder.renderer?.backend));
      const weight=modes.get(v.name).weight;
      if (weight) return "("+v.name+"/"+weight+")";
    }
    return v.name;
  }
}
export const varying = (node, name) => new VaryingNode(node, name);
export const vertexStage = value => varying(value);
export class AssignNode extends Node {
  needsSplitAssign(builder) {
    const n=this.targetNode;
    return !!n.isSplitNode && n.components.length>1 && !builder.isAvailable("swizzleAssign") &&
      "xyzw".slice(0,builder.getTypeLength(n.node.getNodeType(builder)))!==n.components;
  }
  constructor(target, source, op = "=") {
    const value = nodeObject(source, target.nodeType);
    if (target.readOnly) throw Error("Cannot assign to a shader constant");
    super(target.nodeType, [target, value], s => {
      const name = s.build(target);
      const expr = cast(s.build(value), value.nodeType, target.nodeType);
      if (s.compute) s.assign(target, name, op, expr);
      else s.lines.push(name + op + expr + ";");
      return name;
    }, true);
    this.targetNode = target;
    this.sourceNode = value;
    this.isAssignNode = true;
  }
}
export function assign(target, source, op) {
  const node = new AssignNode(target, source, op);
  return block ? append(node) && target : node;
}
for (const [name, symbol] of Object.entries({add:"+=",sub:"-=",mul:"*=",div:"/=",bitAnd:"&=",bitOr:"|=",bitXor:"^="}))
  Node.prototype[name+"Assign"] = function(v) { return assign(this,v,symbol); };
export function If(condition, yes) {
  const arms = [];
  const chain = {
    ElseIf(test, action) {
      arms.push({ condition:nodeObject(test), body:capture(action) });
      return chain;
    },
    Else(action) { arms.push({body:capture(action)}); return chain; },
  };
  chain.ElseIf(condition, yes);
  statement(s => {
    for (let i=0; i<arms.length; i++) {
      const arm = arms[i];
      if (i) s.lines.push("else {");
      if (arm.condition) {
        const value = s.build(arm.condition);
        s.lines.push("if(" + cast(value, arm.condition.nodeType, "bool") + "){");
      }
      emitBlock(s,arm.body,true);
      if (arm.condition) s.lines.push("}");
    }
    for (let i=1; i<arms.length; i++) s.lines.push("}");
  });
  return chain;
}
export function Switch(value) {
  const target = nodeObject(value);
  let branches;
  return {
    Case(...args) {
      const fn = args.pop();
      if (!args.length || typeof fn !== "function") throw TypeError("Case needs values and a function");
      const test = args.map(v=>target.equal(nodeObject(v,target.nodeType))).reduce((a,b)=>a.or(b));
      if (branches) branches.ElseIf(test,fn);
      else branches = If(test,fn);
      return this;
    },
    Default(fn) {
      if (!branches) throw Error("Default needs a preceding Case");
      branches.Else(fn);
      return this;
    },
  };
}
export const Return = () => statement(s=>{s.hasReturn=true; s.lines.push("return;");});
export function Discard(condition) {
  const discard = () => statement(s => s.lines.push("discard;"));
  if (condition === undefined) discard();
  else If(condition,discard);
}
Node.prototype.discard = function() { Discard(this); return this; };
export const Break = () => statement(s => s.lines.push("break;"));
export const Continue = () => statement(s => s.lines.push("continue;"));
export class ContextNode extends Node {
  constructor(node=null,value={}) {
    super(node?.nodeType ?? "void",[],s=>node ? s.isolated(this.value,node) : "",true);
    Object.assign(this,{node,value,isContextNode:true});
    if (node?.structTypeNode) this.structTypeNode=node.structTypeNode;
  }
  getScope() { return this.node?.getScope() ?? this; }
  getMemberType(builder,name) { return this.node?.getMemberType(builder,name) ?? "void"; }
  getFlowContextData() {
    let result={};
    this.traverse(node=>{if(node.isContextNode) result=mergeContext(result,node.value);});
    return result;
  }
}

export class LoopNode extends Node {
  constructor(params) {
    super("void",[],s=>this.generate(s),true);
    const callback = params.at(-1);
    if (typeof callback !== "function") throw TypeError("Loop needs a callback");
    this.params = params;
    this.isLoopNode = true;
    const variables = {};
    const bounds = params.length === 1 ? [true] : params.slice(0,-1);
    this.loops = bounds.map((options,i) => {
      if (typeof options === "boolean" || options?.nodeType === "bool")
        return {test:nodeObject(options)};
      const o = options?.isNode || typeof options === "number" ? {end:options} : options;
      const type = o.type ?? "int";
      if (!["int","uint","float"].includes(type)) throw TypeError("Invalid loop counter type");
      const counter = new Node(type, [], s => s.unique("iterator"), true);
      variables[o.name ?? this.getVarName(i)] = counter;
      const reverse = o.end == null;
      const start = nodeObject(o.start ?? 0,type), end = nodeObject(o.end ?? 0,type);
      const condition = o.condition ?? (reverse || o.start > o.end ? ">=" : "<");
      if (!["<", ">", "<=", ">=", "!="].includes(condition)) throw Error("Invalid loop comparison");
      return {counter,type,start,end,condition,reverse,update:o.update};
    });
    for (const loop of this.loops) if (typeof loop.update === "function")
      loop.step = capture(()=>loop.update(variables));
    this.body = capture(() => callback(variables));
  }
  getVarName(i) { return String.fromCharCode(105+i); }
  getProperties(builder) {
    const properties=builder.getNodeProperties(this);
    if (!properties.stackNode) {
      // The body and update were captured at construction. Inspecting them
      // must never invoke an author's callbacks a second time.
      properties.stackNode=this.body;
      const result=this.body.value?.isNode ? this.body.value : this.body;
      properties.returnsNode=new ContextNode(result,{nodeLoop:this,nodeBlock:builder.createBlock()});
      const step=this.loops[0]?.step;
      if (step) properties.updateNode=new ContextNode(step,{nodeLoop:this});
    }
    return properties;
  }
  generate(s) {
    const {names,context}=s;
    s.names = new Map(names);
    s.context={...context,nodeLoop:this,nodeBlock:s.createBlock()};
    try {
      for (const {test,counter,type,start,end,condition,reverse,update,step} of this.loops) {
        if (test) {
          s.lines.push("while(true){");
          // Evaluate the condition inside each iteration so it can observe
          // earlier assignments to loop variables.
          if (!test.isVarNode && !test.isPropertyNode) s.names.delete(test);
          s.lines.push("if(!("+s.build(test)+")) break;");
          continue;
        }
        const k = s.build(counter);
        const initial = start.build(s,type) + (reverse ? "-"+type+"(1)" : "");
        const limit = end.build(s,type);
        const descending = condition.startsWith(">");
        if (step) {
          // Place a custom update before the next test so continue still
          // executes it, and skip it on the first iteration.
          const first = s.unique("first");
          s.lines.push(type+" "+k+"="+initial+";bool "+first+"=true;while(true){if(!"+first+"){");
          emitBlock(s,step,true);
          s.lines.push("}"+first+"=false;if(!("+k+condition+limit+")) break;");
          continue;
        }
        let delta;
        if (typeof update === "string") {
          if (!/^(?:\+\+|--|[-+*/]=\s*\d+(?:\.\d*)?u?)$/.test(update))
            throw Error("Invalid loop step");
          delta = update;
        } else delta = (descending ? "-=" : "+=") + nodeObject(update ?? 1,type).build(s,type);
        const guard = type==="uint" && descending && condition===">=" ? "&&"+k+"!=0xffffffffu" : "";
        s.lines.push("for("+type+" "+k+"="+initial+";"+k+condition+limit+guard+";"+k+delta+"){");
      }
      emitBlock(s,this.body,true);
      for (const _ of this.loops) s.lines.push("}");
    } finally { s.names=names; s.context=context; }
    return "";
  }
}
export const Loop = (...args) => append(new LoopNode(args));
function change(value,op,before) {
  const target = nodeObject(value);
  return append(new Node(before ? target.nodeType : "int", [target],s=>{
    if (target.readOnly) throw Error("Cannot modify a shader constant");
    const id = s.unique("step"), name = s.build(target);
    if (!before) s.lines.push("int "+id+"=int("+name+");");
    const one = target.nodeType+"(1)";
    if (s.compute) s.assign(target,name,op,one);
    else s.lines.push(name+op+one+";");
    if (before) s.lines.push(target.nodeType+" "+id+"="+name+";");
    return id;
  },true));
}
export const increment = v => change(v,"+=",false);
export const decrement = v => change(v,"-=",false);
export const incrementBefore = v => change(v,"+=",true);
export const decrementBefore = v => change(v,"-=",true);
for (const [name,fn] of Object.entries({increment,decrement,incrementBefore,decrementBefore}))
  addMethodChaining(name,fn);
class LayoutShader extends Node {
  constructor(fn,type) {
    super(type);
    this.jsFunc=fn;
    this.global=true;
    this.layout=null;
    this.once=false;
  }
  setLayout(spec) {
    this.layout=functionLayout(spec,this.nodeType);
    if (this.layout) this.nodeType=this.layout.type;
    return this;
  }
  getLayout() { return this.layout; }
  call(args) {
    const body=capture(()=>this.jsFunc(args));
    body.outputNode=body.value==null ? null : nodeObject(body.value);
    return body;
  }
}
export function Fn(fn, layout = null) {
  const shader=new LayoutShader(fn,typeof layout==="string" ? layout : null).setLayout(layout);
  let once;
  function invoke(...values) {
    const spec=shader.layout;
    const keyed = values.length===1 && values[0]?.constructor===Object && !values[0].isNode;
    if (spec) {
      const nodes=spec.inputs.map(({name,type},i)=>{
        const v=keyed ? values[0][name] : values[i];
        if (v===undefined) return undefined;
        const n=nodeObject(v,scalarType(type));
        return n.nodeType===type ? n : convert(n,type);
      });
      // A JS default can depend on preceding arguments or caller resources.
      // Expand just that invocation inline so the default sees the call site.
      if (nodes.includes(undefined)) {
        const body=shader.call(functionArgs(spec,nodes));
        if (spec.type==="void") return append(body);
        return body.nodeType===spec.type ? body : convert(body,spec.type);
      }
      const call=new Node(spec.type,nodes,s=>{
        const helper=s.buildFunctionNode(shader);
        s.addInclude(helper);
        const name=s.build(helper);
        const code=name+"("+nodes.map(n=>s.build(n)).join(",")+")";
        if (spec.type!=="void") return code;
        s.lines.push(code+";");
        return "";
      });
      call.shaderNode=shader;
      return spec.type==="void" ? append(call) : call;
    }
    if (shader.once && once) return once;
    // Named inputs may carry resources and configuration as well as values.
    const argument=v=>v==null || typeof v==="function" || (typeof v==="object" &&
      !Array.isArray(v) && !ArrayBuffer.isView(v) && !NodeUtils.getValueType(v)) ? v : nodeObject(v);
    const args=keyed ? Object.fromEntries(Object.entries(values[0]).map(([name,v])=>[name,argument(v)])) :
      values.map(v=>nodeObject(v));
    const body=shader.call(args);
    if (!body.outputNode && block) append(body);
    if (shader.once) once=body;
    return body;
  }
  invoke.isFn=true;
  invoke.shaderNode=shader;
  Object.defineProperty(invoke,"layout",{get:()=>shader.layout,set:spec=>shader.setLayout(spec)});
  invoke.setLayout=spec=>{ shader.setLayout(spec);return invoke; };
  invoke.once=(subBuilds=null)=>{ shader.once=true;shader.subBuilds=subBuilds;return invoke; };
  return invoke;
}
export const ShaderNode = Fn;
export function nodeProxyConstructor(factory,instance) {
  return new Proxy(factory,{
    get(target,key) { return key in instance ? Reflect.get(instance,key,instance) : Reflect.get(target,key); },
    set(target,key,value) { return Reflect.set(instance,key,value,instance); },
    has(target,key) { return key in instance || key in target; },
  });
}
export function nodeProxy(Class,scope = null,factor = null,settings = {}) {
  let min = 0, max = Infinity, name = Class.name;
  const create = (...args) => {
    if (args.length < min || args.length > max)
      throw TypeError(name+" expected "+min+(min===max ? "" : " to "+max)+" arguments");
    const values = args.map(v=>typeof v === "number" || typeof v === "boolean" ? nodeObject(v) : v);
    const obj = new Class(...(scope == null ? [] : [scope]), ...values,
      ...(factor == null ? [] : [factor]));
    return Object.assign(obj,settings);
  };
  create.setParameterLength = (a,b = a)=>{ min = a; max = b; return create; };
  create.setName = value=>{ name = value; return create; };
  return create;
}
export const nodeProxyAssignable = (Class,scope,factor,settings) =>
  nodeProxy(Class,scope,factor,{...settings,assignable:true});
export const nodeImmutable = (Class,...args) => new Class(...args);
export function nodeObjectAssignable(value,hint) {
  const n = nodeObject(value,hint);
  n.assignable = true;
  return n;
}
export const nodeObjects = values => Object.fromEntries(Object.entries(values).map(([k,v]) => [k,nodeObject(v)]));
export const nodeArray = values => values.map(v => nodeObject(v));

export const positionGeometry = input("vec3","positionGeometry","nodePositionGeometry","cpp3GeometryPosition");
export const normalGeometry = input("vec3","normalGeometry","nodeNormalGeometry","cpp3GeometryNormal");
export const normalWorldGeometry = new Node("vec3", [normalViewGeometry], s =>
  "normalize(transpose(mat3(viewMatrix))*" + s.build(normalViewGeometry) + ")");
// scene.hpp multiplies the matrices and takes the inverse transpose in
// double precision before packing the draw. TSL can request either those
// results or the shader product of the individual single-precision inputs.
export const highpModelViewMatrix = matrix(4, () => "modelViewMatrix");
export const highpModelNormalViewMatrix = matrix(3, () => "normalMatrix");
export const modelViewMatrix = matrix(4, s => {
  const override=s.context?.modelViewMatrix;
  return override && override!==modelViewMatrix ? s.build(override) : "(viewMatrix*modelMatrix)";
});
export const modelNormalMatrix = matrix(3, () => "(transpose(mat3(viewMatrix))*mat3(normalMatrix))");
// TSL exposes the WebGPU projection on all backends. The shared draw
// block stores -w..w, including on Metal, until the final native stage.
const gpuClip = "mat4(1.,0.,0.,0.,0.,1.,0.,0.,0.,0.,.5,0.,0.,0.,.5,1.)";
export const cameraProjectionMatrix = matrix(4, () => "("+gpuClip+"*projectionMatrix)");
export const cameraProjectionMatrixInverse = matrix(4, s => "inverse("+s.build(cameraProjectionMatrix)+")");
export const cameraWorldMatrix = matrix(4, () => "inverse(viewMatrix)");
export const cameraNear = uniform(0).onRenderUpdate(({camera}) => camera.near);
export const cameraFar = uniform(0).onRenderUpdate(({camera}) => camera.far);
export const modelPosition = new ModelNode("position");
export const modelViewPosition = new ModelNode("viewPosition");
export const modelScale = new ModelNode("scale");
export const modelDirection = new ModelNode("direction");
export const modelRadius = new ModelNode("radius");
export class FrontFacingNode extends Node {
  isFrontFacingNode = true;
  constructor() { super("bool",[],s=>this.generate(s),true); }
  isCacheable() { return false; }
  generate(s) {
    if (s.shaderStage!=="fragment") return "true";
    return s.material?.side===1 ? "false" : "gl_FrontFacing";
  }
}
export class PointUVNode extends Node {
  isPointUVNode = true;
  constructor() { super("vec2",[],s=>this.generate(s),true); }
  isCacheable() { return false; }
  generate(s) {
    if (s?.shaderStage && s.shaderStage!=="fragment") throw Error("pointUV requires a fragment shader");
    return "vec2(gl_PointCoord.x,1.-gl_PointCoord.y)";
  }
}
export const pointUV=new PointUVNode();
export const frontFacing = new FrontFacingNode();
export const faceDirection = float(frontFacing).mul(2).sub(1);
export class VertexColorNode extends AttributeNode {
  isVertexColorNode = true;
  constructor(index=0) {
    super(index ? "color"+index : "color","vec4");
    this.index=index;
    this.emit=s=>this.generate(s);
  }
  getAttributeName() { return this.attributeName; }
  generate(s) {
    const override=this.getContextAttribute(s);
    if (override && override!==this) return cast(s.isolated({getAttribute:null},override),override.nodeType,"vec4");
    const name=this.getAttributeName(), a=s.getGeometryAttribute(name);
    if (!a) return "vec4(1.)";
    // RGB is already in the interleaved vertex stream even when the
    // material's automatic vertex-color multiplication is disabled.
    if (name==="color" && a.itemSize===3) return s.build(rgbAttribute);
    const type=a.itemSize===4 ? "vec4" : "vec3";
    s.attributes.set(name,type);
    return cast(s.vertex ? name : "nodeAttribute_"+name,type,"vec4");
  }
}
const rgbAttribute=varying(new Node("vec4",[],()=>"vec4(tint,1.)",true));
export const vertexColor = (index=0)=>new VertexColorNode(index);
export class IndexNode extends Node {
  static get type() { return "IndexNode"; }
  static VERTEX="vertex";
  static INSTANCE="instance";
  static DRAW="draw";
  static INVOCATION_LOCAL="invocationLocal";
  static INVOCATION_SUBGROUP="invocationSubgroup";
  static SUBGROUP="subgroup";
  constructor(scope) {
    super("uint",[],s=>this.generate(s),true);
    this.scope=scope;
    this.isIndexNode=true;
  }
  isCacheable() { return false; }
  generate(builder) {
    const name=this.scope;
    const key="get"+name[0].toUpperCase()+name.slice(1)+"Index";
    if (typeof builder[key]!=="function") throw Error("Unsupported index scope "+name);
    if (builder.shaderStage==="fragment" && name!==IndexNode.INVOCATION_SUBGROUP)
      return builder.build(this._varying ??= varying(this));
    return builder[key]();
  }
}
export const vertexIndex = new IndexNode(IndexNode.VERTEX);
export const instanceIndex = new IndexNode(IndexNode.INSTANCE);
export const drawIndex = new IndexNode(IndexNode.DRAW);
export const subgroupIndex = new IndexNode(IndexNode.SUBGROUP);
export const invocationSubgroupIndex = new IndexNode(IndexNode.INVOCATION_SUBGROUP);
export const invocationLocalIndex = new IndexNode(IndexNode.INVOCATION_LOCAL);
export const instanceColor = input("vec3","instanceColor","cpp3InstanceTint");
const batchInfo = referenceAttribute("_batchInfo","vec2");
export const batchIndirectIndex = new Node("uint",[],s=>
  s.object?._batchOwner ? "uint("+s.build(batchInfo)+".x)" : s.build(instanceIndex),true);
export const batchColor = new Node("vec4",[],s=>
  s.build(vec4(instanceColor,s.object?._batchOwner ? batchInfo.y : 1)),true);
export const diffuseColor = input("vec4","diffuseColor","diffuseColor","materialColor");
export const output = input("vec4","output","nodeOutput","materialColor");
export const roughness = input("float","roughness","roughnessFactor","emission.w");
export const metalness = input("float","metalness","metalnessFactor","ambient.w");
for (const type of ["int","uint","float","bool","vec2","vec3","vec4","ivec2","ivec3","ivec4","uvec2","uvec3","uvec4","bvec2","bvec3","bvec4","mat2","mat3","mat4"]) {
  const legacy="to"+type[0].toUpperCase()+type.slice(1);
  const name=legacy.replace(/^to([IUB])vec/,"to$1Vec");
  addMethodChaining(name,(...args)=>construct(type,...args));
  if (legacy!==name) Node.prototype[legacy]=Node.prototype[name];
}
for (const [name,fn] of Object.entries({
  toColor:color,toVertexStage:vertexStage,toAttribute:n=>bufferAttribute(n.value,n.bufferType),
  toVar:Var,toConst:(n,name)=>new VarNode(n,name,true),toVarying:varying,toStack:append,
  select,convert,element:(n,i)=>n.element(i),discard:Discard,compute,computeKernel:(...args)=>computeKernel(...args),
  label:(n,name)=>n.label(name),setName:(n,name)=>n.setName(name),
})) addMethodChaining(name,fn);

// Authored tangents are transformed per vertex. Without one, the
// fragment derivatives of position and UV determine the cotangent frame.
export const tangentGeometry=attribute("tangent","vec4");
export const tangentLocal=tangentGeometry.xyz;
const localBitangent=normalGeometry.cross(tangentLocal).mul(tangentGeometry.w);
export const bitangentGeometry=varying(localBitangent).normalize();
export const bitangentLocal=varying(normalLocal.cross(tangentLocal).mul(tangentGeometry.w)).normalize();
const viewTangent=varying(modelViewMatrix.mul(vec4(tangentLocal,0)).xyz);
const viewBitangent=varying(normalView.cross(viewTangent).mul(tangentGeometry.w));
const derivativeFrame=new Node("mat3",[],s=>{
  if (s.vertex) throw Error("UV derivatives require a fragment shader");
  s.functions.add("frame");
  return "nodeTangentFrame(nonPerturbedNormal,baseUV)";
});
export const tangentViewFrame=derivativeFrame.element(0);
export const bitangentViewFrame=derivativeFrame.element(1);
function axisInView(axis,derived) {
  return new Node("vec3",[],s=>{
    const value=s.vertex || s.hasGeometryAttribute("tangent") ? axis.normalize() : derived;
    return s.build(s.vertex || s.material?.flatShading ? value : value.mul(faceDirection));
  });
}
export const tangentView=axisInView(viewTangent,tangentViewFrame);
export const bitangentView=axisInView(viewBitangent,bitangentViewFrame);
export const tangentWorld=transformDirection(cameraWorldMatrix,tangentView);
export const bitangentWorld=transformDirection(cameraWorldMatrix,bitangentView);
export const TBNViewMatrix=new Node("mat3",[tangentView,bitangentView,normalView],s=>
  "mat3("+[tangentView,bitangentView,normalView].map(node=>s.build(node)).join(",")+")");
export const normalFlat=positionView.dFdx().cross(positionView.dFdy()).normalize();
export const parallaxDirection=positionViewDirection.mul(TBNViewMatrix);
export const parallaxUV=(at,scale)=>nodeObject(at).sub(parallaxDirection.mul(scale));

// Storage is shared by compute and rendering. Direct indexing by instance or
// vertex in a draw can use an ordinary vertex stream without a readback.
function storageType(value) {
  const base = value.array instanceof Uint32Array ? "uint" :
    value.array instanceof Int32Array ? "int" : "float";
  return base==="float" && value.itemSize===16 ? "mat4" : vectorType(base, value.itemSize);
}
export class StorageBufferNode extends BufferNode {
  constructor(value, type = null, count = 0) {
    super(value,type ?? storageType(value),count || value.count);
    this.readOnly = false;
    this.isStorageBufferNode = true;
    this.isPBO = this.isAtomic = false;
    if (this.structTypeNode) value.isStructBuffer = true;
    this.access = "readWrite";
    this.emit = s => {
      if (!s.compute) throw Error("Use .toAttribute() for a storage stream in a draw");
      return s.storageBuffer(this);
    };
  }
  element(index) { return new StorageArrayElementNode(this, nodeObject(index,"uint")); }
  getInputType() { return this.value.isIndirectStorageBufferAttribute ? "indirectStorageBuffer" : "storageBuffer"; }
  setPBO(value) { this.isPBO = value; return this; }
  getPBO() { return this.isPBO; }
  setAtomic(value) { this.isAtomic = value; return this; }
  toAtomic() { return this.setAtomic(true); }
  setAccess(access) { this.access = access; return this; }
  toReadOnly() { return this.setAccess("readOnly"); }
  getAttributeData() {
    const attribute=this.toAttribute();
    return {attribute,varying:this._varying ??= varying(attribute)};
  }
  toAttribute() {
    return this.attributeNode ??= new BufferAttributeNode(this.value, this.bufferType);
  }
}
// Draw-time reads address the existing std430 allocation. An attribute can
// appear in both shader stages and through multiple StorageBufferNodes.
function drawBuffer(s,node,index) {
  const attr=node.value;
  const type=node.structTypeNode ? node.structTypeNode.declare(s) : node.bufferType;
  const width=attr.itemSize, array=attr.array;
  if (node.structTypeNode ? width!==node.structTypeNode.getLength() :
      type!==(width===16 && array instanceof Float32Array ? "mat4" :
        width<=4 ? s.getTypeFromLength(width,s.getTypeFromArray(array)) : null))
    throw TypeError("Storage element layout does not match "+type);
  const reads=s.link.storageReads ??= new Map();
  if (!reads.has(attr)) {
    if (reads.size>=8) throw RangeError("A material can read up to eight storage buffers");
    reads.set(attr,{slot:reads.size,node,type});
  }
  const entry=reads.get(attr);
  if (entry.type!==type) throw TypeError("Conflicting storage element layouts");
  const slot=entry.slot,name="cpp3Read"+slot;
  s.structs.set(name,"layout(std430,binding="+(80+slot)+") readonly buffer CPP3Storage"+slot+
    " { "+type+" "+name+"[]; };");
  return name+"[uint("+s.build(index)+")]";
}
export class StorageArrayElementNode extends ArrayElementNode {
  constructor(node, index) {
    super(node, index);
    this.deps = [];
    this.isStorageArrayElementNode = true;
    this.emit = s => {
      if (s.compute && s.storageElement) return s.storageElement(this);
      if (s.compute) return s.build(node) + "[CPP3_ACTIVE ? uint(" + s.build(index) + ") : 0u]";
      if (s.renderer?.backend?.storageId) return drawBuffer(s,node,index);
      if (!node.isPBO && index === (node.value.isInstancedBufferAttribute ? instanceIndex : vertexIndex)) {
        const stream=node.getAttributeData();
        return s.build(s.vertex ? stream.attribute : stream.varying);
      }
      if (s.generatePBO) return s.generatePBO(this);
      const tex=pboTexture(node,TextureNode);
      return texelRead(s,this,s.sampler(tex),tex.value.image.width+"u");
    };
  }
}
export const storage = (...args) => new StorageBufferNode(...args);
export const storageElement = (value, index) => value.element(index);
function makeArray(Class, count, type) {
  if (type.isStructTypeNode) return storage(new Class(count, type.getLength()), type);
  const width = SIZE[type];
  if (!width || (width > 4 && type!=="mat4") || scalarType(type) === "bool")
    throw TypeError("Unsupported storage type " + type);
  const Type = {float:Float32Array, int:Int32Array, uint:Uint32Array}[scalarType(type)];
  return storage(new Class(count, width, Type), type);
}
export const attributeArray = (count, type = "float") => makeArray(StorageBufferAttribute, count, type);
export const instancedArray = (count, type = "float") => makeArray(StorageInstancedBufferAttribute, count, type);

export class StorageTextureNode extends TextureNode {
  constructor(texture,coordinate=null,value=null) {
    super(texture,coordinate);
    this.isStorageTextureNode=true;
    this.access=NodeAccess.WRITE_ONLY;
    this.mipLevel=0;
    this.storeNode=value==null ? null : nodeObject(value);
    this.nodeType=this.storeNode ? "void" : getTextureType(texture);
    this.inline=!!this.storeNode;
    this.updateMatrix=false;
    const sampled=this.emit;
    this.emit=s=>{
      if (this.storeNode) return this.generateStore(s);
      const expr=s.compute ? this.generateSnippet(s,s.storageImage(this,false),this._location(s),
        null,null,null,null,null,null) : sampled(s);
      return cast(expr,"vec4",this.nodeType);
    };
  }
  generateSnippet(builder,name,uv,level,bias,layer,ref,grad,offset) {
    // When used as an ordinary material texture it has a sampled binding.
    if (!builder.compute && builder.textureSource===this.getBase()) return super.generateSnippet(...arguments);
    return builder.generateStorageTextureLoad(this.value,name,uv,level,layer,offset);
  }
  getInputType() { return "storageTexture"; }
  setAccess(value) {
    if (!Object.values(NodeAccess).includes(value)) throw TypeError("Invalid storage texture access");
    this.access=value;
    return this;
  }
  toReadOnly() { return this.setAccess(NodeAccess.READ_ONLY); }
  toWriteOnly() { return this.setAccess(NodeAccess.WRITE_ONLY); }
  toReadWrite() { return this.setAccess(NodeAccess.READ_WRITE); }
  setMipLevel(level) {
    if (!Number.isSafeInteger(level) || level<0) throw RangeError("Invalid storage mip level");
    this.mipLevel=level;
    return this;
  }
  clone() {
    const node=this._copyTo(new this.constructor(this.value,this.uvNode,this.storeNode));
    return node.setAccess(this.access).setMipLevel(this.mipLevel);
  }
  store(position,value) {
    const node=new this.constructor(this.value,position,value);
    node.referenceNode=this.getBase();
    node.depthNode=this.depthNode;
    return append(node.setAccess(this.access).setMipLevel(this.mipLevel));
  }
  _location(s) {
    const at=this.uvNode;
    if (this.value.isArrayTexture && this.depthNode)
      return "ivec3("+at.build(s,"ivec2")+","+this.depthNode.build(s,"int")+")";
    return at.build(s,this.value.isStorage3DTexture || this.value.isArrayTexture ? "ivec3" : "ivec2");
  }
  generateStore(s) {
    if (!s.compute) throw Error("textureStore needs a compute shader");
    if (!this.storeNode) throw TypeError("Missing storage texture value");
    const name=s.storageImage(this,true),at=this._location(s),value=this.storeNode.build(s,"vec4");
    s.lines.push("if(CPP3_ACTIVE) "+s.generateTextureStore(this.value,name,at,null,value)+";");
    return "";
  }
}
export class StorageTexture3DNode extends StorageTextureNode {
  isStorageTexture3DNode=true;
  getDefaultUV() { return vec3(uv(),0); }
}
export const storageTexture = (...args) => new StorageTextureNode(...args);
export const storageTexture3D = (...args) => new StorageTexture3DNode(...args);
export function textureStore(resource,coordinate,value) {
  if (resource.isStorageTextureNode) return resource.store(coordinate,value);
  const t=resource.isTextureNode ? resource.value : resource;
  const node=(t.isStorage3DTexture ? storageTexture3D : storageTexture)(t,coordinate,value);
  return value==null ? node : append(node);
}

const computeSymbols={
  globalId:"gl_GlobalInvocationID", localId:"gl_LocalInvocationID",
  workgroupId:"gl_WorkGroupID", numWorkgroups:"gl_NumWorkGroups",
};
export class ComputeBuiltinNode extends Node {
  constructor(name,type) {
    // Also accept the original 3cpp (type, GLSL symbol) spelling.
    if (SIZE[name] && !SIZE[type]) [name,type]=[type,name];
    super(type,[],s=>this.generate(s),true);
    this.isComputeBuiltinNode=true;
    this.setBuiltinName(name);
  }
  setBuiltinName(name) {
    if (typeof name!=="string" || !/^[a-zA-Z_]\w*$/.test(name)) throw TypeError("Invalid compute builtin");
    this.builtinName=name;
    return this;
  }
  getBuiltinName() { return this.builtinName; }
  hasBuiltin(builder) { return !!builder.hasBuiltin?.(this.builtinName); }
  getHash() { return this.builtinName; }
  generate(builder,output) {
    const name=this.getBuiltinName();
    if (name==="subgroupSize") return builder.getSubgroupSize();
    if (builder.shaderStage!=="compute") throw Error(name+" is only available in compute shaders");
    const expr=builder.webgpu && builder.getBuiltin ? name : computeSymbols[name] ?? name;
    return builder.format(expr,this.nodeType,output);
  }
}
export const globalId = new ComputeBuiltinNode("globalId","uvec3");
export const localId = new ComputeBuiltinNode("localId","uvec3");
export const workgroupId = new ComputeBuiltinNode("workgroupId","uvec3");
export const numWorkgroups = new ComputeBuiltinNode("numWorkgroups","uvec3");

function dimensions(size) {
  const a = typeof size === "number" ? [size] : Array.from(size);
  if (a.length < 1 || a.length > 3 || a.some(n => !Number.isSafeInteger(n) || n < 1))
    throw RangeError("Expected one to three positive integer dimensions");
  return [a[0], a[1] ?? 1, a[2] ?? 1];
}
export class ComputeNode extends Node {
  constructor(node, workgroupSize = [64]) {
    super("void", [node], s => s.build(node), true);
    this.computeNode = node;
    this.workgroupSize = dimensions(workgroupSize);
    this.isComputeNode = true;
    this.name = "";
    this.count = null;
    this.dispatchSize = null;
  }
  setName(name) { this.name = name; return this; }
  label(name) { return this.setName(name); }
  onInit(callback) { this.onInitFunction = callback; return this; }
}
export const computeKernel = (node, size) => new ComputeNode(node, size);
export function compute(node, count, size) {
  const kernel = computeKernel(node, size);
  if (typeof count === "number") kernel.count = count;
  else if (count != null) kernel.dispatchSize = count.isIndirectStorageBufferAttribute ? count : dimensions(count);
  return kernel;
}

// Render graph outputs and render-target nodes. Textures remain ordinary
// renderer resources, so a pass can also feed a non-node material.
export class OutputStructNode extends Node {
  constructor(...members) {
    super("struct");
    this.members = members.map(v => nodeObject(v));
    this.isOutputStructNode = true;
  }
}
export const outputStruct = (...members) => new OutputStructNode(...members);
const materialBlend = new BlendMode(MaterialBlending), noBlend = new BlendMode(NoBlending);
export class MRTNode extends OutputStructNode {
  constructor(outputs = {}) {
    super();
    this.outputs = Object.fromEntries(Object.entries(outputs).map(([k,v]) => [k,nodeObject(v)]));
    this.blendModes=Object.assign(Object.create(null),{output:materialBlend});
    this.clearColors=Object.create(null);
    this.isMRTNode = true;
  }
  has(name) { return Object.hasOwn(this.outputs,name); }
  get(name) { return this.outputs[name]; }
  get outputNodes() { return this.outputs; }
  setBlendMode(name,mode) { this.blendModes[name]=mode; return this; }
  getBlendMode(name) { return this.blendModes[name] ?? noBlend; }
  setClearColor(name,color,alpha=1) {
    const value=this.clearColors[name] ??= new Color4();
    value.set(color);
    value.a=alpha;
    return this;
  }
  getClearColor(name) { return this.clearColors[name] ?? null; }
  merge(other) {
    const result=new MRTNode({...this.outputs,...other.outputs});
    Object.assign(result.blendModes,this.blendModes,other.blendModes);
    Object.assign(result.clearColors,this.clearColors,other.clearColors);
    return result;
  }
}
export const mrt = outputs => new MRTNode(outputs);

export const perspectiveDepthToViewZ = (d,n,f) => div(mul(n,f),sub(mul(sub(f,n),d),f));
export const viewZToPerspectiveDepth = (z,n,f) => div(mul(add(n,z),f),mul(sub(f,n),z));
export const orthographicDepthToViewZ = (d,n,f) => sub(mul(d,sub(n,f)),n);
export const viewZToOrthographicDepth = (z,n,f) => div(add(z,n),sub(n,f));
export const viewZToReversedOrthographicDepth = (z,n,f) => sub(1,viewZToOrthographicDepth(z,n,f));
export const viewZToReversedPerspectiveDepth = (z,n,f) => sub(1,viewZToPerspectiveDepth(z,n,f));
export function viewZToLogarithmicDepth(z,n,f) {
  const near = max(n,1e-6);
  return div(log2(div(negate(z),near)),log2(div(f,near)));
}
export const logarithmicDepthToViewZ = (d,n,f) => negate(mul(n,pow(div(f,n),d)));

class PassTextureNode extends TextureNode {
  constructor(pass, texture) {
    super(texture);
    this.passNode = pass;
    this.isPassTextureNode = true;
  }
  clone() {
    return this._copyTo(new PassTextureNode(this.passNode,this.value));
  }
}
export const passTexture = (pass, texture) => new PassTextureNode(pass,texture);

function targetSize(pass, width, height) {
  const scale = pass.resolutionScale;
  return [Math.max(1,Math.round(width*scale)), Math.max(1,Math.round(height*scale))];
}
function passTarget(width, height, options) {
  return new WebGLRenderTarget(width, height, {type:HalfFloatType,...options});
}
export class RTTNode extends TextureNode {
  constructor(node, width = null, height = null, options = {}) {
    const target = passTarget(width ?? 1,height ?? 1,{depthBuffer:false,...options});
    super(target.texture);
    this.node = nodeObject(node);
    this.renderTarget = target;
    this.passNode = this;
    this.isRTTNode = true;
    this.width = width;
    this.height = height;
    this.resolutionScale = 1;
    this.autoUpdate = true;
    this.textureNeedsUpdate = true;
  }
  get autoResize() { return this.width == null; }
  setSize(width, height) {
    this.width = width;
    this.height = height;
    if (width != null && height != null)
      this.renderTarget.setSize(...targetSize(this,width,height));
    this.textureNeedsUpdate = true;
    return this;
  }
  setResolutionScale(scale) { this.resolutionScale = scale; return this.setSize(this.width,this.height); }
  getResolutionScale() { return this.resolutionScale; }
  clone() { return this._copyTo(passTexture(this,this.value)); }
  updateBefore({renderer}) {
    const {x,y} = renderer.getDrawingBufferSize();
    const [w,h] = targetSize(this,this.width ?? x,this.height ?? y);
    if (w !== this.renderTarget.width || h !== this.renderTarget.height) {
      this.renderTarget.setSize(w,h);
      this.textureNeedsUpdate = true;
    }
    if (!this.autoUpdate && !this.textureNeedsUpdate) return;
    renderer._renderNodePass(this);
    this.textureNeedsUpdate = false;
  }
  dispose() {
    this.renderTarget.dispose();
    this.quadMesh?.dispose();
    super.dispose();
  }
}
export const rtt = (...args) => new RTTNode(...args);

export class PassNode extends Node {
  static COLOR = "color";
  static DEPTH = "depth";
  constructor(scope, scene, camera, options = {}) {
    super("vec4",[],s => s.build(scope === PassNode.DEPTH ?
      this.getLinearDepthNode() : this.getTextureNode()),true);
    this.isPassNode = true;
    this.scope = scope;
    this.scene = scene;
    this.camera = camera;
    this.options = options;
    this.resolutionScale = 1;
    this.layers = null;
    this.mrt = null;
    this.nodes = new Map();
    this.previousNodes = new Map();
    this.history = new Set();
    const depth = options.depthBuffer === false ? null : new DepthTexture(1,1);
    this.renderTarget = passTarget(1,1,{depthTexture:depth,...options});
    this.renderTarget.texture.name = "output";
    if (this.renderTarget.depthTexture) this.renderTarget.depthTexture.name = "depth";
    this.nearNode = reference("near","float",camera);
    this.farNode = reference("far","float",camera);
  }
  setMRT(node) {
    this.mrt = node;
    for (const key of Object.keys(node?.outputs ?? {})) this.getTexture(key);
    return this;
  }
  getMRT() { return this.mrt; }
  setLayers(layers) { this.layers = layers; return this; }
  getLayers() { return this.layers; }
  setResolutionScale(scale) { this.resolutionScale = scale; return this; }
  getResolutionScale() { return this.resolutionScale; }
  setResolution(scale) { return this.setResolutionScale(scale); }
  getResolution() { return this.getResolutionScale(); }
  setSize(width,height) {
    const size = targetSize(this,width,height);
    this.renderTarget.setSize(...size);
    this.previousTarget?.setSize(...size);
    return this;
  }
  setScissor(...args) {
    for (const t of [this.renderTarget,this.previousTarget]) if (t) {
      t.scissorTest = args[0] != null;
      if (t.scissorTest) args[0].isVector4 ? t.scissor.copy(args[0]) : t.scissor.set(...args);
    }
    return this;
  }
  setViewport(...args) {
    for (const t of [this.renderTarget,this.previousTarget]) if (t)
      args[0]?.isVector4 ? t.viewport.copy(args[0]) : t.viewport.set(...args);
    return this;
  }
  getTexture(name = "output") {
    const t = this.renderTarget;
    if (name === "depth") {
      if (!t.depthTexture) throw Error("This pass has no depth attachment");
      return t.depthTexture;
    }
    const found = t.textures.find(texture => texture.name === name);
    if (found) return found;
    if (t.textures.length >= 8) throw RangeError("Too many pass attachments");
    for (const target of [t,this.previousTarget]) if (target) {
      target.dispose();
      const texture = target.texture.clone();
      texture.source = new Source({width:target.width,height:target.height});
      texture.name = name;
      texture.renderTarget = target;
      target.textures.push(texture);
    }
    return t.textures.at(-1);
  }
  getTextureNode(name = "output") {
    if (!this.nodes.has(name)) this.nodes.set(name,passTexture(this,this.getTexture(name)));
    return this.nodes.get(name);
  }
  getPreviousTexture(name = "output") {
    this.getTexture(name);
    this.previousTarget ??= this.renderTarget.clone();
    this.history.add(name);
    return name === "depth" ? this.previousTarget.depthTexture :
      this.previousTarget.textures.find(t => t.name === name);
  }
  getPreviousTextureNode(name = "output") {
    if (!this.previousNodes.has(name))
      this.previousNodes.set(name,passTexture(this,this.getPreviousTexture(name)));
    return this.previousNodes.get(name);
  }
  toggleTexture(name="output") {
    if (!this.history.has(name)) return;
    const target=this.renderTarget,previous=this.previousTarget;
    const current=this.getTexture(name),old=this.getPreviousTexture(name);
    const index=name==="depth" ? 8 : target.textures.indexOf(current);
    if (index===8) {
      target.depthTexture=old;
      previous.depthTexture=current;
    } else {
      target.textures[index]=old;
      previous.textures[index]=current;
      if (index===0) {
        target.texture=old;
        previous.texture=current;
      }
    }
    old.renderTarget=target;
    current.renderTarget=previous;
    // Framebuffers are cached by their attachment combination. Unrelated
    // outputs and the public render target keep their identity across frames.
    target._historyMask=(target._historyMask ?? 0) ^ (1<<index);
    previous._historyMask=target._historyMask;
    const node=this.nodes.get(name),last=this.previousNodes.get(name);
    if (node) node.value=old;
    if (last) last.value=current;
  }
  getViewZNode(name = "depth") {
    const fn = this.camera.isOrthographicCamera ? orthographicDepthToViewZ : perspectiveDepthToViewZ;
    return fn(this.getTextureNode(name).x,this.nearNode,this.farNode);
  }
  getLinearDepthNode(name = "depth") {
    return viewZToOrthographicDepth(this.getViewZNode(name),this.nearNode,this.farNode);
  }
  async compileAsync(renderer) { return renderer.compileAsync(this.scene,this.camera); }
  updateBefore({renderer}) {
    const {x,y} = renderer.getDrawingBufferSize();
    this.setSize(x,y);
    for (const name of this.history) this.toggleTexture(name);
    renderer._renderNodePass(this);
  }
  dispose() {
    this.renderTarget.dispose();
    this.previousTarget?.dispose();
    super.dispose();
  }
}
export const pass = (scene, camera, options) => new PassNode(PassNode.COLOR,scene,camera,options);
export const depthPass = (scene, camera, options) => new PassNode(PassNode.DEPTH,scene,camera,options);

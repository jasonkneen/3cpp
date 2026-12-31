import * as C from "./constants.js";
import { Color, Vector2, Vector3, Matrix3, Matrix4 } from "./math.js";
import { Vector4 } from "./spatial.js";
import { Matrix2 } from "./matrix2.js";

export const NodeAccess = {READ_ONLY:"readOnly", WRITE_ONLY:"writeOnly", READ_WRITE:"readWrite"};
export const NodeType = {BOOLEAN:"bool",INTEGER:"int",FLOAT:"float",VECTOR2:"vec2",
  VECTOR3:"vec3",VECTOR4:"vec4",MATRIX2:"mat2",MATRIX3:"mat3",MATRIX4:"mat4"};
export const NodeShaderStage = {VERTEX:"vertex",FRAGMENT:"fragment"};
export const NodeUpdateType = {NONE:"none",FRAME:"frame",RENDER:"render",OBJECT:"object"};
export const defaultBuildStages = ["setup","analyze","generate"];
export const defaultShaderStages = ["fragment","vertex"];
export const shaderStages = [...defaultShaderStages,"compute"];
export const vectorComponents = [..."xyzw"];
export const getTypeFromLength = n => ({1:"float",2:"vec2",3:"vec3",4:"vec4",9:"mat3",16:"mat4"})[n];
export const isArrayAsParameter = v => v[0] != null && (!!v[0].isNode || Object.getPrototypeOf(v[0]) !== Object.prototype);
export function getTextureType(texture) {
  if (texture.isDepthTexture) return "float";
  const format = texture.format;
  const n = [C.RedFormat,C.RedIntegerFormat,C.DepthFormat,C.DepthStencilFormat,C.AlphaFormat].includes(format) ? 1 :
    [C.RGFormat,C.RGIntegerFormat].includes(format) ? 2 : format === C.RGBFormat ? 3 : 4;
  const base = texture.type === C.IntType ? "int" : texture.type === C.UnsignedIntType ? "uint" : "float";
  return n === 1 ? base : (base === "float" ? "" : base[0]) + "vec" + n;
}
function getValueType(value) {
  if (value == null) return null;
  if (value.isNode) return "node";
  if (value.isColor) return "color";
  for (const size of [2,3,4]) {
    if (value["isVector"+size]) return "vec"+size;
    if (value["isMatrix"+size]) return "mat"+size;
  }
  if (value instanceof ArrayBuffer) return "ArrayBuffer";
  return {number:"float",boolean:"bool",string:"string",function:"shader"}[typeof value] ?? null;
}
export const getConstNodeType = v=>v?.nodeType ?? v?.convertTo ?? (typeof v === "string" ? v : null);
export function defined(value) {
  if (value?.isNode) value.traverse?.(n=>{ if (n.isConstNode) value = n.value; });
  return Boolean(value);
}
function getValueFromType(type,...values) {
  if (type === "color") return new Color(...values);
  if (type === "bool") return !!values[0];
  if (type === "string") return String(values[0] ?? "");
  if (type === "ArrayBuffer") return base64ToArrayBuffer(values[0]);
  const m = /^(?:[iub]?vec|mat)([234])$/.exec(type);
  if (!m) return values[0] ?? 0;
  const n = +m[1];
  if (type.startsWith("mat")) {
    const out = new ({2:Matrix2,3:Matrix3,4:Matrix4})[n]();
    return values.length === n*n ? out.fromArray(values) : out;
  }
  if (values.length === 1) values = new Array(n).fill(values[0]);
  return new ({2:Vector2,3:Vector3,4:Vector4})[n](...values);
}
function getLengthFromType(t) {
  if (t === "color") return 3;
  if (/^mat[234]$/.test(t)) return Number(t[3])**2;
  if (/^[ibu]?vec[234]$/.test(t)) return Number(t.at(-1));
  return ["bool","float","uint","int"].includes(t) ? 1 : 0;
}
const getAlignmentFromType = type => {
  const length = getLengthFromType(type);
  return length === 1 ? 1 : length === 2 || type === "mat2" ? 2 : 4;
};
const getMemoryLengthFromType = t => t === "mat3" ? 12 : getLengthFromType(t);
const getTypedArrayFromType = t => t.startsWith("u") ? Uint32Array : t.startsWith("i") ? Int32Array : Float32Array;
const objectData = new WeakMap();
function getDataFromObject(obj) {
  if (!objectData.has(obj)) objectData.set(obj,{});
  return objectData.get(obj);
}
function arrayBufferToBase64(buffer) {
  const data = new Uint8Array(buffer);
  let value = "";
  for (let i=0; i<data.length; i+=8192) value += String.fromCharCode(...data.subarray(i,i+8192));
  return btoa(value);
}
function base64ToArrayBuffer(s) {
  return Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer;
}
// cyrb53 cache identifiers. Strings use UTF-16 code units and numeric
// arrays use each element directly, as in the upstream node cache.
function identifier(items) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i=0; i<items.length; ++i) {
    const item = typeof items === "string" ? items.charCodeAt(i) : items[i];
    a = Math.imul(a^item,2654435761);
    b = Math.imul(b^item,1597334677);
  }
  const finish = (x,y)=>Math.imul(x^(x>>>16),2246822507)^Math.imul(y^(y>>>13),3266489909);
  a = finish(a,b);
  b = finish(b,a);
  return (b&0x1fffff)*4294967296+(a>>>0);
}
export const hashString = identifier, hashArray = identifier;
export const NodeUtils = Object.freeze({getTypeFromLength,getLengthFromType,getValueType,getValueFromType,
  getMemoryLengthFromType,getTypedArrayFromType,getAlignmentFromType,getDataFromObject,getTextureType,
  hashString,hashArray,hash:(...items)=>identifier(items),isArrayAsParameter,mergeContext,
  arrayBufferToBase64,base64ToArrayBuffer});

export class Color4 extends Color {
  constructor(r,g,b,a=1) { super(r,g,b); this.a = a; }
  set(r,g,b,a=1) { super.set(r,g,b); this.a = a; return this; }
  copy(c) { super.copy(c); this.a = c.a ?? 1; return this; }
  clone() { return new Color4(this.r,this.g,this.b,this.a); }
}
export class BlendMode {
  constructor(blending = 1) {
    this.blending = blending;
    this.blendSrc = 204;
    this.blendDst = 205;
    this.blendEquation = 100;
    this.blendSrcAlpha = this.blendDstAlpha = this.blendEquationAlpha = null;
    this.premultiplyAlpha = false;
  }
  copy(other) { return Object.assign(this,other); }
  clone() { return new BlendMode().copy(this); }
}
export class ChainMap {
  #root = new WeakMap();
  #parent(keys,create = false) {
    let m = this.#root;
    for (let i=0; i<keys.length-1; ++i) {
      if (!m.has(keys[i])) {
        if (!create) return;
        m.set(keys[i],new WeakMap());
      }
      m = m.get(keys[i]);
    }
    return m;
  }
  get(keys) { return this.#parent(keys)?.get(keys.at(-1)); }
  set(keys,value) { this.#parent(keys,true).set(keys.at(-1),value); return this; }
  delete(keys) { return this.#parent(keys)?.delete(keys.at(-1)) ?? false; }
}
export class NodeError extends Error {
  constructor(message,trace = null) { super(message); this.name = "NodeError"; this.stackTrace = trace; }
}
export class StackTrace {
  constructor(source=null) {
    this.isStackTrace=true;
    const trace=source?.stack ?? source ?? new Error().stack ?? "";
    this.stack=[];
    // V8 supplies "at fn (url:line:column)", WebKit and Firefox use
    // "fn@url:line:column". Keep line offsets but strip URL query strings.
    for (const line of trace.split("\n")) {
      const frame=line.trim().replace(/^at\s+/,"");
      const match=/^(?:(.*?)\s+\(|(.*?)@)?([^()\s]+):(\d+):(\d+)\)?$/.exec(frame);
      if (!match) continue;
      const file=match[3].split("?")[0].split(/[/\\]/).at(-1);
      if (/^(?:StackTrace|TSLCore|.*Node|three\.webgpu.*|3cpp(?:-tsl(?:-graph)?)?|tsl-(?:core|utils))\.js$/.test(file)) continue;
      this.stack.push({fn:match[1] || match[2] || "",file,line:+match[4],column:+match[5]});
    }
  }
  getLocation() {
    const frame=this.stack[0];
    if (!frame) return "[Unknown location]";
    const name=frame.fn ? '"'+frame.fn+'()" at ' : "";
    return name+'"'+frame.file+":"+frame.line+'"';
  }
  getError(message) {
    return [message,...this.stack.map(({fn,file,line,column})=>{
      const at=file+":"+line+":"+column;
      return "    at "+(fn ? fn+" ("+at+")" : at);
    })].join("\n");
  }
  toString() { return this.getError("").trimStart(); }
}

export function mergeContext(base,value) {
  const merged = {...base,...value};
  if (base?.overrideNodes && value?.overrideNodes)
    merged.overrideNodes = new Map([...base.overrideNodes,...value.overrideNodes]);
  return merged;
}

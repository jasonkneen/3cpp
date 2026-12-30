// Signatures are independent of a renderer. Keep GLSL function bodies intact,
// including preprocessor directives, so the driver sees the authored code.
export class NodeFunctionInput {
  constructor(type,name,count = null,qualifier = "",isConst = false) {
    Object.assign(this,{type,name,count,qualifier,isConst});
  }
}
function withoutComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,comment=>comment.replace(/[^\n]/g," "));
}
class ShaderFunction {
  constructor(type,name,precision,inputs,inputsCode,blockCode,headerCode) {
    Object.assign(this,{type,name,precision,inputs,inputsCode,blockCode,headerCode});
  }
  getCode(name = this.name) {
    const prefix = this.precision ? this.precision + " " : "";
    return this.headerCode + prefix + this.type + " " + name + " ( " + this.inputsCode.trim() + " )" +
      (this.blockCode || ";");
  }
}
function argument(text) {
  const arg = text.trim();
  const match = arg.match(/^((?:(?:const|in|out|inout|highp|mediump|lowp)\s+)*)(\w+)\s*(?:\[\s*(\d+)\s*\])?\s+(\w+)\s*(?:\[\s*(\d+)\s*\])?$/);
  if (!match) throw SyntaxError("Invalid shader parameter " + arg);
  const [,flags,type,before,name,after] = match;
  const spec = flags.trim().split(/\s+/);
  return new NodeFunctionInput(type,name,+(before ?? after) || null,
    spec.find(v=>["in","out","inout"].includes(v)) ?? "",spec.includes("const"));
}
export class GLSLNodeParser {
  parseFunction(code) {
    const src = code.trim(), clean = withoutComments(src);
    const marker = /^\s*#pragma\s+main\b[^\n]*\n/m.exec(clean);
    const base = marker ? marker.index + marker[0].length : 0;
    const fn = /(?:(highp|mediump|lowp)\s+)?(\w+)\s*(\w+)?\s*\(([^()]*)\)\s*(?=[{;])/.exec(clean.slice(base));
    if (!fn) throw SyntaxError("Expected a GLSL function declaration");
    const [,precision = "",type,name = "",parameters] = fn;
    const start = base + fn.index;
    const end = start + fn[0].lastIndexOf(")") + 1;
    const args = parameters.trim();
    const inputs = args && args !== "void" ? args.split(",").map(argument) : [];
    const header = marker ? src.slice(0,marker.index) + src.slice(base,start) : src.slice(0,start);
    const block = src.slice(end);
    return new ShaderFunction(type,name,precision,inputs,parameters,block.trim() === ";" ? "" : block,header);
  }
}

// WGSL and GLSL share the expression grammar for ordinary scalar/vector
// arithmetic. Convert type spellings and lower the language-specific calls
// before inserting a helper into the common GPU shader.
const scalar = {f32:"float", i32:"int", u32:"uint", bool:"bool"};
const vecPrefix = {f32:"",i32:"i",u32:"u",bool:"b"};
const wgslTypes = {
  ...scalar, texture_2d:"sampler2D", texture_3d:"sampler3D",
  texture_cube:"samplerCube", texture_2d_array:"sampler2DArray",
  texture_depth_2d:"sampler2D",
};
for (const n of [2,3,4]) {
  for (const [type,prefix] of Object.entries(vecPrefix)) {
    wgslTypes["vec"+n+"<"+type+">"] = wgslTypes["vec"+n+type[0]] = prefix+"vec"+n;
  }
  wgslTypes["mat"+n+"x"+n+"<f32>"] = wgslTypes["mat"+n+"x"+n+"f"] = "mat"+n;
}
const names = {
  dpdx:"dFdx", dpdy:"dFdy", inverseSqrt:"inversesqrt", faceForward:"faceforward", atan2:"atan",
  textureDimensions:"textureSize", textureLoad:"texelFetch", fract:"fract",
  pack2x16float:"packHalf2x16", unpack2x16float:"unpackHalf2x16",
  pack2x16unorm:"packUnorm2x16", unpack2x16unorm:"unpackUnorm2x16",
  pack2x16snorm:"packSnorm2x16", unpack2x16snorm:"unpackSnorm2x16",
};
const typePattern = /\b(?:[iub]?vec[234]|mat[234]|float|uint|int|bool)\b/;
const signedVector = (t,n) => n === 1 ? t : ({int:"i",uint:"u",bool:"b"}[t] ?? "")+"vec"+n;
const component = type => ({ivec:"int",uvec:"uint",bvec:"bool"}[type.slice(0,4)] ?? "float");

// Infer the common WGSL 'let v = expression' declarations. Function calls
// are scanned as units so a nested vec3 argument cannot widen a dot result.
function infer(expr,types) {
  const tokens = expr.match(/\d+(?:\.\d*)?(?:[eE][+-]?\d+)?u?|[a-zA-Z_]\w*|==|!=|&&|\|\||\S/g) ?? [];
  let best = "", depth = 0;
  for (let i=0;i<tokens.length;i++) {
    let t = tokens[i];
    if (t === ")") { --depth; continue; }
    if (t === "(") { ++depth; continue; }
    if (depth) continue;
    if (["==","!=","<",">","&&","||"].includes(t)) return "bool";
    if (t === "." && /^[xyzwrgbastpq]+$/.test(tokens[i+1])) {
      best = signedVector(component(best),tokens[++i].length);
      continue;
    }
    if (tokens[i+1] === "(") {
      let nesting=1, j=i+2;
      for (; j<tokens.length && nesting>0; ++j) nesting += (tokens[j]==="(") - (tokens[j]===")");
      if (/^(dot|distance|length|determinant)$/.test(t)) t = "float";
      else if (/^(all|any)$/.test(t)) t = "bool";
      else if (/^(texture|textureLod|textureGrad|texelFetch)$/.test(t)) t = "vec4";
      else if (!typePattern.test(t)) t = types.get(t) ?? infer(tokens.slice(i+2,j-1).join(" "),types);
      i = j-1;
    } else if (types.has(t)) t = types.get(t);
    else if (/^\d/.test(t)) t = /u$/.test(t) ? "uint" : /[.eE]/.test(t) ? "float" : "int";
    else if (/^(true|false)$/.test(t)) t = "bool";
    if (typePattern.test(t) && (!best || t.includes("vec") || t.startsWith("mat") || best === "int")) best = t;
  }
  return best || "float";
}
function translateCalls(source) {
  const calls = /\b(select|saturate|textureSample|textureSampleLevel|textureSampleGrad|textureSampleBias|textureDimensions)\s*\(/g;
  let m, start = 0, output = "";
  while ((m = calls.exec(source))) {
    output += source.slice(start,m.index);
    const args = [];
    let arg = calls.lastIndex, nested = 1, i = arg;
    for (; i < source.length && nested; i++) {
      if (source[i] === "(") ++nested;
      if (source[i] === ")") --nested;
      if (!nested || (nested === 1 && source[i] === ",")) {
        args.push(translateCalls(source.slice(arg,i).trim()));
        arg = i+1;
      }
    }
    if (nested) throw SyntaxError("Unterminated WGSL call " + m[1]);
    if (m[1] === "select") output += "(("+args[2]+")?("+args[1]+"):("+args[0]+"))";
    else if (m[1] === "saturate") output += "clamp("+args[0]+",0.0,1.0)";
    else if (m[1] === "textureDimensions") output += "textureSize("+args[0]+","+(args[1] ?? "0")+")";
    else {
      const fn = {textureSampleLevel:"textureLod",textureSampleGrad:"textureGrad"}[m[1]] ?? "texture";
      output += fn+"("+[args[0],...args.slice(2)].join(",")+")";
    }
    start = calls.lastIndex = i;
  }
  return output+source.slice(start);
}
function wgslBody(source,types) {
  let code = translateCalls(source).replace(/\b[a-zA-Z_]\w*\b/g,id=>names[id] ?? id)
    .replace(/\b(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)f\b/g,(_,v)=>/[.eE]/.test(v) ? v : v+".0")
    .replace(/\b(\d+)i\b/g,"$1")
    .replace(/\b(if|while)\s+([^{};]+?)\s*\{/g,"$1 ($2) {")
    .replace(/\bloop\s*\{/g,"while (true) {");
  code = code.replace(/\b(?:var|let|const)\s+(\w+)\s*(?::\s*(\w+)\s*)?(?:=\s*([^;]+))?;/g,
    (_,name,specified,expr)=>{
      if (!specified && !expr) throw SyntaxError("Missing WGSL type for " + name);
      const type = specified ?? infer(expr,types);
      types.set(name,type);
      let init = expr ?? type+"(0)";
      if (type === "float" && /^[-+]?\d+$/.test(init)) init += ".0";
      return type+" "+name+"="+init+";";
    });
  if (/\b(?:var|let|continuing|ptr|bitcast|override)\b/.test(code))
    throw SyntaxError("Unsupported WGSL storage, pointer or control flow in function");
  return code;
}
export function lowerWGSL(code) {
  const text = withoutComments(code)
    .replace(/\s*@must_use\b/g," ")
    .replace(/\b((?:vec[234]|mat[234]x[234]|texture_\w+)\s*<\s*\w+\s*>|[a-zA-Z_]\w*)/g,(match)=>{
      const k = match.replace(/\s/g,"");
      return wgslTypes[k] ?? wgslTypes[k.replace(/<f32>$/,"")] ?? match;
    });
  const signatures = /\bfn\s+(\w+)\s*\(([^()]*)\)\s*(?:->\s*(\w+))?\s*\{/g;
  const functions = new Map();
  for (const [,name,,type] of text.matchAll(signatures)) functions.set(name,type ?? "void");
  let result = "", end = 0, m;
  const samplers = [];
  while ((m=signatures.exec(text))) {
    const [,name,args,type = "void"] = m;
    const types = new Map(functions), inputs = [];
    const parameters = args.split(",").filter(a=>a.trim());
    parameters.forEach((a,i)=>{
      const p = /^\s*(\w+)\s*:\s*(\w+)\s*$/.exec(a);
      if (!p) throw SyntaxError("Invalid WGSL parameter " + a);
      types.set(p[1],p[2]);
      if (p[2] === "sampler" || p[2] === "sampler_comparison") {
        if (!end) samplers.push({index:i,name:p[1]});
      } else inputs.push(p[2]+" "+p[1]);
    });
    const start = signatures.lastIndex;
    let depth = 1, i = start;
    for (;i<text.length && depth;i++) depth += (text[i]==="{") - (text[i]==="}");
    if (depth) throw SyntaxError("Unterminated WGSL function " + name);
    result += wgslBody(text.slice(end,m.index),types) + type+" "+name+"("+inputs.join(",")+"){"+
      wgslBody(text.slice(start,i-1),types)+"}";
    end = signatures.lastIndex = i;
  }
  result += wgslBody(text.slice(end),functions);
  return {code:result,samplers};
}

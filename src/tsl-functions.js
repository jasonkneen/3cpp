import {
  Node, NodeBuilder, TempNode, nodeObject, nodeProxyConstructor, append, texture, addMethodChaining,
} from "./tsl-core.js";
import { registerFunctionNodes } from "./builder-functions.js";
import { GLSLNodeParser, lowerWGSL } from "./shader-function.js";
import { SIZE, scalarType } from "./tsl-types.js";

const parser = new GLSLNodeParser();
const identifier = /^[a-zA-Z_]\w*$/;
export class CodeNode extends Node {
  constructor(code = "",includes = [],language = "") {
    super("code",[],s => this.generate(s),true);
    this.isCodeNode = true;
    this.code = code;
    this.includes = includes ?? [];
    this.language = language;
  }
  setIncludes(includes) { this.includes = includes; this.needsUpdate = true; return this; }
  getIncludes() { return this.includes; }
  _include(s) {
    const active = s.resolvingCode ??= new Set();
    if (active.has(this)) throw Error("Cyclic shader code include");
    active.add(this);
    try {
      for (const part of this.includes) {
        if (!part?.isCodeNode) throw TypeError("Shader includes must be code or function nodes");
        s.build(part);
      }
    } finally { active.delete(this); }
  }
  _source() {
    if (this._portable?.original===this.code) return {code:this._portable.code,samplers:[]};
    if (this.language === "js") throw TypeError("JavaScript code cannot be linked into a GPU shader");
    return this.language === "wgsl" ? lowerWGSL(this.code) : {code:this.code,samplers:[]};
  }
  generate(s) {
    this._include(s);
    const {code} = this._source();
    s.functions.add({code});
    return code;
  }
  serialize(data) { data.code = this.code; data.language = this.language; }
  deserialize(data) { this.code = data.code; this.language = data.language; }
}
export const code = (...args) => new CodeNode(...args);
export const glsl = (source,includes) => code(source,includes,"glsl");
export const wgsl = (source,includes) => code(source,includes,"wgsl");
export const js = (source,includes) => code(source,includes,"js");

export class FunctionNode extends CodeNode {
  constructor(code,includes,language) {
    super(code,includes,language);
    this.isFunctionNode = true;
    this.name = "";
  }
  getNodeFunction() {
    if (this._text !== this.code || !this._fn) {
      const {code,samplers} = this._source();
      this._fn = parser.parseFunction(code);
      this._fn.samplers = samplers;
      this._text = this.code;
    }
    return this._fn;
  }
  getInputs() { return this.getNodeFunction().inputs; }
  getNodeType() { return this.getNodeFunction().type; }
  generateNodeType() { return this.getNodeType(); }
  generate(s) {
    this._include(s);
    const fn = this.getNodeFunction();
    const name = this.name || fn.name || "nodeHelper"+this.id;
    if (!identifier.test(name)) throw SyntaxError("Invalid shader function name "+name);
    s.functions.add({code:fn.getCode(name)});
    return name;
  }
  call(...args) { return call(this,...args); }
}
const isRecord = x => x != null && x.constructor === Object && !x.isNode && !x.isTexture;
function arrange(fn,params) {
  const inputs = fn.inputs;
  if (Array.isArray(params)) {
    const values = params.slice();
    // A WGSL texture and its sampler travel as one resource in the shared
    // shader interface. Keep the sampler argument optional for GLSL parity.
    if (values.length === inputs.length+fn.samplers.length)
      for (const {index} of [...fn.samplers].reverse()) values.splice(index,1);
    if (values.length !== inputs.length)
      throw TypeError(fn.name+" expects "+inputs.length+" arguments, got "+values.length);
    return values;
  }
  return inputs.map(({name}) => {
    if (!(name in params)) throw TypeError("Missing argument "+name+" to "+fn.name);
    return params[name];
  });
}
export class FunctionCallNode extends TempNode {
  constructor(fn = null,parameters = []) {
    const type = fn?.getNodeType() ?? "void";
    super(type,[],s=>this.generate(s),type==="void");
    this.functionNode = fn;
    this.isFunctionCallNode = true;
    this.setParameters(parameters);
  }
  setParameters(args) {
    this.parameters = args;
    if (!this.functionNode) return this;
    const fn = this.functionNode.getNodeFunction();
    this.values = arrange(fn,args).map((v,i)=>{
      const {type,qualifier} = fn.inputs[i];
      if (type.startsWith("sampler")) return texture(v);
      const n = nodeObject(v,scalarType(type));
      if (qualifier==="out" || qualifier==="inout") {
        if (n.readOnly || n.nodeType !== type)
          throw TypeError(qualifier+" shader arguments require a writable "+type);
      }
      return n;
    });
    this.deps = [this.functionNode,...this.values.filter((_,i)=>!fn.inputs[i].type.startsWith("sampler"))];
    return this;
  }
  getParameters() { return this.parameters; }
  generate(s) {
    const name = s.build(this.functionNode);
    const inputs = this.functionNode.getInputs();
    const args = this.values.map((n,i)=>{
      const {type,count} = inputs[i];
      if (type.startsWith("sampler")) {
        const source = n.referenceNode ?? n;
        if (source.samplerType !== type) throw TypeError("Expected "+type+" in "+name);
        if (s.compute) s.sampled.add(source);
        return s.sampler(source);
      }
      return count ? s.build(n) : n.build(s,type);
    });
    const src = name+"("+args.join(",")+")";
    if (this.nodeType !== "void") return src;
    s.lines.push(src+";");
    return "";
  }
}
export function call(fn,...args) {
  const parameters = args.length === 1 && (isRecord(args[0]) || Array.isArray(args[0])) ? args[0] : args;
  const n = new FunctionCallNode(fn,parameters);
  if (n.nodeType === "void") append(n);
  return n;
}
function nativeFn(source,includes,language) {
  const fn = new FunctionNode(source,includes,language);
  return nodeProxyConstructor((...args)=>call(fn,...args),fn);
}
export const glslFn = (source,includes) => nativeFn(source,includes,"glsl");
export const wgslFn = (source,includes) => nativeFn(source,includes,"wgsl");

export class ExpressionNode extends Node {
  constructor(snippet = "",nodeType = "void") {
    super(nodeType,[],s => {
      const code = this.snippet.trim().replace(/;$/,"");
      if (this.nodeType !== "void") return "("+code+")";
      s.lines.push(code+";");
      return "";
    },nodeType === "void");
    this.snippet = snippet;
    this.isExpressionNode = true;
  }
}
export const expression = (...args) => new ExpressionNode(...args);
export class ParameterNode extends Node {
  constructor(type,name = null) {
    super(type,[],s => {
      const name = this.name ?? s.unique("param");
      if (!identifier.test(name)) throw SyntaxError("Invalid shader parameter "+name);
      return name;
    },true);
    this.name = name;
    this.isParameterNode = this.isPropertyNode = true;
    this.varying = false;
  }
}
export const parameter = (type,name) => new ParameterNode(type,name);

function layoutOf(fn) {
  if (fn.isFunctionNode) return fn.getNodeFunction();
  return fn.layout ?? fn.shaderNode?.layout;
}
function bestOverload(candidates,args) {
  let selected, score = -1;
  for (const fn of candidates) {
    const layout = layoutOf(fn);
    if (!layout?.inputs) throw TypeError("Overloaded functions need typed layouts");
    if (args.length !== layout.inputs.length) continue;
    let rank = 0;
    for (let i=0;i<args.length;i++) {
      const a = args[i].nodeType, b = layout.inputs[i].type;
      if (a === b) rank+=4;
      else if (SIZE[a] && SIZE[a] === SIZE[b]) rank+=2;
      else if (SIZE[a] !== 1) { rank=-1; break; }
    }
    if (rank>score) { selected=fn; score=rank; }
  }
  if (!selected) throw TypeError("No matching overload for "+args.map(n=>n.nodeType).join(", "));
  return selected;
}
export class FunctionOverloadingNode extends TempNode {
  constructor(functionNodes = [],...params) {
    const nodes = params.map(v=>nodeObject(v));
    const fn = bestOverload(functionNodes,nodes);
    const result = fn.isFunctionNode ? call(fn,...nodes) : fn(...nodes);
    super(result.nodeType,[result],s=>s.build(result),true);
    this.functionNodes = functionNodes;
    this.parametersNodes = nodes;
    this.candidateFn = fn;
    this.isFunctionOverloadingNode = true;
  }
  getCandidateFn() { return this.candidateFn; }
}
export const overloadingFn = candidates => (...args) => new FunctionOverloadingNode(candidates,...args);
// Install after Node is initialized. The graph-only bundle also uses this path.
registerFunctionNodes({NodeBuilder,ParameterNode,FunctionNode,CodeNode});
addMethodChaining("call",call);

// A layout function is independent of material uniforms. Build its body in a
// separate compiler so local names, declarations and branches never leak out.
import { BuilderFlow } from "./builder-flow.js";

let classes;
export function registerFunctionNodes(types) { classes=types; }
const cached=new WeakMap();
const compiling=new Set();
const identifier=/^[a-zA-Z_]\w*$/;
let nextName=0;

export function functionLayout(spec,type) {
  if (typeof spec!=="object" || spec===null) return null;
  const inputs=spec.inputs ?? Object.entries(spec).filter(([key])=>key!=="return")
    .map(([name,type])=>({name,type}));
  const name=spec.name ?? "fn"+nextName++;
  const output=spec.type ?? spec.return ?? type;
  if (!identifier.test(name) || !output || !identifier.test(output) || !Array.isArray(inputs))
    throw TypeError("Invalid shader function layout");
  const used=new Set();
  for (const param of inputs) {
    if (!param.name || !param.type || !identifier.test(param.name) ||
      !identifier.test(param.type) || used.has(param.name)) throw TypeError("Invalid parameter of "+name);
    used.add(param.name);
  }
  return {name,type:output,inputs};
}

export function functionArgs(layout,values) {
  const args=Object.create(null);
  layout.inputs.forEach(({name},i)=>{args[name]=values[i];});
  Object.defineProperty(args,Symbol.iterator,{value(){return values[Symbol.iterator]();}});
  return args;
}

function signature(layout,builder) {
  const {name,type,inputs}=layout;
  const params=inputs.map(p=>builder.wgslFunctions ?
    p.name+" : "+builder.getType(p.type) : builder.getType(p.type)+" "+p.name);
  const prefix=builder.wgslFunctions ? "fn" : builder.getType(type);
  return prefix+" "+name+"( "+params.join(", ")+" )"+
    (builder.wgslFunctions && type!=="void" ? " -> "+builder.getType(type) : "");
}
function definition(header,flow) {
  return header+" {\n"+flow.vars+flow.code+(flow.result ? "\treturn "+flow.result+";\n" : "")+"}\n";
}

// Before init() simple, device-independent expressions are still available
// to graph editors. On a device Naga handles the full control-flow grammar.
function typedExpressions(builder,flow) {
  const type=String.raw`(?:float|int|uint|bool|[biu]?vec[234]|mat[234])`;
  const typed=source=>source
    .replace(new RegExp("\\b("+type+")\\s+(\\w+)\\s*=","g"),(_,t,id)=>"var "+id+" : "+builder.getType(t)+" = ")
    .replace(new RegExp("\\b("+type+")\\(","g"),(_,t)=>builder.getType(t)+"(")
    .replace(/\b(inversesqrt|faceforward|dFdx|dFdy)\(/g,(_,method)=>builder.getMethod(method)+"(");
  return {vars:typed(flow.vars),code:typed(flow.code),result:typed(flow.result)};
}

function wgslFlow(builder,layout,glsl,helpers,flow) {
  const backend=builder.renderer?.backend;
  if (!backend?.computeWGSL) return typedExpressions(builder,flow);
  const text=backend.computeWGSL("#version 450\nlayout(local_size_x=1) in;\n"+
    helpers+glsl+"\nvoid main(){}");
  const start=text.indexOf("fn "+layout.name+"(");
  if (start<0) throw SyntaxError("Reserved WGSL function name "+layout.name);
  const header=text.slice(start,text.indexOf("{",start));
  const body=text.slice(start+header.length+1,text.indexOf("\n}",start));
  const end=/\s*return(?: (.*))?;\s*$/.exec(body);
  if (!end) throw SyntaxError("Missing function return in "+layout.name);
  return {vars:"",code:body.slice(0,end.index)+"\n",result:end[1] ?? "",header:header.trimEnd()};
}

export class FunctionBuilder extends BuilderFlow {
  _functionBody(shader) {
    const {layout}=shader;
    if (!layout) throw TypeError("Expected a shader function with a layout");
    if (compiling.has(shader)) throw Error("Recursive shader function "+layout.name);
    compiling.add(shader);
    try {
      const local=new classes.NodeBuilder();
      local._functionScope=this._functionScope ?? this.renderer?.backend ?? this;
      local.setShaderStage(this.shaderStage);
      const includes=[];
      local.currentFunctionNode={includes};
      const args=layout.inputs.map(p=>new classes.ParameterNode(p.type,p.name));
      const call=shader.call(functionArgs(layout,args));
      const flow=local.flowStagesNode(call,layout.type);
      if (local.parameters.size || local.textures.length || local.inputs.size || local.attributes.size)
        throw Error("Pass shader resources as explicit inputs to "+layout.name);
      flow.vars ??= "";
      if (layout.type==="void") flow.result="";
      else if (!flow.result) throw TypeError("Missing return value in "+layout.name);
      const glsl=definition(signature(layout,local),flow);
      const helpers=local.helpers();
      const result=this.wgslFunctions ? wgslFlow(this,layout,glsl,helpers,flow) : flow;
      return {flow:result,glsl,helpers,includes,code:definition(result.header ?? signature(layout,this),result)};
    } finally { compiling.delete(shader); }
  }
  flowShaderNode(shader) {
    const {code,vars,result}=this._functionBody(shader.shaderNode ?? shader).flow;
    return {code,vars,result};
  }
  buildFunctionCode(shader) { return this._functionBody(shader.shaderNode ?? shader).code; }
  buildFunctionNode(shader) {
    shader=shader.shaderNode ?? shader;
    const scope=this._functionScope ?? this.renderer?.backend ?? this;
    let cache=cached.get(scope);
    if (!cache) cached.set(scope,cache={gl:new WeakMap(),gpu:new WeakMap()});
    const functions=this.wgslFunctions ? cache.gpu : cache.gl;
    let fn=functions.get(shader);
    if (!fn || fn.layout!==shader.layout) {
      const {code,glsl,helpers,includes}=this._functionBody(shader);
      const dependencies=includes.map(node=>node._shader && this.wgslFunctions ? this.buildFunctionNode(node._shader) : node);
      if (!dependencies.length && helpers.trim()) dependencies.push(new classes.CodeNode(helpers));
      fn=new classes.FunctionNode(code,dependencies,this.wgslFunctions ? "wgsl" : "glsl");
      fn._shader=shader;
      fn.layout=shader.layout;
      // The renderer compiles through its portable source even when a public
      // WGSL builder exposes the translated function for inspection.
      fn._portable={code:glsl,original:code};
      functions.set(shader,fn);
    }
    return fn;
  }
}

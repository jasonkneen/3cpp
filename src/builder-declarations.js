import { BuilderBindings } from "./builder-bindings.js";
import { NodeAttribute } from "./node-frame.js";

const words=s=>new Set(s.trim().split(/\s+/));
const shared=words(`main active asm attribute break case cast class coherent common const continue default
discard do else enum extern external false filter for goto highp if inline interface layout lowp mediump
namespace noinline noperspective partition patch precise precision public readonly resource restrict
return shared sizeof smooth static struct subroutine switch template this true typedef union using
varying volatile while writeonly`);
const wgsl=words(`alias const_assert continuing diagnostic enable fn let loop override requires var
NULL Self abstract alignas alignof as asm_fragment async auto await become binding_array catch
co_await co_return co_yield column_major compile compile_fragment concept const_cast consteval
constexpr constinit crate debugger decltype delete demote demote_to_helper dynamic_cast explicit
export extends fallthrough final finally friend from fxgroup get groupshared impl implements import
instanceof macro macro_rules match meta mod module move mut mutable new nil noexcept nointerpolation
non_coherent noncoherent null nullptr of operator package packoffset pass pixelfragment premerge priv
protected pub ref regardless register reinterpret_cast require self set snorm static_assert static_cast
std super target thread_local throw trait try type typeid typename typeof unless unorm unsafe unsized
use virtual wgsl where with yield`);
const glsl=words(`uniform buffer atomic_uint centroid flat sample invariant in out inout int void bool
float double uint long short half fixed unsigned superp input output sampler3DRect sampler2DShadow
samplerCubeShadow sampler2DArrayShadow`);
const glslType=/^(?:[iubdhf]?vec[234]|d?mat[234](?:x[234])?|[iu]?sampler(?:2D|3D|Cube|2DArray))$/;
const stages=()=>({vertex:[],fragment:[],compute:[]});

export class BuilderDeclarations extends BuilderBindings {
  constructor() {
    super();
    this.resetDeclarations();
  }
  resetDeclarations() {
    this._resetBindings();
    this.declarations=Object.create(null);
    this.types={vertex:Object.create(null),fragment:Object.create(null),compute:Object.create(null)};
    this.vars=stages();
    this.uniforms=stages();
    this.bufferAttributes=[];
    this._declarationIndex=0;
    this._structIndex=0;
    this._structTypes=stages();
    this._varyingList=[];
  }
  isReservedKeyword(name) {
    return shared.has(name) || (this.webgpu ? wgsl.has(name) : glsl.has(name) || glslType.test(name));
  }
  registerDeclaration(node,stage=this.shaderStage) {
    const used=this.declarations[stage] ??= Object.create(null);
    const original=node.name;
    const check=this.renderer?.debug?.diagnostics?.keywords;
    let suffix=0;
    while ((check && this.isReservedKeyword(node.name)) ||
      Object.hasOwn(used,this.getDeclarationName(node,stage))) {
      node.name=original+"_"+(++suffix);
    }
    used[this.getDeclarationName(node,stage)]=node;
  }
  getBufferAttributeFromNode(node,type,name=null) {
    const data=this.getDataFromNode(node,"vertex");
    if (!data.bufferAttribute) {
      const id=this._declarationIndex++;
      const attr=new NodeAttribute(name ?? "nodeAttribute"+id,type,node);
      this.bufferAttributes.push(attr);
      data.bufferAttribute=attr;
    }
    return data.bufferAttribute;
  }
  getAttributes(stage=this.shaderStage) {
    if (stage!=="vertex" && stage!=="compute") return "";
    return this.getAttributesArray().map((attr,index)=>
      "layout( location = "+index+" ) in "+this.getType(attr.type)+" "+attr.name+";\n").join("");
  }
  getStructTypeNode(name,stage=this.shaderStage) { return this.types[stage]?.[name] ?? null; }
  getStructTypeFromNode(node,members,name=null,stage=this.shaderStage) {
    const data=this.getDataFromNode(node,stage,this.globalCache);
    if (data.structType) return data.structType;
    const index=this._structIndex++;
    const type={name:name ?? "StructType"+index,members,output:false};
    (this.types[stage] ??= Object.create(null))[type.name]=node;
    (this._structTypes[stage] ??= []).push(type);
    return data.structType=type;
  }
  getOutputStructTypeFromNode(node,members) {
    const type=this.getStructTypeFromNode(node,members,"OutputType","fragment");
    type.output=true;
    return type;
  }
  getStructMembers(struct) {
    return struct.members.map(m=>"\t"+this.getType(m.type)+" "+m.name+";").join("\n");
  }
  getStructs(stage=this.shaderStage) {
    const outputs=[],types=[];
    for (const type of this._structTypes[stage] ?? []) {
      if (type.output) {
        type.members.forEach((m,i)=>outputs.push("layout( location = "+(m.index ?? i)+" ) out "+
          this.getType(m.type)+" "+m.name+";"));
      } else types.push("struct "+type.name+" {\n"+this.getStructMembers(type)+"\n};\n");
    }
    if (stage==="fragment" && !outputs.length)
      outputs.push("layout( location = 0 ) out "+this.getOutputType()+" fragColor;");
    return "\n"+outputs.join("\n")+"\n\n"+types.join("\n");
  }
  getVars(stage=this.shaderStage,global=false) {
    return (this.vars[stage] ?? []).map(v=>this.getVar(v.type,v.name,v.count)+";").join(global ? "\n" : "\n\t");
  }
  getVaryings(stage=this.shaderStage) {
    const output=stage!=="fragment";
    let code=stage==="vertex" && this.context.invariant ? "invariant gl_Position;\n" : "";
    for (const v of this._varyingList) {
      if (!v.needsInterpolation && stage!=="compute") {
        if (output) code+=this.getVar(v.type,v.name)+";\n";
        continue;
      }
      const qualifier=v.interpolationType;
      const flat=qualifier==="flat" || (!qualifier && this.isInteger(v.type));
      const flags=flat ? "flat " : qualifier==="linear" ? "noperspective " : "";
      const sampling=["centroid","sample"].includes(v.interpolationSampling) ? v.interpolationSampling+" " : "";
      code+=flags+sampling+(output ? "out " : "in ")+this.getType(v.type)+" "+v.name+";\n";
    }
    return code;
  }
  getUniformBufferLimit() { return this.renderer.backend.capabilities.getUniformBufferLimit(); }
  getSignature() { return "// 3cpp node system\n"; }
  getOutputStructName() { return ""; }
  getFrontFacing() { return "gl_FrontFacing"; }
  getFragCoord() { return "gl_FragCoord.xy"; }
  getFunctionOperator(op) {
    // A null result selects the language's native infix operator.
    if (!this.webgpu || op!=="^^") return null;
    const codes=this.codes[this.shaderStage] ??= [];
    if (!codes.some(entry=>entry.name==="tsl_xor"))
      codes.push({name:"tsl_xor",code:"fn tsl_xor(a: bool, b: bool) -> bool { return a != b; }"});
    return "tsl_xor";
  }
  needsToWorkingColorSpace(texture) { return !!texture.isVideoTexture && !!texture.colorSpace; }
  enableShaderF16() { throw Error("16-bit float shaders require a WebGPU builder"); }
  enableDualSourceBlending() { throw Error("Dual-source blending requires a WebGPU builder"); }
}

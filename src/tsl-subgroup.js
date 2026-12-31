import { Node, nodeObject, uint, addMethodChaining, invocationSubgroupIndex } from "./tsl-core.js";

export const subgroupSize=new Node("uint",[],s=>s.getSubgroupSize(),true);
subgroupSize.builtinName="subgroupSize";
subgroupSize.isComputeBuiltinNode=true;
const quadGL={
  quadBroadcast:"subgroupQuadBroadcast",quadSwapX:"subgroupQuadSwapHorizontal",
  quadSwapY:"subgroupQuadSwapVertical",quadSwapDiagonal:"subgroupQuadSwapDiagonal",
};

// WebGPU requires uniform control flow at every collective. Keep padded
// invocations alive and make their contributions neutral in the last group.
function operand(method,type,value) {
  const signed=type==="int" || type.startsWith("ivec");
  const unsigned=type==="uint" || type.startsWith("uvec");
  let identity;
  if (method==="subgroupAll") identity="true";
  else if (method==="subgroupAny" || method==="subgroupBallot") identity="false";
  else if (method==="subgroupMin") identity=unsigned ? "0xffffffffu" : signed ? "2147483647" : "uintBitsToFloat(0x7f7fffffu)";
  else if (method==="subgroupMax") identity=unsigned ? "0u" : signed ? "(-2147483647-1)" : "uintBitsToFloat(0xff7fffffu)";
  else if (method==="subgroupAnd") identity=unsigned ? "0xffffffffu" : "-1";
  else if (method.endsWith("Mul")) identity="1";
  else if (method.endsWith("Add") || method==="subgroupOr" || method==="subgroupXor") identity="0";
  else return value;
  return "(CPP3_ACTIVE ? "+value+" : "+type+"("+identity+"))";
}

export class SubgroupFunctionNode extends Node {
  static get type() { return "SubgroupFunctionNode"; }
  constructor(method,aNode=null,bNode=null) {
    const a=aNode==null ? null : nodeObject(aNode);
    const b=bNode==null ? null : nodeObject(bNode,"uint");
    const type=method==="subgroupBallot" ? "uvec4" :
      ["subgroupElect","subgroupAll","subgroupAny"].includes(method) ? "bool" : a?.nodeType;
    if (!type) throw TypeError(method+" requires a value");
    super(type,[],s=>this.generate(s));
    this.method=method;
    this.aNode=a;
    this.bNode=b;
  }
  getInputType() { return this.aNode?.nodeType ?? null; }
  generateNodeType() { return this.nodeType; }
  setup(builder) { builder.enableSubGroups(); }
  generate(s) {
    const webgpu=s.enableSubGroups();
    let {method,aNode:a,bNode:b}=this;
    // Elect the first active invocation, even when lane zero has exited.
    if (method==="subgroupElect")
      return webgpu ? s.build(subgroupBroadcastFirst(invocationSubgroupIndex).equal(invocationSubgroupIndex))
        : "subgroupElect()";
    if (method==="subgroupBallot" && !a) a=nodeObject(true);
    const type=a.nodeType, broadcast=method==="subgroupBroadcast" || method==="quadBroadcast";
    const expression=s.build(a);
    const value=s.compute ? operand(method,type,expression) : expression;
    if (broadcast && (!b?.isConstNode || !Number.isInteger(b.value) || b.value<0 ||
        b.value>=(method==="quadBroadcast" ? 4 : 128)))
      throw RangeError(method+" requires a constant source lane");
    if (method.startsWith("subgroupShuffle") && !b) throw TypeError("Expected shuffle index");
    if (["subgroupAll","subgroupAny","subgroupBallot"].includes(method) && type!=="bool")
      throw TypeError(method+" requires a boolean condition");
    const index=b ? s.build(uint(b)) : null;
    if (!webgpu)
      return (quadGL[method] ?? method)+"("+value+(b ? ","+index : "")+")";
    // The helper signature carries the exact scalar/vector type to Naga.
    // Broadcast indices must stay literals in the emitted WGSL.
    const name="cpp3sg_"+method+"_"+type+(broadcast ? "_"+b.value : "");
    const dynamic=b && !broadcast;
    s.functions.add({code:this.nodeType+" "+name+"("+type+" v"+(dynamic ? ",uint i" : "")+
      "){return "+(method==="subgroupBallot" ? "uvec4(0u)" : "v")+";}"});
    return name+"("+value+(dynamic ? ","+index : "")+")";
  }
  serialize(data) { data.method=this.method; }
  deserialize(data) { this.method=data.method; }
}

function operation(method) {
  const key=method.replace(/([a-z])([A-Z])/g,"$1_$2").toUpperCase();
  Object.defineProperty(SubgroupFunctionNode,key,{value:method});
  const fn=(...args)=>new SubgroupFunctionNode(method,...args);
  if (method!=="subgroupElect") addMethodChaining(method,fn);
  return fn;
}
export const subgroupElect=operation("subgroupElect");
export const subgroupBallot=operation("subgroupBallot");
export const subgroupAdd=operation("subgroupAdd");
export const subgroupMul=operation("subgroupMul");
export const subgroupExclusiveAdd=operation("subgroupExclusiveAdd");
export const subgroupExclusiveMul=operation("subgroupExclusiveMul");
export const subgroupInclusiveAdd=operation("subgroupInclusiveAdd");
export const subgroupInclusiveMul=operation("subgroupInclusiveMul");
export const subgroupAnd=operation("subgroupAnd");
export const subgroupOr=operation("subgroupOr");
export const subgroupXor=operation("subgroupXor");
export const subgroupMin=operation("subgroupMin");
export const subgroupMax=operation("subgroupMax");
export const subgroupAll=operation("subgroupAll");
export const subgroupAny=operation("subgroupAny");
export const subgroupBroadcastFirst=operation("subgroupBroadcastFirst");
export const subgroupBroadcast=operation("subgroupBroadcast");
export const subgroupShuffle=operation("subgroupShuffle");
export const subgroupShuffleXor=operation("subgroupShuffleXor");
export const subgroupShuffleUp=operation("subgroupShuffleUp");
export const subgroupShuffleDown=operation("subgroupShuffleDown");
export const quadBroadcast=operation("quadBroadcast");
export const quadSwapX=operation("quadSwapX");
export const quadSwapY=operation("quadSwapY");
export const quadSwapDiagonal=operation("quadSwapDiagonal");

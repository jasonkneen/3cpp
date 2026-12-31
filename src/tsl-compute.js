import {Node,ArrayElementNode,append,nodeObject,addMethodChaining} from "./tsl-core.js";
import {SIZE} from "./tsl-types.js";

export class WorkgroupInfoNode extends Node {
  constructor(scope,bufferType,bufferCount) {
    if (!Number.isSafeInteger(bufferCount) || bufferCount<=0 || !SIZE[bufferType])
      throw TypeError("Expected a workgroup element type and positive count");
    super(bufferType,[],s=>{
      if (!s.compute) throw Error("Workgroup memory requires a compute shader");
      return s.workgroupArray(this);
    },true);
    Object.assign(this,{scope,bufferType,bufferCount,count:bufferCount,isWorkgroupInfoNode:true,
      isAtomic:false});
  }
  setName(name) { this.name=name; return this; }
  label(name) { return this.setName(name); }
  setScope(value) { this.scope=value; return this; }
  setAtomic(value=true) { this.isAtomic=value; return this; }
  toAtomic() { return this.setAtomic(true); }
  getElementType() { return this.bufferType; }
  getInputType() { return this.scope+"Array"; }
  element(index) { return new ArrayElementNode(this,nodeObject(index,"uint")); }
}
export const workgroupArray = (type,count)=>new WorkgroupInfoNode("Workgroup",type,count);

export class BarrierNode extends Node {
  constructor(scope) {
    super("void",[],s=>{
      if (!s.compute) throw Error("Barriers require a compute shader");
      s.barrier(scope);
      return "";
    },true);
    this.isBarrierNode = true;
    this.scope = scope;
  }
}
export const workgroupBarrier = ()=>append(new BarrierNode("workgroup"));
export const storageBarrier = ()=>append(new BarrierNode("storage"));
export const textureBarrier = ()=>append(new BarrierNode("texture"));

const operations = ["Load","Store","Add","Sub","Max","Min","And","Or","Xor"];
export class AtomicFunctionNode extends Node {
  constructor(method,pointerNode,valueNode=null) {
    const buffer = pointerNode?.node, type = buffer?.bufferType;
    if (!pointerNode?.isArrayElementNode || !(buffer?.isStorageBufferNode || buffer?.isWorkgroupInfoNode) ||
        !["int","uint"].includes(type) || !buffer.isAtomic || buffer.access==="readOnly")
      throw TypeError("Expected an element of a writable int or uint .toAtomic() buffer");
    const op = method.slice(6);
    if (!method.startsWith("atomic") || !operations.includes(op))
      throw TypeError("Unknown atomic operation "+method);
    if (valueNode==null && op!=="Load") throw TypeError("Missing atomic operand");
    const value = nodeObject(valueNode ?? 0,type);
    super(op==="Store" ? "void" : type,[],s=>{
      if (!s.compute) throw Error("Atomic operations require a compute shader");
      const name = s.build(buffer), index = s.build(pointerNode.indexNode);
      const arg = type+"("+s.build(value)+")";
      return s.atomic(op,name,index,type,arg);
    },true);
    Object.assign(this,{method,pointerNode,valueNode:value,isAtomicFunctionNode:true});
  }
  getInputType(builder) { return this.pointerNode.getNodeType(builder); }
}
for (const name of operations)
  AtomicFunctionNode["ATOMIC_"+name.toUpperCase()] = "atomic"+name;
export const atomicFunc = (method,pointer,value)=>append(new AtomicFunctionNode(method,pointer,value));
export const atomicLoad = p=>atomicFunc("atomicLoad",p);
export const atomicStore = (p,v)=>atomicFunc("atomicStore",p,v);
export const atomicAdd = (p,v)=>atomicFunc("atomicAdd",p,v);
export const atomicSub = (p,v)=>atomicFunc("atomicSub",p,v);
export const atomicMax = (p,v)=>atomicFunc("atomicMax",p,v);
export const atomicMin = (p,v)=>atomicFunc("atomicMin",p,v);
export const atomicAnd = (p,v)=>atomicFunc("atomicAnd",p,v);
export const atomicOr = (p,v)=>atomicFunc("atomicOr",p,v);
export const atomicXor = (p,v)=>atomicFunc("atomicXor",p,v);
for (const name of operations) addMethodChaining("atomic"+name,(p,v)=>atomicFunc("atomic"+name,p,v));

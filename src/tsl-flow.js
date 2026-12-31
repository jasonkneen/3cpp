import { Node, nodeObject, addMethodChaining, append } from "./tsl-core.js";
import { mergeContext } from "./tsl-utils.js";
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
export const context = (node=null,value={}) => node?.isNode ?
  new ContextNode(node,value) : new ContextNode(null,node ?? value);
export const uniformFlow = node => context(node,{uniformFlow:true});
export const setName = (node,name) => context(node,{nodeName:name});
export const label = setName;

export class OverrideContextNode extends ContextNode {
  constructor(overrides,flowNode=null,shaderStage=null) {
    super(flowNode,{overrideNodes:overrides,inlineVaryings:shaderStage==="fragment"});
    this.isOverrideContextNode=true;
  }
}
export function overrideNodes(overrides,flowNode=null,shaderStage=null) {
  const map=new Map();
  for (const [node,value] of overrides) {
    const call=typeof value==="function" && !value.isNode ? value : ()=>value;
    map.set(node,value==null ? null : builder=>
      shaderStage && shaderStage!==builder.shaderStage ? node : nodeObject(call(builder)));
  }
  return new OverrideContextNode(map,flowNode,shaderStage);
}
export const overrideNode = (target,value=null,flowNode=null) =>
  overrideNodes([[target,value]],flowNode);

export class IsolateNode extends Node {
  constructor(node,parent=true) {
    super(node.nodeType,[],s=>s.isolated({},node,this.parent),true);
    Object.assign(this,{node,parent,isIsolateNode:true});
  }
  setParent(value) { this.parent=value; return this; }
  getParent() { return this.parent; }
}
export const isolate = node => new IsolateNode(nodeObject(node));
export const cache = (node,parent=true) => isolate(node).setParent(parent);

export class SubBuildNode extends Node {
  constructor(node,name,type=null) {
    super(type ?? node.nodeType,[],s=>{
      const saved=s.subBuild;
      s.subBuild=name;
      try { return node.build(s,type); }
      finally { s.subBuild=saved; }
    },true);
    Object.assign(this,{node,name,isSubBuildNode:true});
  }
}
export const subBuild = (node,name,type=null) => new SubBuildNode(nodeObject(node),name,type);

export class BypassNode extends Node {
  constructor(outputNode,callNode) {
    super(outputNode.nodeType,[],s=>{
      s.build(callNode);
      return s.build(outputNode);
    },true);
    Object.assign(this,{outputNode,callNode,isBypassNode:true});
  }
}
export const bypass = (output,call) => new BypassNode(nodeObject(output),nodeObject(call));

export class DebugNode extends Node {
  constructor(node,callback=null) {
    super(node.nodeType,[node],s=>{
      const value=s.build(node);
      if (this.callback) this.callback(s,value);
      else console.log("TSL "+s.shaderStage+" shader\n"+s.lines.join("\n")+"\n"+value);
      return value;
    },true);
    Object.assign(this,{node,callback,isDebugNode:true});
  }
}
export const debug = (node,callback=null) => append(new DebugNode(nodeObject(node),callback));
for (const [name,fn] of Object.entries({context,uniformFlow,isolate,cache,subBuild,bypass,debug}))
  addMethodChaining(name,fn);
addMethodChaining("overrideNode",(flow,node,value)=>overrideNode(node,value,flow));
addMethodChaining("overrideNodes",(flow,map,stage)=>overrideNodes(map,flow,stage));

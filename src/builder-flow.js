import { BuilderStages } from "./builder-stages.js";
import { NodeCache } from "./node-frame.js";

// Expressions compiled by the engine and statements emitted by user nodes
// use the same instruction stream. Capture a private stream for nested flows.
export class BuilderFlow extends BuilderStages {
  constructor() {
    super();
    this.hashNodes=Object.create(null);
    this.nodes=new Set();
    this.sequentialNodes=new Set();
    this.updateBeforeNodes=[];
    this.updateAfterNodes=[];
    this.chaining=[];
    this.stacks=[];
    this.activeStacks=[];
    this.subBuildLayers=[];
    this.subBuildFn=null;
    this.flowBlock=null;
    this.currentFunctionNode=null;
    this.stack=null;
    this.tab="\t";
    this.flowsData=new WeakMap();
    this.flowNodes={vertex:[],fragment:[],compute:[]};
    this.flowCode={vertex:"",fragment:"",compute:""};
  }
  getBaseStack() { return this.activeStacks[0]; }
  getActiveStack() { return this.activeStacks.at(-1); }
  setActiveStack(stack) { this.activeStacks.push(stack); }
  removeActiveStack(stack) {
    if (!this.activeStacks.length || this.getActiveStack()!==stack)
      throw Error("Invalid active stack removal");
    this.activeStacks.pop();
  }
  createBlock() {
    const stack=this.getActiveStack();
    return {parent:this.context.nodeBlock ?? null,context:this.context,stack,node:stack?._currentNode};
  }
  declareBeforeBlock(node) {
    if (this.flowBlock!=null || this.activeStacks.some(stack=>stack.nodes.includes(node))) return;
    // A declaration may cross a nested loop but never a context override:
    // a different normal, UV or attribute binding could change its value.
    let outer;
    for (let block=this.context.nodeBlock; block; block=block.parent) {
      if (!this.activeStacks.includes(block.stack)) break;
      if (Object.keys(this.context).some(key=>key!=="nodeBlock" && key!=="nodeLoop" &&
          this.context[key]!==block.context[key])) break;
      outer=block;
    }
    if (!outer) return;
    outer.stack.addToStackBefore(node,outer.node);
    return outer.stack;
  }
  get subBuild() { return this.subBuildLayers.at(-1) ?? null; }
  addSubBuild(name) { this.subBuildLayers.push(name); }
  removeSubBuild() { return this.subBuildLayers.pop(); }
  getClosestSubBuild(source) {
    if (source?.isNode) {
      if (source.isStackNode) source=[source.subBuild];
      else if (source.isShaderCallNodeInternal) source=source.shaderNode.subBuilds;
      else source=this.getDataFromNode(source,"any").subBuilds;
    }
    if (source instanceof Set) source=[...source];
    if (!source) return null;
    for (let i=source.length-1;i>=0;--i)
      if (this.subBuildLayers.includes(source[i])) return source[i];
    return null;
  }
  getSubBuildProperty(property="",node=null) {
    const layer=node ? this.getClosestSubBuild(node) : this.subBuildFn;
    return layer && property ? layer+"_"+property : layer || property;
  }
  getSubBuildOutput(node) { return this.getSubBuildProperty("outputNode",node); }
  addInclude(node) {
    const list=this.currentFunctionNode?.includes;
    if (list && !list.includes(node)) list.push(node);
  }
  includes(node) { return Array.isArray(this.nodes) ? this.nodes.includes(node) : this.nodes.has(node); }
  hasWriteUsage(node) {
    const ref=node.getShared(this);
    const data=(ref.isGlobal(this) ? this.globalCache : this.cache).getData(ref);
    const written=entry=>entry.writeUsageCount>0 ||
      (entry.subBuildsCache && Object.values(entry.subBuildsCache).some(written));
    return !!data && Object.values(data).some(written);
  }
  isDeterministic(node) {
    if (node.isVarNode && node.assignable) node=node.node;
    if (node.isConstNode) return true;
    if (node.isArrayNode) return (node.values ?? node.deps).every(n=>this.isDeterministic(n));
    if (node.isOperatorNode || node.isMathNode)
      return [node.aNode,node.bNode,node.cNode].every(n=>!n || this.isDeterministic(n));
    return false;
  }
  flowBuildStage(node,stage,output=null) {
    const previous=this.getBuildStage();
    this.setBuildStage(stage);
    try { return node.build(this,output); }
    finally { this.setBuildStage(previous); }
  }
  getNodeFromHash(hash) { return this.hashNodes[hash]; }
  setHashNode(node,hash) { this.hashNodes[hash]=node; }
  addNode(node) {
    if (Array.isArray(this.nodes)) {
      if (this.nodes.includes(node)) return;
      this.nodes.push(node);
    } else {
      if (this.nodes.has(node)) return;
      this.nodes.add(node);
    }
    this.setHashNode(node,node.getHash(this));
  }
  addSequentialNode(node) {
    if (node.getUpdateBeforeType(this)!=="none" || node.getUpdateAfterType(this)!=="none")
      this.sequentialNodes.add(node);
  }
  addChain(node) {
    if (this.chaining.includes(node)) throw Error("Recursive shader node "+node.type);
    this.chaining.push(node);
  }
  removeChain(node) {
    if (this.chaining.at(-1)!==node) throw Error("Invalid node chaining");
    this.chaining.pop();
  }
  getNodeProperties(node,stage="any") {
    return this.getDataFromNode(node,stage).properties ??= {outputNode:null};
  }
  isContextAssign() { return this.context.assign===true; }
  increaseUsage(node) {
    const data=this.getDataFromNode(node);
    const key=this.isContextAssign() ? "writeUsageCount" : "readUsageCount";
    data[key]=(data[key] ?? 0)+1;
    return data.usageCount=(data.usageCount ?? 0)+1;
  }
  addFlowTab() { this.tab+="\t";return this; }
  removeFlowTab() { this.tab=this.tab.slice(0,-1);return this; }
  addFlowCode(code) { this.lines.push(code);return this; }
  addLineFlowCode(code) {
    if (code) this.addFlowCode(this.tab+code+(code.trimEnd().endsWith(";") ? "" : ";"));
    return this;
  }
  addFlow(stage,node) { this.flowNodes[stage].push(node);return node; }
  getFlowData(node) { return this.flowsData.get(node); }
  flowNode(node) {
    const flow=this.flowChildNode(node,node.getNodeType(this));
    this.flowsData.set(node,flow);
    return flow;
  }
  flowChildNode(node,output=null) {
    const {lines,names}=this;
    this.lines=[];
    this.names=new Map(names);
    try {
      const result=node.build(this,output);
      return {result,code:this.lines.length ? this.lines.join("\n")+"\n" : ""};
    } finally {
      this.lines=lines;
      this.names=names;
    }
  }
  flowStagesNode(node,output=null) {
    const {cache,buildStage,names,tab,vars,declarations,flowBlock,stack}=this;
    this.cache=new NodeCache();
    this.vars={};
    this.declarations=Object.create(null);
    this.flowBlock=null;
    this.stack=null;
    this.names=new Map();
    this.tab="\t";
    try {
      this.buildStage="setup";
      node.build(this);
      this.buildStage="analyze";
      node.build(this);
      this.buildStage="generate";
      const flow=this.flowChildNode(node,output);
      flow.vars=this.getVars(this.shaderStage);
      return flow;
    } finally {
      Object.assign(this,{cache,buildStage,names,tab,vars,declarations,flowBlock,stack});
    }
  }
  flowNodeFromShaderStage(stage,node,output=null,propertyName=null) {
    const {shaderStage,tab,context,cache,names}=this;
    this.setShaderStage(stage);
    this.tab="\t";
    this.names=new Map();
    this.cache=this.globalCache;
    this.context={...context};
    delete this.context.nodeBlock;
    try {
      if (this.buildStage==="setup" || this.buildStage==="analyze") return node.build(this);
      const flow=this.flowChildNode(node,output);
      if (propertyName!==null) flow.code+=this.tab+propertyName+" = "+flow.result+";\n";
      this.flowCode[stage]+=flow.code;
      return flow;
    } finally {
      this.setShaderStage(shaderStage);
      Object.assign(this,{tab,context,cache,names});
    }
  }
}

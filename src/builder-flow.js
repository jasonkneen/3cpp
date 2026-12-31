import { BuilderTypes } from "./builder-types.js";
import { NodeCache } from "./node-frame.js";

// Expressions compiled by the engine and statements emitted by user nodes
// use the same instruction stream. Capture a private stream for nested flows.
export class BuilderFlow extends BuilderTypes {
  constructor() {
    super();
    this.hashNodes=Object.create(null);
    this.nodes=new Set();
    this.sequentialNodes=new Set();
    this.chaining=[];
    this.stacks=[];
    this.stack=null;
    this.tab="\t";
    this.flowsData=new WeakMap();
    this.flowNodes={vertex:[],fragment:[],compute:[]};
    this.flowCode={vertex:"",fragment:"",compute:""};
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
    const {cache,buildStage,names,tab}=this;
    this.cache=new NodeCache();
    this.names=new Map();
    this.tab="\t";
    try {
      this.buildStage="setup";
      node.build(this);
      this.buildStage="analyze";
      node.build(this);
      this.buildStage="generate";
      return this.flowChildNode(node,output);
    } finally {
      Object.assign(this,{cache,buildStage,names,tab});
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

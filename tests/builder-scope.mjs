import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
const S=T.TSL;

// Compare public builder operations without a canvas or an adapter.
function scopes(T) {
  const S=T.TSL,b=new T.NodeBuilder(null,{getRenderTarget(){return null;}},null);
  b.setShaderStage("fragment");
  const stack=new T.StackNode(),child=new T.StackNode(stack);
  const marker=S.float(2),value=S.float(3);
  stack.addToStack(marker);
  stack._currentNode=marker;
  b.setActiveStack(stack);
  const block=b.createBlock();
  b.context={...b.context,nodeBlock:block};
  b.setActiveStack(child);
  const result=[b.getActiveStack()===child,b.getBaseStack()===stack,block.node===marker,
    b.declareBeforeBlock(value)===stack,stack.nodes.indexOf(value),stack.nodes.indexOf(marker)];
  b.declareBeforeBlock(value);
  result.push(stack.nodes.length);
  b.context={...b.context,getUV:()=>S.vec2(1)};
  result.push(b.declareBeforeBlock(S.float(4))===undefined,stack.nodes.length);
  assert.throws(()=>b.removeActiveStack(stack));
  b.removeActiveStack(child);
  b.removeActiveStack(stack);
  result.push(b.getBaseStack()===undefined);
  b.addSubBuild("FIRST");
  b.addSubBuild("SECOND");
  const layers=new Set(["FIRST","SECOND","THIRD"]);
  const scoped=S.uniform(1);
  b.getDataFromNode(scoped,"any").subBuilds=[...layers];
  result.push(b.getClosestSubBuild(layers),b.getSubBuildOutput(scoped),b.subBuild);
  b.context.assign=true;
  b.increaseUsage(scoped);
  result.push(b.hasWriteUsage(scoped),b.getDataFromNode(scoped).writeUsageCount);
  b.removeSubBuild();
  result.push(b.getSubBuildOutput(scoped),!!b.getDataFromNode(scoped).writeUsageCount);
  b.removeSubBuild();
  result.push(b.hasWriteUsage(scoped),b.getSubBuildOutput(scoped),b.subBuild);
  b.currentFunctionNode={includes:[]};
  b.addInclude(scoped);
  b.addInclude(scoped);
  result.push(b.currentFunctionNode.includes.length);
  result.push(b.isDeterministic(S.float(1).sin()),b.isDeterministic(scoped.add(2)));
  const trace=new T.StackTrace("Error: bad\n    at helper (/src/ShaderNode.js:12:4)\n"+
    "    at shade (http://localhost/src/paint.js?t=123:9:4)\nmain@/examples/main.js:15:32\n    at /app/load.js:4:1");
  result.push(trace.getLocation(),trace.getError("bad"));
  return result;
}
const actual=scopes(T);
assert.deepEqual(actual,[true,true,true,true,0,1,2,true,2,true,"SECOND","SECOND_outputNode",
  "SECOND",true,1,"FIRST_outputNode",false,true,"outputNode",null,1,true,false,
  '"shade()" at "paint.js:9"',"bad\n    at shade (paint.js:9:4)\n    at main (main.js:15:32)\n    at load.js:4:1"]);
if (process.env.THREE_BUILD) {
  const R=await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")));
  assert.deepEqual(actual,scopes(R));
}

const b=new T.NodeBuilder();
const node=new T.Node("void");
assert.equal(b.includes(node),false);
b.addNode(node);
assert.equal(b.includes(node),true);
const saved=b.getBuildStage();
assert.throws(()=>b.flowBuildStage({build(){throw Error("failed");}},"setup"),/failed/);
assert.equal(b.getBuildStage(),saved);
let calls=0;
const loop=new T.LoopNode([{start:0,end:3,update:({i})=>i.addAssign(1)},({i})=>{calls++;return i;}]);
const size=loop.loops[0].step.nodes.length;
const before=new T.NodeBuilder().flowNode(loop);
const p=loop.getProperties(b);
assert.equal(p,loop.getProperties(b));
assert.equal(p.stackNode.isStackNode,true);
assert.equal(p.returnsNode.value.nodeLoop,loop);
assert.equal(p.updateNode.value.nodeLoop,loop);
assert.equal(loop.loops[0].step.nodes.length,size);
assert.deepEqual(new T.NodeBuilder().flowNode(loop),before);
assert.equal(calls,1);
const stream=S.storage(new T.StorageBufferAttribute(3,3),"vec3",3);
const data=stream.getAttributeData();
assert.equal(stream.toAttribute(),data.attribute);
assert.equal(stream.getAttributeData().varying,data.varying);
assert.equal(data.varying.node,data.attribute);
const stack=new T.StackNode();
stack.addToStack(S.subBuild(S.debug(S.float(1),builder=>{
  assert.equal(builder.getActiveStack(),stack);
  assert.equal(builder.subBuild,"INNER");
  throw Error("failed in shader");
}),"INNER"));
assert.throws(()=>b.build(stack),/failed in shader/);
assert.equal(b.getActiveStack(),undefined);
assert.equal(b.subBuild,null);
assert.equal(new T.StackTrace("Error").getLocation(),"[Unknown location]");
assert.equal(new T.StackTrace("Error").getError("bad"),"bad");
console.log("Builder scopes, nested writes, diagnostics and loop metadata passed");

async function flow(T) {
  const S=T.TSL,phases=[];
  class Constant extends T.Node {
    constructor() {
      super("vec4");
      this.updateType="object";
      this.updateBeforeType="frame";
      this.updateAfterType="render";
    }
    generate() { return "vec4(0.25,0.5,0.75,1.0)"; }
  }
  const a=new Constant();
  class Test extends T.NodeBuilder {
    prebuild() {
      this.addFlow("fragment",a);
      this.addFlow("vertex",S.vec4(1,1,0,1));
    }
    buildCode() { this.result=this.getFlowData(a).result; }
  }
  const b=new Test(null,{getRenderTarget(){return null;},debug:{diagnostics:{keywords:false}}},null);
  const built=await b.buildAsync(()=>phases.push(b.buildStage+" "+b.shaderStage));
  return [built===b,b.shaderStage,b.buildStage,!!b.result,b.updateNodes.includes(a),
    b.updateBeforeNodes.includes(a),b.updateAfterNodes.includes(a),phases];
}
const phases=await flow(T);
assert.deepEqual(phases.slice(0,7),[true,null,null,true,true,true,true]);
assert.equal(phases[7].length,9);
if (process.env.THREE_BUILD) {
  const G=await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")));
  assert.deepEqual(phases,await flow(G));
}
const retry=new T.NodeBuilder();
retry.addFlow("fragment",S.vec4(1));
await assert.rejects(retry.buildAsync(()=>{throw Error("stop");}),/stop/);
assert.equal(retry.getBuildStage(),null);
assert.equal(retry.getShaderStage(),null);
retry.build();
assert.match(retry.fragmentShader,/fragColor = vec4/);
const previous=retry.fragmentShader;
await retry.buildAsync();
assert.equal(retry.fragmentShader,previous);

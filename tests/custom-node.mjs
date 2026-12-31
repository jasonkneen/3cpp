import assert from "node:assert/strict";
import * as T from "../dist/3cpp.js";
import {compareScenes} from "./gpu-reference.mjs";
const S=T.TSL;
await compareScenes("custom-node",{
  first:[51,51,77,255],changed:[102,102,77,255],hooks:[2,2,2],stages:[1,1,1],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_CUSTOM,tolerance:0});

class Pair extends T.Node {
  constructor() {
    super("float");
    this.inputs={source:S.uniform(.3)};
    this.pair=[this.inputs.source,S.float(.2)];
    this._private=S.float(5);
  }
  setup() { return this.inputs.source.add(this.pair[1]); }
}
const authored=new Pair();
assert.deepEqual(authored.getSerializeChildren().map(({property,index})=>[property,index]),
  [["inputs","source"],["pair",0],["pair",1]]);
const copy=new T.NodeLoader().setNodes({Pair}).parse(JSON.parse(JSON.stringify(authored)));
assert(copy instanceof Pair);
assert.equal(copy.inputs.source,copy.pair[0]);
assert.equal(copy.inputs.source.value,.3);
assert.equal(copy.pair[1].value,.2);
const b=new T.NodeBuilder();
const flow=b.flowNode(copy);
assert.equal(b.getFlowData(copy),flow);
assert.match(flow.code,/nodeUniform0\+0\.2/);
assert.match(flow.code,new RegExp("float "+flow.result+"="));
assert.equal(b.getDataFromNode(copy.inputs.source).readUsageCount,1);
assert.equal(b.getNodeFromHash(copy.uuid),copy);
assert.deepEqual(b.lines,[]);
assert.equal(b.getBuildStage(),null);
assert.equal(b.getShaderStage(),"fragment");
assert.match(b.flowNodeFromShaderStage("vertex",copy,"float","weight").code,/weight = v\d+;/);
assert.equal(b.getShaderStage(),"fragment");
assert.match(b.flowStagesNode(copy).code,/nodeUniform0/);
b.setContext({assign:true});
b.increaseUsage(copy);
assert.equal(b.getDataFromNode(copy).writeUsageCount,1);
assert.equal(b.getDataFromNode(copy).usageCount,2);
const saved=S.getCurrentStack();
b.addStack();
const local=S.float(1).toVar();
const captured=b.removeStack();
assert.equal(b.getDataFromNode(local).stack,captured);
assert.equal(S.getCurrentStack(),saved);
class Broken extends T.Node {
  setup() { throw Error("broken setup"); }
}
class Cycle extends T.Node {
  setup() { return this; }
}
assert.throws(()=>new Broken().build(b),/broken setup/);
assert.throws(()=>new Cycle().build(b),/Recursive shader node/);
assert.deepEqual(b.chaining,[]);
assert.equal(b.getBuildStage(),null);
assert.equal(S.getCurrentStack(),saved);
assert.throws(()=>new T.Node("vec3").build(b),/setup result/);
const target=S.uniform(.1);
let calls=0;
b.setContext({overrideNodes:new Map([[target,()=>{ calls++;return target.add(.4); }]])});
assert.equal(target.getShared(b),target.getShared(b));
assert.equal(calls,1);
assert.match(b.flowNode(target).code,/nodeUniform1\+0\.4/);

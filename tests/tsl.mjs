import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as T from "../dist/3cpp.js";
import * as S from "../dist/3cpp-tsl.js";
import { compare } from "../tools/parity-report.mjs";
import * as graphOnly from "../dist/3cpp-tsl-graph.js";

function graph(A) {
  const factor = A.float(.25);
  const a = A.float(.1), b = A.float(.9);
  function args(n) { return [n.aNode,n.bNode,n.cNode].filter(Boolean).map(x=>x.value); }
  return {
    struct:[{a:"vec3",b:"uint"},{a:"float",b:"mat3",c:"vec2"},{a:"vec2",b:"vec2",c:"float"}]
      .map(layout=>A.struct(layout).getLength()),
    buffer:A.buffer(new Float32Array(4),"vec2",2).getInputType(),
    mix:args(factor.mix(a,b)), smoothstep:args(factor.smoothstep(a,b)), step:args(factor.step(a)),
    matrix:A.mat3(1,2,3,4,5,6,7,8,9).value.toArray(),
    uniform:A.uniform(A.vec3(1,2,3)).value.toArray(),
    key:A.hashString("shader program"),arrayKey:A.hashArray([2,4,32,1]),
    stages:A.shaderStages,access:A.NodeAccess,
    types:["vec2","mat3","vec3","float","mat4","int"].map(t=>[
      A.NodeUtils.getLengthFromType(t),A.NodeUtils.getMemoryLengthFromType(t),
      A.NodeUtils.getAlignmentFromType(t),A.NodeUtils.getTypedArrayFromType(t).name]),
    constants:["EPSILON","PI","PI2","HALF_PI","INFINITY","TWO_PI"].map(k=>A[k].value),
    order:A.rotate(A.vec3(1),A.vec3(.5)).setOrder("ZYX").getOrder(),
    bitcast:[A.floatBitsToUint(A.vec2(1)),A.intBitsToFloat(A.ivec3(1))].map(n=>[n.conversionType,n.inputType]),
    packs:[A.packSnorm4x8(A.vec4(1)),A.packHalf2x16(A.vec2(.5)),A.unpackUnorm2x16(A.uint(0))]
      .map(n=>[n.layout,n.encoding]),
    texture:[T.RedFormat,T.RGFormat,T.RGBFormat,T.RGBAFormat].map(format=>
      A.getTextureType({format,type:T.FloatType})),
  };
}
assert.deepEqual(graph(T.TSL),graph(S));
assert.deepEqual(graph(graphOnly),graph(S));
assert.notEqual(graphOnly.Node,S.Node);
for (const key of Object.keys(T.TSL)) assert.equal(S[key],T.TSL[key],key);
for (const key of ["CubeRenderTarget","NodeMaterial","PMREMGenerator","QuadMesh"])
  assert.equal(S[key],T[key],key);
const fullscreen=new S.QuadMesh(new S.NodeMaterial({fragmentNode:S.vec4(1)}));
assert(fullscreen instanceof T.Mesh);
assert(fullscreen.material instanceof T.NodeMaterial);
fullscreen.dispose();
assert.deepEqual(graph(S).mix,[.1,.9,.25]);
assert.deepEqual(graph(S).matrix,[1,4,7,2,5,8,3,6,9]);
assert.deepEqual(graph(S).texture,["float","vec2","vec3","vec4"]);
assert.equal(S.Three_TSL.vec3,S.vec3);
const plane=S.reflector();
assert(plane.target instanceof T.Object3D);
assert(plane instanceof T.ReflectorNode);
assert.equal(S.Three_TSL.reflector,S.reflector);
assert.equal(plane.clone().target,plane.target);
assert.throws(()=>plane.getDepthNode(),/depth/);
plane.dispose();
assert.equal(S.floatBitsToInt(S.vec3(1)).nodeType,"ivec3");
assert.equal(S.uvec4(1).countTrailingZeros().nodeType,"uvec4");
assert.equal(S.uint(3).unpack4xI8().nodeType,"ivec4");
assert.match(S.compileNodes({x:{node:S.vec2(.5).floatBitsToUint()}}).body,/uvec2 .*floatBitsToUint/);
assert(Math.abs(S.color(0x808080).value.r-.2158605)<.00001);
assert(S.vec3(1,2,3).xy.isSplitNode);
const Record = S.struct({color:"vec3",strength:"float"});
assert.equal(Record.getLength(),4);
assert.equal(Record().get("strength").nodeType,"float");
assert.throws(()=>Record().get("other"),/Unknown struct member/);
assert.throws(()=>S.array("vec3",0),RangeError);
assert.throws(()=>S.array("float",2).toConst().element(0).assign(2),/constant/);
assert.throws(()=>S.struct({x:"notAType"}),/Unknown shader value/);
assert.throws(()=>S.struct({x:"float"},"struct Test{}"),/Invalid shader name/);
assert.throws(()=>S.atomicAdd(S.attributeArray(1,"float").toAtomic().element(0),1),TypeError);
assert(S.float(1).add(2).isOperatorNode);
assert(S.float(.2).sin().isMathNode);
const vec=S.vec4(.25,.5,.75,1);
for (const family of ["IVec","UVec","BVec"]) for (const size of [2,3,4]) {
  const type=family.toLowerCase()+size;
  assert.equal(vec["to"+family+size]().getNodeType(),type);
  assert.equal(vec["to"+family[0]+"vec"+size]().getNodeType(),type);
  assert.equal(typeof vec["to"+family+size+"Assign"],"function");
}
assert.equal(vec.toArray(5).getArrayCount(),5);
assert.equal(vec.toVertexStage().isVaryingNode,true);
assert.equal(vec.toVar().setAssignable(true).getAssignable(),true);
assert.equal(vec.toAssignable(),vec);
assert.equal(vec.isAssignable(new T.NodeBuilder()),true);
assert.equal(S.buffer(new Float32Array(4),"vec2",2).toAttribute().bufferType,"vec2");
assert.equal("setYX" in vec,true);
assert.equal("flipST" in vec,true);
assert.equal("flipSW" in vec,false);
const atlas = new T.DataTexture(new Uint8Array(64),8,2);
const tex = S.uniformTexture(atlas), texSample = tex.sample(S.vec2(.2));
assert.equal(S.maxMipLevel(tex).value,3);
assert.equal(texSample.getBase(),tex);
assert.equal(S.convertToTexture(texSample),texSample);
assert.equal(S.sampler(tex).nodeType,"sampler");
assert.equal(S.samplerComparison(tex).nodeType,"samplerComparison");
assert.equal(S.uniformCubeTexture().getInputType(),"cubeTexture");
assert.equal(S.getTextureIndex([{name:"mask"},{name:"albedo"}],"albedo"),1);
assert.equal(S.getTextureIndex([{name:"mask"}],"albedo"),-1);
const stack = S.stack();
assert.equal(S.getCurrentStack(),null);
S.setCurrentStack(stack);
const local = S.float(.25).toVar();
local.mulAssign(.5);
stack.outputNode = local;
S.setCurrentStack(null);
assert.equal(stack.nodes.length,2);
const tinted=S.Fn(()=>{
  const value=S.vec3(.8,.4,.2).toVar();
  value.addAssign(.1);
  return value;
})();
const dimmed=tinted.mul(.5).add(.1);
assert.equal(tinted.nodes.length,2);
assert.equal(dimmed.nodeType,"vec3");
assert.match(S.compileNodes({x:{node:dimmed}}).body,/node_local_\w+\*vec3\(0.5\)/);
const statements=S.stack();
assert.equal(statements.mul(S.float(.5),.2),statements);
assert.equal(statements.nodes.length,1);
assert.match(S.compileNodes({x:{node:stack}}).body,/\*=/);
assert.throws(()=>S.Fn(()=>{throw Error("test");})(),/test/);
assert.equal(S.getCurrentStack(),null);
const probe = S.uniform(.2);
let trace;
const traced = S.subBuild(S.debug(S.context(probe.add(.1),{a:2}),(s,value)=>{
  trace=[s.shaderStage,s.getSubBuild(),value];
}),"trace");
const built = S.compileNodes({x:{node:traced}});
assert.deepEqual(trace,["fragment","trace",built.results.x]);
assert.equal(S.mergeContext({overrideNodes:new Map([[local,1]])},
  {overrideNodes:new Map([[probe,2]])}).overrideNodes.size,2);
const u = S.uniform(1);
const n = S.vec3(u,u,u).mul(2);
let reads = 0;
n.traverse(child=>{if (child===u) ++reads;});
assert.equal(reads,1);
const prev = n.getCacheKey();
u.needsUpdate = true;
assert.notEqual(n.getCacheKey(),prev);
function signature(A) {
  const parser = new A.GLSLNodeParser();
  const fn = parser.parseFunction("float adjust(float k){return k*.5;}\n#pragma main\n"+
    "highp vec3 tint(in vec2 uv, const in float gain, out int count) { count=1; return vec3(uv,gain); }");
  return {type:fn.type, name:fn.name, precision:fn.precision, header:fn.headerCode,
    args:fn.inputs.map(input=>({...input})),code:fn.getCode("localName")};
}
assert.deepEqual(signature(T).args.map(v=>v.name),["uv","gain","count"]);
const factor = S.glslFn("float scaleValue(float x){ return x*.5; }");
const twice = S.glslFn("vec3 adjust(vec3 c, float f){return c*scaleValue(f);}",[factor]);
const compiled = S.compileNodes({a:{node:twice({f:1,c:S.vec3(.25)})},b:{node:twice(S.vec3(1),2)}});
assert.equal(compiled.functions.match(/float scaleValue/g).length,1);
assert.match(compiled.body,/adjust\(vec3\(0.25,0.25,0.25\),1.0\)/);
assert.throws(()=>twice({f:1}),/Missing argument c/);
assert.throws(()=>S.glslFn("void mutate(out float x){x=1.;}")(1),/writable/);
const cycle = S.glsl("const float a = 1.;");
cycle.setIncludes([cycle]);
assert.throws(()=>S.compileNodes({a:{node:cycle}}),/Cyclic/);
const overload = S.overloadingFn([factor,S.glslFn("vec3 scaleVector(vec3 x){return x*.25;}")]);
assert.equal(overload(S.vec3(.5)).nodeType,"vec3");
assert.equal(overload(S.float(.25)).nodeType,"float");
if (process.env.THREE_BUILD) {
  const ref = await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.tsl.js")).href);
  const gpu = await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")).href);
  const {missing,types,values,instanceMethods}=compare(ref,S);
  assert.equal(instanceMethods.Node.length,2040);
  assert(instanceMethods.Node.includes("flipRGBA") && instanceMethods.Node.includes("setQPTS"));
  assert.deepEqual(missing,[]);
  assert.deepEqual(types,{});
  assert.deepEqual(values,{});
  assert.deepEqual(signature(T),signature(gpu));
  assert.deepEqual(graph(S),graph(ref));
  console.log("TSL graph behavior matches the reference build.");
}
console.log("Shader values, graph sharing, arithmetic, types and cache invalidation passed.");

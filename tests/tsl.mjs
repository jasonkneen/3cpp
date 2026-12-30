import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import * as T from "../dist/3cpp.js";
import * as S from "../dist/3cpp-tsl.js";

function graph(A) {
  const factor = A.float(.25);
  const a = A.float(.1), b = A.float(.9);
  function args(n) { return [n.aNode,n.bNode,n.cNode].filter(Boolean).map(x=>x.value); }
  return {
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
assert.deepEqual(graph(S).mix,[.1,.9,.25]);
assert.deepEqual(graph(S).matrix,[1,4,7,2,5,8,3,6,9]);
assert.deepEqual(graph(S).texture,["float","vec2","vec3","vec4"]);
assert.equal(S.Three_TSL.vec3,S.vec3);
assert.equal(S.floatBitsToInt(S.vec3(1)).nodeType,"ivec3");
assert.equal(S.uvec4(1).countTrailingZeros().nodeType,"uvec4");
assert.equal(S.uint(3).unpack4xI8().nodeType,"ivec4");
assert.match(S.compileNodes({x:{node:S.vec2(.5).floatBitsToUint()}}).body,/uvec2 .*floatBitsToUint/);
assert(Math.abs(S.color(0x808080).value.r-.2158605)<.00001);
assert(S.vec3(1,2,3).xy.isSplitNode);
assert(S.float(1).add(2).isOperatorNode);
assert(S.float(.2).sin().isMathNode);
const u = S.uniform(1);
const n = S.vec3(u,u,u).mul(2);
let reads = 0;
n.traverse(child=>{if (child===u) ++reads;});
assert.equal(reads,1);
const prev = n.getCacheKey();
u.needsUpdate = true;
assert.notEqual(n.getCacheKey(),prev);
if (process.env.THREE_BUILD) {
  const ref = await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.tsl.js")).href);
  assert.deepEqual(graph(S),graph(ref));
  console.log("TSL graph behavior matches the reference build.");
}
console.log("Shader values, graph sharing, arithmetic, types and cache invalidation passed.");

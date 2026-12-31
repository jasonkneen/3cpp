import {
  Node, MathNode, addMethodChaining, nodeObject, bool, uint, float, vec2, vec3, vec4, mat3,
  add, sub, mul, div, pow, dot, abs, sin, fract, cos, mod, sign, normalize, transformDirection,
  select, time, modelWorldMatrix, cameraViewMatrix,
} from "./tsl-core.js";

export const EPSILON = float(1e-6), INFINITY = float(1e6);
export const PI = float(Math.PI), HALF_PI = float(Math.PI/2), TWO_PI = float(2*Math.PI), PI2 = TWO_PI;

function reduceBoolean(op,value) {
  const v = nodeObject(value);
  if (!v.nodeType.startsWith("bvec")) return bool(v);
  return new Node("bool",[v],s => op+"("+s.build(v)+")");
}
export const all = v => reduceBoolean("all",v);
export const any = v => reduceBoolean("any",v);
export const asinh = x => new MathNode("asinh",x);
export const acosh = x => new MathNode("acosh",x);
export const atanh = x => new MathNode("atanh",x);
export const cbrt = x => mul(sign(x),pow(abs(x),1/3));
export const difference = (a,b) => abs(sub(a,b));
export const lengthSq = v => dot(v,v);
function matrixOperation(name, value) {
  const matrix = nodeObject(value);
  if (!/^mat[234]$/.test(matrix.nodeType)) throw TypeError(name+" requires a matrix");
  const type = name === "determinant" ? "float" : matrix.nodeType;
  return new Node(type,[matrix],s => name+"("+s.build(matrix)+")");
}
export const determinant = m => matrixOperation("determinant",m);
export const inverse = m => matrixOperation("inverse",m);
export const transpose = m => matrixOperation("transpose",m);
export const transformNormal = (n,m = modelWorldMatrix) =>
  normalize(transpose(inverse(mat3(m))).mul(vec3(n)));
export const transformNormalByViewMatrix = (n,m = cameraViewMatrix) => transformDirection(m,vec3(n));
export const transformNormalByInverseViewMatrix = (n,m = cameraViewMatrix) =>
  normalize(vec4(vec3(n),0).mul(m).xyz);
export const packNormalToRGB = n => add(mul(n,.5),.5);
export const unpackRGBToNormal = c => sub(mul(c,2),1);
export const directionToColor = packNormalToRGB, colorToDirection = unpackRGBToNormal;
export const unpackNormal = xy => vec3(vec2(xy),lengthSq(vec2(xy)).oneMinus().saturate().sqrt());

// PCG RXS-M-XS permutation with unsigned wrapping at each step.
export function hash(seed) {
  const state = uint(seed).mul(747796405).add(2891336453);
  const permutation = state.shiftRight(state.shiftRight(28).add(4)).bitXor(state).mul(277803737);
  return float(permutation.bitXor(permutation.shiftRight(22))).mul(1/4294967296);
}
export const rand = uv => fract(sin(mod(dot(vec2(uv),vec2(12.9898,78.233)),PI)).mul(43758.5453));
export const interleavedGradientNoise = p => fract(fract(dot(vec2(p),vec2(.06711056,.00583715))).mul(52.9829189));
export function vogelDiskSample(index,count,phi = 0) {
  const angle = float(index).mul(2.399963229728653).add(phi);
  return vec2(cos(angle),sin(angle)).mul(float(index).add(.5).div(float(count)).sqrt());
}
export const parabola = (x,k) => pow(mul(x,sub(1,x)).mul(4),k);
export function gain(x,k) {
  const t = nodeObject(x);
  const low = t.lessThan(.5);
  const a = select(low,t,t.oneMinus()).mul(2).pow(k).mul(.5);
  return select(low,a,a.oneMinus());
}
export function pcurve(x,a,b) {
  const p = pow(x,a);
  return pow(p.div(p.add(pow(sub(1,x),b))),div(1,a));
}
export function sinc(x,k) {
  const a = mul(x,k).sub(1).mul(PI).abs().max(EPSILON);
  return sin(a).div(a);
}
export const oscSine = (t = time) => cos(mul(t,TWO_PI)).oneMinus().mul(.5);
export const oscSawtooth = (t = time) => fract(t);
export const oscTriangle = (t = time) => abs(fract(add(t,.5)).mul(2).sub(1));
export const oscSquare = (t = time) => fract(t).step(.5);

for (const [name,fn] of Object.entries({
  all,any,asinh,acosh,atanh,cbrt,difference,lengthSq,determinant,inverse,transpose,
  transformNormal,transformNormalByViewMatrix,transformNormalByInverseViewMatrix,
  packNormalToRGB,unpackRGBToNormal,unpackNormal,directionToColor,colorToDirection,
  hash,rand,interleavedGradientNoise,parabola,gain,pcurve,sinc,oscSine,oscTriangle,oscSquare,oscSawtooth,
})) addMethodChaining(name,fn);

// Four octaves of triangle waves with a time-varying domain offset.
// Keep this as node math so the same expression runs in compute kernels.
export function triNoise3D(position,speed,clock) {
  const tri=x=>x.fract().sub(.5).abs();
  const delta=float(clock).mul(float(speed).mul(.1));
  let p=vec3(position), domain=p, sum=float(0), weight=1.4;
  for (let i=0;i<4;i++) {
    const q=domain.mul(2), x=tri(q.x), y=tri(q.y);
    const shift=vec3(tri(q.z.add(y)),tri(q.z.add(x)),tri(q.y.add(x)));
    p=p.add(shift.add(delta)).mul(1.2);
    domain=domain.mul(1.8).add(.14);
    weight*=1.5;
    sum=sum.add(tri(p.z.add(tri(p.x.add(tri(p.y))))).div(weight));
  }
  return sum;
}

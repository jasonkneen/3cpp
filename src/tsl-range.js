import { Node, float, uint, uniform, instanceIndex, mix, nodeObject, vec4, convert } from "./tsl-core.js";
import { hash } from "./tsl-math.js";
import { SIZE, VECTOR } from "./tsl-types.js";

let sequence = 0;
const seed = uniform(0,"uint").onObjectUpdate(({object,compute}) =>
  Math.imul(compute ? 0 : object?.id ?? 0,0x9e3779b9) >>> 0);

function endpoint(node) {
  let result;
  node.traverse(n=>{ if (n.isConstNode) result=n; });
  if (!result || !(SIZE[result.nodeType]>=1 && SIZE[result.nodeType]<=4))
    throw TypeError("range requires constant scalar or vector endpoints");
  return result;
}

function lanes(node) {
  const value = node.value;
  if (SIZE[node.nodeType]===1) return vec4(Number(value));
  if (value.isColor) return vec4(value.r,value.g,value.b,1);
  return vec4(value.x,value.y,value.z ?? 0,value.w ?? 0);
}

// Four independent hash lanes keep every instance stable when the number
// of copies changes. A per-object uniform lets materials share the shader.
export class RangeNode extends Node {
  static get type() { return "RangeNode"; }
  constructor(minNode=float(),maxNode=float()) {
    const lo=nodeObject(minNode), hi=nodeObject(maxNode);
    const width=Math.max(SIZE[lo.nodeType],SIZE[hi.nodeType]);
    super(VECTOR[width],[],s=>s.build(this.setup(s)),true);
    this.minNode=lo;
    this.maxNode=hi;
    this._salt=Math.imul(sequence++,0x85ebca6b) >>> 0;
  }
  isCacheable() { return false; }
  getConstNode(node) { return endpoint(node); }
  getVectorLength() { return SIZE[this.nodeType]; }
  generateNodeType() { return this.nodeType; }
  setup() {
    const lo=lanes(endpoint(this.minNode)), hi=lanes(endpoint(this.maxNode));
    const base=instanceIndex.mul(4).add(seed.bitXor(uint(this._salt)));
    const sample=vec4(hash(base),hash(base.add(1)),hash(base.add(2)),hash(base.add(3)));
    return convert(mix(lo,hi,sample),this.nodeType);
  }
}
export const range=(...args)=>new RangeNode(...args);

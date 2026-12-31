import {
  Node, nodeObject, texture, textureSize, maxMipLevel, rtt, vec2, uv, float,
} from "./tsl-core.js";
import {context} from "./tsl-flow.js";

export class SampleNode extends Node {
  constructor(callback,coordinate=null) {
    const at = coordinate == null ? uv() : nodeObject(coordinate);
    const value = nodeObject(callback(at));
    super(value.nodeType,[value],s=>s.build(value),true);
    Object.assign(this,{callback,uvNode:at,isSampleNode:true});
  }
  sample(coordinate) { return nodeObject(this.callback(nodeObject(coordinate))); }
}
export const sample = (fn,at=null) => new SampleNode(fn,at);
export const replaceDefaultUV = (at,node=null) =>
  context(node,{getUV:typeof at==="function" ? at : ()=>nodeObject(at)});
export function getTextureIndex(textures,name) { return textures.findIndex(t=>t.name===name); }
export function convertToTexture(node,...args) {
  if (node.isSampleNode || node.isTextureNode) return node;
  if (node.isPassNode) return node.getTextureNode();
  return rtt(node,...args);
}
function samplingState(value,compare) {
  const base = value.isTextureNode ? value.getBase() : texture(value);
  const state = new Node(compare ? "samplerComparison" : "sampler",[],s=>{
    if (s.compute) s.sampled.add(base);
    return s.sampler(base);
  },true);
  state.node = base;
  return state;
}
export const sampler = t => samplingState(t,false);
export const samplerComparison = t => samplingState(t,true);

// Combine the four cubic B-spline weights along each axis into two linear
// hardware lookups. One mip therefore needs four filtered reads, not 16.
function cubicMip(t,lod) {
  const size = vec2(textureSize(t,lod)).max(1);
  const p = t.uvNode.xy.mul(size).sub(.5);
  const anchor = p.floor().add(.5), f = p.fract();
  const high = f.mul(f.mul(f.mul(-2).add(3)).add(3)).add(1).div(6);
  const low = high.oneMinus();
  const left = anchor.sub(f.oneMinus().pow(3).div(low.mul(6))).div(size);
  const right = anchor.add(1).add(f.pow(3).div(high.mul(6))).div(size);
  const read = (x,y) => t.sample(vec2(x,y)).level(lod);
  const row = y => high.x.mix(read(left.x,y),read(right.x,y));
  return high.y.mix(row(left.y),row(right.y));
}
export function textureBicubicLevel(t,level=0) {
  if (!t.isTextureNode) t=texture(t);
  const lod = float(level).max(0);
  const low = cubicMip(t,lod.floor());
  if (typeof level==="number" && Number.isInteger(level)) return low;
  return lod.fract().mix(low,cubicMip(t,lod.ceil()));
}
export const textureBicubic = (t,strength=0) =>
  textureBicubicLevel(t,nodeObject(strength).mul(maxMipLevel(t)));

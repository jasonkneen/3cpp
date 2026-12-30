import {
  Node, nodeObject, addMethodChaining, vec2, vec3, float, mat2, mat3, sin, cos,
  uv, texture, normalLocal, positionLocal, positionViewDirection, normalView, modelWorldMatrix,
} from "./tsl-core.js";
import { PI, TWO_PI, EPSILON, lengthSq } from "./tsl-math.js";

export class RotateNode extends Node {
  constructor(position,rotation,order = "XYZ") {
    const p = nodeObject(position), r = nodeObject(rotation);
    if (p.nodeType !== "vec2" && p.nodeType !== "vec3") throw TypeError("rotate requires vec2 or vec3");
    super(p.nodeType,[p,r],s => {
      if (p.nodeType === "vec2") {
        const c = cos(float(r)), t = sin(float(r));
        return s.build(mat2(c,t,t.negate(),c).mul(p));
      }
      const c = cos(vec3(r)), t = sin(vec3(r));
      const axes = {
        X:mat3(1,0,0, 0,c.x,t.x, 0,t.x.negate(),c.x),
        Y:mat3(c.y,0,t.y.negate(), 0,1,0, t.y,0,c.y),
        Z:mat3(c.z,t.z,0, t.z.negate(),c.z,0, 0,0,1),
      };
      // Euler order specifies the matrix product; apply the rightmost axis first.
      return s.build([...this._order].reduceRight((v,axis)=>axes[axis].mul(v),p));
    });
    this.setOrder(order);
    this.positionNode = p;
    this.rotationNode = r;
    this.isRotateNode = true;
  }
  setOrder(order) {
    if (typeof order !== "string" || [...order].sort().join("") !== "XYZ")
      throw RangeError("Invalid Euler order " + order);
    if (this._order && order !== this._order) this.needsUpdate = true;
    this._order = order;
    return this;
  }
  getOrder() { return this._order; }
  serialize(data) { data.order = this._order; }
  deserialize(data) { this.setOrder(data.order); }
}
export const rotate = (...args) => new RotateNode(...args);
export const rotateUV = (p,theta,center = vec2(.5)) => rotate(vec2(p).sub(center),theta).add(center);
export function spherizeUV(p,strength,center = vec2(.5)) {
  const delta = vec2(p).sub(center);
  return vec2(p).add(delta.mul(lengthSq(delta).pow2()).mul(strength));
}
export function spritesheetUV(count,coord = uv(),frame = 0) {
  const grid = vec2(count);
  const id = float(frame).mod(grid.x.mul(grid.y)).floor();
  const row = grid.y.sub(1).sub(id.div(grid.x).floor());
  return vec2(coord).add(vec2(id.mod(grid.x),row)).div(grid);
}
export const positionWorldDirection = positionLocal.transformDirection(modelWorldMatrix).toVarying().normalize();
export function equirectUV(direction = positionWorldDirection) {
  const d = vec3(direction);
  return vec2(d.z.atan(d.x).div(TWO_PI),d.y.clamp(-1,1).asin().div(PI)).add(.5);
}
export function equirectDirection(coord = uv()) {
  const angles = vec2(coord).sub(.5).mul(vec2(TWO_PI,PI));
  const scale = angles.y.cos();
  return vec3(angles.x.cos().mul(scale),angles.y.sin(),angles.x.sin().mul(scale));
}
export function triplanarTextures(x,y = null,z = null,scale = 1,p = positionLocal,n = normalLocal) {
  const a = vec3(n).abs(), w = a.div(a.dot(vec3(1)).max(EPSILON)), v = vec3(p).mul(scale);
  const sample = (t,coord,weight) => texture(t,coord).mul(weight);
  return sample(x,v.yz,w.x).add(sample(y ?? x,v.zx,w.y),sample(z ?? x,v.xy,w.z));
}
export const triplanarTexture = triplanarTextures;
const matcapRight = vec3(positionViewDirection.z,0,positionViewDirection.x.negate()).normalize();
const matcapUp = positionViewDirection.cross(matcapRight);
export const matcapUV = vec2(normalView.dot(matcapRight),normalView.dot(matcapUp)).mul(.495).add(.5);
export function checker(coord = uv()) {
  const p = vec2(coord).mul(2).floor();
  return p.x.add(p.y).mod(2);
}
export function shapeCircle(coord = uv()) {
  const r2 = lengthSq(vec2(coord).mul(2).sub(1));
  return new Node("float",[r2],s => {
    if (!s.link.material?.alphaToCoverage || !(s.link.renderer?.currentSamples > 0))
      return s.build(r2.greaterThan(1).select(0,1));
    const width = r2.fwidth();
    return s.build(r2.smoothstep(width.oneMinus(),width.add(1)).oneMinus());
  });
}
for (const [name,fn] of Object.entries({rotate,rotateUV,spherizeUV,equirectUV,equirectDirection,checker,shapeCircle}))
  addMethodChaining(name,fn);

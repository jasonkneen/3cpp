import {
  Node, uniform, renderGroup, nodeObject, float, vec2, vec3, vec4, ivec2,
  mix, smoothstep, textureSize, textureLoad, cameraNear, cameraFar, positionWorld,
  positionView, output, viewZToPerspectiveDepth, viewZToOrthographicDepth,
  perspectiveDepthToViewZ, logarithmicDepthToViewZ,
} from "./tsl-core.js";

export class ScreenNode extends Node {
  static COORDINATE = "coordinate";
  static VIEWPORT = "viewport";
  static SIZE = "size";
  static UV = "uv";
  constructor(scope="uv") {
    super(scope==="viewport"?"vec4":"vec2",[],s=>this.generate(s),true);
    this.scope=scope;
    if (scope==="size" || scope==="viewport") {
      this.uniformNode=uniform(null,this.nodeType).setGroup(renderGroup);
      this.updateType="render";
    }
  }
  update({renderer}) {
    const target=renderer.getRenderTarget();
    if (this.scope==="size") {
      const {width,height}=renderer._surfaceSize();
      this.uniformNode.value=[width,height];
    } else {
      const eye=renderer._eye;
      this.uniformNode.value=eye?.target===target && eye.viewport ? eye.viewport :
        target ? renderer._mipRect(target.viewport) : renderer.viewport.toArray().map(v=>Math.floor(v*renderer.getPixelRatio()));
    }
  }
  setup() { return this.uniformNode ?? screenCoordinate.div(screenSize); }
  generate(s) {
    if (this.scope==="coordinate")
      return "vec2(gl_FragCoord.x,"+s.build(screenSize)+".y-gl_FragCoord.y)";
    return s.build(this.setup());
  }
}
export const screenDPR = uniform(1).setGroup(renderGroup).onRenderUpdate(({renderer})=>renderer.getPixelRatio());
export const screenSize = new ScreenNode("size");
export const screenCoordinate = new ScreenNode("coordinate");
export const screenUV = new ScreenNode("uv");
export const viewport = new ScreenNode("viewport");
export const viewportSize = viewport.zw;
export const viewportCoordinate = screenCoordinate.sub(viewport.xy);
export const viewportUV = viewportCoordinate.div(viewportSize);

const orthographic = new Node("bool",[],()=>"isOrthographic",true);
export class ViewportDepthNode extends Node {
  static DEPTH_BASE = "depthBase";
  static DEPTH = "depth";
  static LINEAR_DEPTH = "linearDepth";
  constructor(scope="depth",valueNode=null) {
    super("float",[],s=>this.generate(s),true);
    this.scope = scope;
    this.valueNode = valueNode==null ? null : nodeObject(valueNode);
  }
  setup() {
    const linear = z=>viewZToOrthographicDepth(z,cameraNear,cameraFar);
    if (this.scope==="linearDepth") {
      if (this.valueNode===null) return linear(positionView.z);
      const d = float(this.valueNode);
      return orthographic.select(d,linear(perspectiveDepthToViewZ(d,cameraNear,cameraFar)));
    }
    return orthographic.select(linear(positionView.z),viewZToPerspectiveDepth(positionView.z,cameraNear,cameraFar));
  }
  generate(s) {
    if (this.scope==="depthBase") {
      if (this.valueNode) s.lines.push("gl_FragDepth="+this.valueNode.build(s,"float")+";");
      return "gl_FragDepth";
    }
    return s.build(this.setup());
  }
}
export const depth = new ViewportDepthNode("depth");
// A depth read reconstructs the projected surface. Writes target the actual
// fragment depth register and can be appended to a stack independently.
depth.assign=value=>new ViewportDepthNode(ViewportDepthNode.DEPTH_BASE,value);
export const linearDepth = (value=null)=>new ViewportDepthNode("linearDepth",value);
export const clipSpace = new Node("vec4",[],s=>{
  if (s.vertex) return "vec4(0.)";
  s.inputs.add("clipSpace");
  return "nodeClipSpace";
},true);
export const isBackgroundDepth = value => new Node("bool",[],s=>s.build(
  s.renderer?.reversedDepthBuffer ? float(value).lessThanEqual(0) : float(value).greaterThanEqual(1)));
export const projectionDepth = (value,near=cameraNear,far=cameraFar)=>new Node("float",[],s=>s.build(
  s.renderer?.capabilities?.logarithmicDepthBuffer
    ? viewZToPerspectiveDepth(logarithmicDepthToViewZ(value,near,far),near,far) : float(value)));

export function getScreenPositionFromClip(clip) {
  const v = vec4(clip);
  return v.xy.div(v.w).mul(vec2(.5,-.5)).add(.5);
}
export const getScreenPosition = (view,matrix) => getScreenPositionFromClip(matrix.mul(vec4(view,1)));
export function getViewPosition(uv,d,inverseProjection) {
  const xy = vec2(uv).mul(vec2(2,-2)).add(vec2(-1,1));
  const v = inverseProjection.mul(vec4(xy,float(d),1));
  return v.xyz.div(v.w);
}

// Estimate one-sided derivatives on the side of the pixel whose linear
// extrapolation best predicts the center. This avoids crossing a depth edge.
export function getNormalFromDepth(at,texture,inverseProjection) {
  const uv = vec2(at), size = vec2(textureSize(texture)), p = ivec2(uv.mul(size));
  const read = offset => textureLoad(texture,p.add(offset)).r;
  const view = (pos,d)=>getViewPosition(pos,d,inverseProjection);
  const center = read(ivec2(0)), base = view(uv,center);
  function derivative(x,y) {
    const step = ivec2(x,y), delta = vec2(x,y).div(size);
    const lo=read(ivec2(-x,-y)), hi=read(step);
    const left=lo.mul(2).sub(read(ivec2(-2*x,-2*y)),center).abs();
    const right=hi.mul(2).sub(read(ivec2(2*x,2*y)),center).abs();
    return left.lessThan(right).select(
      base.sub(view(uv.sub(delta),lo)),view(uv.add(delta),hi).sub(base));
  }
  return derivative(1,0).cross(derivative(0,-1)).normalize();
}
export function getParallaxCorrectNormal(normal,size,center) {
  const ray = vec3(normal).normalize(), sign = ray.greaterThanEqual(0);
  const safe = sign.select(ray.max(1e-6),ray.min(-1e-6));
  const radius = vec3(size).mul(.5);
  const distance = sign.select(radius,radius.negate()).add(center).sub(positionWorld).div(safe);
  return positionWorld.add(ray.mul(distance.x.min(distance.y).min(distance.z))).sub(center);
}

const viewDistance = positionView.z.negate();
export const rangeFogFactor = (near,far)=>smoothstep(near,far,viewDistance);
const extinction = d=>d.pow2().negate().exp().oneMinus();
export const densityFogFactor = density=>extinction(viewDistance.mul(density));
export const exponentialHeightFogFactor = (density,height)=>
  extinction(viewDistance.mul(density,float(height).sub(positionWorld.y).max(0)));
export const fog = (color,factor)=>vec4(mix(output.rgb,vec3(color),float(factor)),output.a);

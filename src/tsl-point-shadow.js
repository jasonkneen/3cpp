import { normalWorld, float } from "./tsl-core.js";
import { glslFn } from "./tsl-functions.js";
import { lightPosition } from "./tsl-objects.js";
import { BasicShadowMap } from "./constants.js";
import { ShadowNode, shadowPositionWorld } from "./tsl-shadow.js";
import {
  BasicPointShadowFilter, PointShadowFilter, majorAxis, projectedPointDepth, shadowValue,
} from "./tsl-shadow-filters.js";

// Six views are packed into a 3 by 2 rectangle in the shared local depth
// image. Each has the orientation used by LightShadow.updateMatrices.
// Clamp taps inside the selected face, even where two lights share an edge.
const projectFace=glslFn(`vec2 cpp3ShadowFace(vec3 d,float inset) {
  vec3 a=abs(d);
  float face;
  vec2 uv;
  if(a.x>=a.y && a.x>=a.z) {
    face=d.x>0.?0.:1.;
    uv=vec2(sign(d.x)*d.z,d.y)/max(a.x,1.e-7);
  } else if(a.y>=a.z) {
    face=d.y>0.?2.:3.;
    uv=vec2(sign(d.y)*d.x,d.z)/a.y;
  } else {
    face=d.z>0.?4.:5.;
    uv=vec2(-sign(d.z)*d.x,d.y)/a.z;
  }
  return vec2(mod(face,3.),floor(face/3.))+clamp(uv*.5+.5,inset,1.-inset);
}`);

export class PointShadowNode extends ShadowNode {
  static get type() { return "PointShadowNode"; }
  constructor(light,shadow=null) {
    super(light,shadow);
    this._depth.sampleShadow=(direction,z)=>{
      const face=projectFace(direction,this._inset);
      return this._depth.sample(this.atlasUV(face)).compare(z);
    };
  }
  getShadowFilterFn(type) {
    return type===BasicShadowMap ? BasicPointShadowFilter : PointShadowFilter;
  }
  shadowPosition() {
    return shadowPositionWorld.sub(lightPosition(this.light))
      .add(normalWorld.mul(shadowValue(this.shadow,"normalBias")));
  }
  setupShadowCoord(builder,position) { return position; }
  setupShadowFilter(builder,{filterFn,depthTexture,shadowCoord:p,shadow}) {
    const near=shadowValue(shadow.camera,"near"),far=shadowValue(shadow.camera,"far");
    const z=majorAxis(p), distance=p.length().max(1e-7);
    const dp=projectedPointDepth(shadow,distance)(z.div(distance));
    const params={depthTexture,shadow,dp,bd3D:p.div(distance),distance};
    const value=filterFn.isFn ? filterFn(params) : filterFn(params,builder);
    return z.greaterThanEqual(near).and(z.lessThanEqual(far)).select(value,float(1));
  }
}
export const pointShadow=(...args)=>new PointShadowNode(...args);

import {
  Node, reference, renderGroup, texture, cubeTexture, vec3, step,
  viewZToLogarithmicDepth,
} from "./tsl-core.js";
import { vogelDiskSample, interleavedGradientNoise } from "./tsl-math.js";
import { screenCoordinate } from "./tsl-screen.js";

export const shadowValue=(shadow,field,type="float")=>
  reference(field,type,shadow).setGroup(renderGroup);
const phase=interleavedGradientNoise(screenCoordinate.xy).mul(2*Math.PI);
const reversed=new Node("bool",[],s=>s.renderer?.reversedDepthBuffer ? "true" : "false",true);
const sumFive=sample=>{
  let value=sample(vogelDiskSample(0,5,phase));
  for (let i=1;i<5;i++) value=value.add(sample(vogelDiskSample(i,5,phase)));
  return value.mul(.2);
};
function source(depthTexture,layer) {
  const map=depthTexture.isTextureNode ? depthTexture : texture(depthTexture);
  return layer==null ? map : map.depth(layer);
}
export function BasicShadowFilter({depthTexture,shadowCoord,depthLayer}) {
  return source(depthTexture,depthLayer).sample(shadowCoord.xy).compare(shadowCoord.z);
}
export function PCFShadowFilter({depthTexture,shadowCoord,depthLayer,shadow}) {
  const map=source(depthTexture,depthLayer);
  const spread=shadowValue(shadow,"radius").div(shadowValue(shadow,"mapSize","vec2"));
  return sumFive(offset=>map.sample(shadowCoord.xy.add(offset.mul(spread))).compare(shadowCoord.z));
}
export function VSMShadowFilter({depthTexture,shadowCoord,depthLayer}) {
  const moments=source(depthTexture,depthLayer).sample(shadowCoord.xy).rg;
  const variance=moments.y.pow2().max(1e-7);
  const delta=shadowCoord.z.sub(moments.x);
  const probability=variance.div(variance.add(delta.pow2()));
  const hard=reversed.select(step(moments.x,shadowCoord.z),step(shadowCoord.z,moments.x));
  return hard.max(probability.sub(.3).div(.65).clamp());
}
export function BasicPointShadowFilter({depthTexture,bd3D,dp}) {
  return depthTexture.sampleShadow ? depthTexture.sampleShadow(bd3D,dp) :
    cubeTexture(depthTexture,bd3D).compare(dp);
}

// The projected Z of a cubemap texel depends on its major axis. Recompute
// that axis per sample, including samples crossing a face boundary.
export const majorAxis=v=>v.x.abs().max(v.y.abs()).max(v.z.abs());
export function projectedPointDepth(shadow,distance) {
  const near=shadowValue(shadow.camera,"near"),far=shadowValue(shadow.camera,"far");
  const bias=shadow.biasNode ?? shadowValue(shadow,"bias");
  const log=new Node("bool",[],s=>s.renderer?.capabilities?.logarithmicDepthBuffer ? "true" : "false",true);
  return axis=>{
    const z=axis.mul(distance).max(1e-7);
    const p=far.mul(z.sub(near)).div(z.mul(far.sub(near))).add(bias);
    return log.select(viewZToLogarithmicDepth(z.negate(),near,far).add(bias),reversed.select(p.oneMinus(),p));
  };
}
export function PointShadowFilter({depthTexture,bd3D,distance,shadow}) {
  const axis=bd3D.x.abs().greaterThan(bd3D.z.abs()).select(vec3(0,1,0),vec3(1,0,0));
  const tangent=bd3D.cross(axis).normalize(), bitangent=bd3D.cross(tangent);
  const radius=shadowValue(shadow,"radius").div(shadowValue(shadow,"mapSize","vec2").x);
  const depth=projectedPointDepth(shadow,distance);
  const map=depthTexture.sampleShadow || depthTexture.isTextureNode ? depthTexture : cubeTexture(depthTexture);
  return sumFive(disk=>{
    const dir=bd3D.add(tangent.mul(disk.x).add(bitangent.mul(disk.y)).mul(radius));
    const dp=depth(majorAxis(dir));
    return map.sampleShadow ? map.sampleShadow(dir,dp) : map.sample(dir).compare(dp);
  });
}

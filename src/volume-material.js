import { BackSide, NodeMaterial } from "./core.js";
import {
  If, Loop, uniform, float, vec3, vec4, cameraPosition, cameraViewMatrix,
  cameraNear, cameraFar, modelRadius, positionWorld, viewZToPerspectiveDepth,
} from "./tsl-core.js";
import { linearDepth } from "./tsl-screen.js";
import { LightingModel } from "./tsl-light-graph.js";
import { LTC_Evaluate_Volume } from "./tsl-lighting.js";

// Integrate direct scattering and self-emission along the camera ray. Each
// sample uses the normal light-node machinery (including maps and shadows)
// with the light vector evaluated at the sample instead of the box surface.
class VolumeLighting extends LightingModel {
  start(builder) {
    const {material,context}=builder;
    const outside=cameraPosition.sub(positionWorld).length().greaterThan(modelRadius.mul(2)).toVar();
    const start=outside.select(cameraPosition,positionWorld).toVar();
    const end=outside.select(positionWorld,cameraPosition);
    const steps=uniform(25,"int").onRenderUpdate(frame=>frame.material.steps);
    const segment=end.sub(start);
    const step=segment.length().div(float(steps).max(1)).toVar();
    const dir=segment.normalize().toVar();
    const distance=step.mul(material.offsetNode ?? 0).toVar();
    const visibility=vec3(1).toVar();
    const limit=material.depthNode ? linearDepth(material.depthNode).toVar() : null;
    this.result=vec3(0).toVar();
    Loop(steps,()=>{
      const positionRay=start.add(dir.mul(distance)).toVar();
      const eye=cameraViewMatrix.mul(vec4(positionRay,1)).xyz.toVar();
      context.positionWorld=context.shadowPositionWorld=positionRay;
      context.positionView=eye;
      this.visible=limit?.greaterThanEqual(linearDepth(viewZToPerspectiveDepth(eye.z,cameraNear,cameraFar)));
      this.density=vec3(0).toVar();
      const tint=material.scatteringNode?.({positionRay});
      const glow=material.scatteringEmissiveNode?.({positionRay});
      super.start(builder);
      const extinction=this.density.mul(tint ?? 1,.01).toVar();
      const emission=glow ? extinction.add(vec3(glow).mul(.01)) : extinction;
      const transmittance=extinction.mul(step).negate().exp().toVar();
      const radiance=emission.mul(step).toVar();
      If(outside,()=>{
        this.result.addAssign(visibility.mul(radiance));
      }).Else(()=>{
        this.result.assign(this.result.mul(transmittance).add(radiance));
      });
      visibility.mulAssign(transmittance);
      distance.addAssign(step);
    });
  }
  scatter(value) {
    this.density.addAssign(this.visible ? this.visible.select(value,vec3(0)) : value);
  }
  direct({lightNode,lightColor},builder) {
    if (!lightNode.isAnalyticLightNode || lightNode.light.distance==null) return;
    const shadow=builder.object?.receiveShadow && builder.renderer.shadowMap.enabled && lightNode.shadowNode;
    this.scatter(shadow ? lightColor.xyz.mul(shadow) : lightColor.xyz);
  }
  directRectArea({lightPosition,lightColor,halfWidth,halfHeight},{context}) {
    const left=lightPosition.sub(halfWidth), right=lightPosition.add(halfWidth);
    const angle=LTC_Evaluate_Volume({P:context.positionView,
      p0:right.sub(halfHeight),p1:left.sub(halfHeight),p2:left.add(halfHeight),p3:right.add(halfHeight)});
    this.scatter(lightColor.xyz.mul(angle).pow(1.5));
  }
  finish({context}) { context.outgoingLight.assign(this.result); }
}

export class VolumeNodeMaterial extends NodeMaterial {
  type="VolumeNodeMaterial";
  isVolumeNodeMaterial=true;
  constructor(options={}) {
    super({steps:25,offsetNode:null,scatteringNode:null,scatteringEmissiveNode:null,
      lights:true,transparent:true,side:BackSide,depthTest:false,depthWrite:false,...options});
  }
  setupLightingModel() { return new VolumeLighting(); }
}

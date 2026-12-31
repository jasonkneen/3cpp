import {
  roughness, normalView, normalWorld, positionViewDirection, cameraWorldMatrix, mix, float,
} from "./tsl-core.js";
import { context } from "./tsl-flow.js";
import { LightingNode } from "./tsl-light-sources.js";
import { CubeMapNode, pmremTexture } from "./tsl-environment.js";
import {
  materialEnvRotation, materialEnvIntensity, clearcoatNormalView, clearcoatRoughness,
  bentNormalView, retroreflectivity,
} from "./tsl-material.js";

export class BasicEnvironmentNode extends LightingNode {
  static get type() { return "BasicEnvironmentNode"; }
  constructor(envNode=null) {
    super();
    this.envNode=envNode;
  }
  setup(builder) {
    const source=this.envNode;
    const map=source.isTextureNode || source.isMaterialReferenceNode ? new CubeMapNode(source) : source;
    builder.context.environment=context(map,{
      getUV:node=>materialEnvRotation.mul(node.defaultUV ? node.getDefaultUV() : node.uvNode).xyz,
      forceUVContext:true,
    });
  }
}

// Filtering, face orientation and source lifetime are shared with pmremTexture.
// Each lobe gets an isolated sample so a cached specular lookup cannot be
// reused accidentally for irradiance or the coating.
export class EnvironmentNode extends LightingNode {
  static get type() { return "EnvironmentNode"; }
  constructor(envNode=null) {
    super();
    this.envNode=envNode;
    this._pmremNode=null;
    this.updateBeforeType="render";
  }
  _getEnvTexture(frame) {
    const source=this.envNode;
    if (source.isMaterialReferenceNode) return frame.material?.[source.property];
    return source.value;
  }
  updateBefore(frame) {
    if (!this._pmremNode) return;
    const texture=this._getEnvTexture(frame);
    if (texture!==this._pmremNode.value) this._pmremNode.value=texture;
  }
  setup(builder) {
    const c=builder.context, model=c.lightingModel;
    let source=this.envNode;
    if (source.isTextureNode || source.isMaterialReferenceNode) {
      // Resolve live texture references before the probe's render pass.
      (builder.link.passes ??= new Set()).add(this);
      source=this._pmremNode ??= pmremTexture(this._getEnvTexture(builder));
    }
    const read=(direction,width)=>context(source,{
      getUV:()=>direction,getTextureLevel:()=>width,
    }).rgb.mul(materialEnvIntensity);
    const reflect=(normal,width,retro=false)=>{
      const ray=retro ? positionViewDirection : positionViewDirection.negate().reflect(normal);
      return read(cameraWorldMatrix.transformDirection(mix(ray,normal,width.pow4())),width);
    };
    c.hasEnvironment=true;
    const width=model.width ?? roughness;
    const n=model.anisotropy ? bentNormalView : normalView;
    const radiance=reflect(n,width);
    c.radiance.addAssign(model.retroreflection ?
      mix(radiance,reflect(n,width,true),retroreflectivity.clamp()) : radiance);
    c.iblIrradiance.addAssign(read(normalWorld,float(1)).mul(Math.PI));
    if (model.clearcoatRadiance)
      model.clearcoatRadiance.addAssign(reflect(clearcoatNormalView,model.coatWidth ?? clearcoatRoughness));
  }
  dispose() {
    this._pmremNode?.dispose();
    super.dispose();
  }
}

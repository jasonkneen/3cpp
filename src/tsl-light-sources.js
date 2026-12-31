import { Color, Vector3 } from "./math.js";
import {
  Node, uniform, uniformArray, normalWorld, positionView, renderGroup, mix,
  smoothstep,
} from "./tsl-core.js";
import { directPointLight, getShIrradianceAt } from "./tsl-lighting.js";
import { lightPosition, lightViewPosition, lightTargetDirection } from "./tsl-objects.js";

export class LightingNode extends Node {
  static get type() { return "LightingNode"; }
  constructor() {
    super("vec3",[],s=>{
      const result=this.setup(s);
      return result?.isNode ? result.build(s,"vec3") : "vec3(0.)";
    },true);
    this.isLightingNode=true;
  }
  isCacheable() { return false; }
}

export class AONode extends LightingNode {
  static get type() { return "AONode"; }
  constructor(aoNode=null) { super(); this.aoNode=aoNode; }
  setup({context}) { context.ambientOcclusion.mulAssign(this.aoNode); }
}
export class IrradianceNode extends LightingNode {
  static get type() { return "IrradianceNode"; }
  constructor(node) { super(); this.node=node; }
  setup({context}) { context.irradiance.addAssign(this.node); }
}
export class BasicLightMapNode extends LightingNode {
  static get type() { return "BasicLightMapNode"; }
  constructor(lightMapNode=null) { super(); this.lightMapNode=lightMapNode; }
  setup({context}) { context.irradianceLightMap=this.lightMapNode.mul(1/Math.PI); }
}

const parameter=value=>uniform(value).setGroup(renderGroup);
export class AnalyticLightNode extends LightingNode {
  static get type() { return "AnalyticLightNode"; }
  constructor(light=null) {
    super();
    this.light=light;
    this.isAnalyticLightNode=true;
    this.color=new Color();
    this.colorNode=light?.colorNode ?? parameter(this.color);
    this.baseColorNode=this.shadowNode=this.shadowColorNode=null;
    this.updateType="frame";
    if (light?.shadow) {
      this._release=()=>this.disposeShadow();
      light.addEventListener("dispose",this._release);
    }
  }
  getHash() { return this.light?.uuid ?? super.getHash(); }
  getLightVector(builder) {
    return lightViewPosition(this.light).sub(builder.context.positionView ?? positionView);
  }
  update() {
    this.color.copy(this.light.color).multiplyScalar(this.light.intensity);
  }
  setup(builder) {
    const lights=builder.lightsNode;
    const data=this.setupDirect?.(builder);
    if (data) lights.setupDirectLight(builder,this,data);
    const panel=this.setupDirectRectArea?.(builder);
    if (panel) lights.setupDirectRectAreaLight(builder,this,panel);
  }
  disposeShadow() {
    if (!this.shadowNode) return;
    this.shadowNode.dispose();
    this.colorNode=this.baseColorNode;
    this.shadowNode=this.shadowColorNode=this.baseColorNode=null;
    this.needsUpdate=true;
  }
  dispose() {
    if (this._release) this.light.removeEventListener("dispose",this._release);
    this.disposeShadow();
    super.dispose();
  }
}

export class AmbientLightNode extends AnalyticLightNode {
  static get type() { return "AmbientLightNode"; }
  setup({context}) { context.irradiance.addAssign(this.colorNode); }
}
export class DirectionalLightNode extends AnalyticLightNode {
  static get type() { return "DirectionalLightNode"; }
  setupDirect() { return {lightDirection:lightTargetDirection(this.light),lightColor:this.colorNode}; }
}
export class HemisphereLightNode extends AnalyticLightNode {
  static get type() { return "HemisphereLightNode"; }
  constructor(light=null) {
    super(light);
    this.lightPositionNode=light ? lightPosition(light) : parameter(new Vector3());
    this.lightDirectionNode=this.lightPositionNode.normalize();
    this.groundColorNode=parameter(new Color());
  }
  update(frame) {
    super.update(frame);
    this.groundColorNode.value.copy(this.light.groundColor).multiplyScalar(this.light.intensity);
  }
  setup({context}) {
    const weight=normalWorld.dot(this.lightDirectionNode).mul(.5).add(.5);
    context.irradiance.addAssign(mix(this.groundColorNode,this.colorNode,weight));
  }
}

export class LightProbeNode extends AnalyticLightNode {
  static get type() { return "LightProbeNode"; }
  constructor(light=null) {
    super(light);
    this.lightProbe=uniformArray(Array.from({length:9},()=>new Vector3()),"vec3").setGroup(renderGroup);
  }
  update(frame) {
    super.update(frame);
    const {sh,intensity}=this.light;
    this.lightProbe.array.forEach((v,i)=>v.copy(sh.coefficients[i]).multiplyScalar(intensity));
  }
  setup({context}) { context.irradiance.addAssign(getShIrradianceAt(normalWorld,this.lightProbe)); }
}

export class PointLightNode extends AnalyticLightNode {
  static get type() { return "PointLightNode"; }
  constructor(light=null) {
    super(light);
    this.cutoffDistanceNode=parameter(0);
    this.decayExponentNode=parameter(0);
  }
  update(frame) {
    super.update(frame);
    this.cutoffDistanceNode.value=this.light.distance;
    this.decayExponentNode.value=this.light.decay;
  }
  setupDirect(builder) {
    return directPointLight({color:this.colorNode,lightVector:this.getLightVector(builder),
      cutoffDistance:this.cutoffDistanceNode,decayExponent:this.decayExponentNode});
  }
}
export class SpotLightNode extends PointLightNode {
  static get type() { return "SpotLightNode"; }
  constructor(light=null) {
    super(light);
    this.coneCosNode=parameter(0);
    this.penumbraCosNode=parameter(0);
  }
  update(frame) {
    super.update(frame);
    const {angle,penumbra}=this.light;
    this.coneCosNode.value=Math.cos(angle);
    this.penumbraCosNode.value=Math.cos(angle*(1-penumbra));
  }
  getSpotAttenuation(builder,cosine) {
    return smoothstep(this.coneCosNode,this.penumbraCosNode.max(this.coneCosNode.add(1e-7)),cosine);
  }
  setupDirect(builder) {
    const {lightDirection,lightColor}=super.setupDirect(builder);
    const angle=lightDirection.dot(lightTargetDirection(this.light));
    return {lightDirection,lightColor:lightColor.mul(this.getSpotAttenuation(builder,angle))};
  }
}

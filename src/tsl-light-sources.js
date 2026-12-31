import { Color, Vector3 } from "./math.js";
import {
  Node, nodeObject, uniform, uniformArray, normalWorld, positionView, renderGroup, mix,
  smoothstep, vec2, vec4, positionWorld, texture, remap,
} from "./tsl-core.js";
import { shadow } from "./tsl-shadow.js";
import { pointShadow } from "./tsl-point-shadow.js";
import { directPointLight, getShIrradianceAt } from "./tsl-lighting.js";
import { lightPosition, lightViewPosition, lightTargetDirection, lightProjectionUV, lightShadowMatrix } from "./tsl-objects.js";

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
  // Light subclasses contribute either a punctual sample, an area sample,
  // or only indirect irradiance. The base light has no direct contribution.
  setupDirect() { return undefined; }
  setupDirectRectArea() { return undefined; }
  setupShadowNode() { return shadow(this.light); }
  setupShadow(builder) {
    const custom=this.light.shadow.shadowNode;
    if (custom?.isCSMShadowNode) {
      this.colorNode=this.colorNode.mul(new Node("float",[],()=>"shadowVisibility(-vViewPosition,nonPerturbedNormal)"));
      return;
    }
    if (!this.shadowNode || custom!==this._customShadow) {
      this.disposeShadow();
      this._customShadow=custom;
      this.shadowNode=custom!=null ? nodeObject(custom) : this.setupShadowNode();
      this.baseColorNode=this.colorNode;
      this.shadowColorNode=this.baseColorNode.mul(this.shadowNode);
    }
    this.colorNode=builder.context.getShadow?.(this,builder) ?? this.shadowColorNode;
  }
  setup(builder) {
    this.colorNode=this.baseColorNode ?? this.colorNode;
    if (this.light.castShadow && this.light.shadow) {
      if (builder.object?.receiveShadow && builder.renderer.shadowMap.enabled) this.setupShadow(builder);
    } else this.disposeShadow();
    const lights=builder.lightsNode;
    const data=this.setupDirect(builder);
    if (data) lights.setupDirectLight(builder,this,data);
    const panel=this.setupDirectRectArea(builder);
    if (panel) lights.setupDirectRectAreaLight(builder,this,panel);
  }
  disposeShadow() {
    if (!this.shadowNode) return;
    if (this._customShadow==null) this.shadowNode.dispose();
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
  setupShadowNode() { return this.light.isPointLight ? pointShadow(this.light) : super.setupShadowNode(); }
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
    // A spot's colorNode is a projection function, separate from the tint.
    this.colorNode=parameter(this.color);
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
  getLightCoord(builder) {
    const data=builder.getDataFromNode(this);
    return data.projectionUV ??= lightProjectionUV(this.light,builder.context.positionWorld);
  }
  setupDirect(builder) {
    const data=super.setupDirect(builder);
    const angle=data.lightDirection.dot(lightTargetDirection(this.light));
    let color=data.lightColor.mul(this.getSpotAttenuation(builder,angle));
    const {light}=this;
    if (light.colorNode || light.map) {
      const uv=this.getLightCoord(builder);
      const projected=light.colorNode ? light.colorNode(uv) : texture(light.map,uv.xy);
      const inside=uv.mul(2).sub(1).abs().lessThan(1).all();
      color=inside.select(color.mul(projected.rgb),color);
    }
    return {lightDirection:data.lightDirection,lightColor:color};
  }
}

export class IESSpotLightNode extends SpotLightNode {
  static get type() { return "IESSpotLightNode"; }
  constructor(light=null) {
    super(light);
    this._iesTextureNode=null;
  }
  getSpotAttenuation(builder,cosine) {
    const map=this.light.iesMap;
    if (!map?.isTexture) return super.getSpotAttenuation(builder,cosine);
    const profile=this._iesTextureNode=texture(map);
    const offset=this.getLightCoord(builder).xy.sub(.5);
    // Profiles include both angular endpoints. Address texel centers at
    // the poles and shift the periodic azimuth by half a row.
    const halfTexel=vec2(.5).div(vec2(profile.size()));
    const azimuth=remap(offset.y.atan(offset.x),-Math.PI,Math.PI).add(halfTexel.y);
    const tilt=remap(cosine.clamp(-1,1).acos(),0,Math.PI,halfTexel.x,halfTexel.x.oneMinus());
    return profile.sample(vec2(tilt,azimuth)).level(0).r;
  }
  update(frame) {
    super.update(frame);
    if (this._iesTextureNode && this.light.iesMap)
      this._iesTextureNode.value=this.light.iesMap;
  }
}

export class ProjectorLightNode extends SpotLightNode {
  static get type() { return "ProjectorLightNode"; }
  update(frame) {
    super.update(frame);
    this.penumbraCosNode.value=Math.min(this.penumbraCosNode.value,.99999);
    this.light.shadow.aspect=this.light.projectionAspect();
  }
  getSpotAttenuation(builder) {
    const p=lightShadowMatrix(this.light).mul(vec4(builder.context.positionWorld ?? positionWorld,1));
    // Negative signed distance inside the rectangular beam is the nearest
    // edge. Everything beyond that edge contributes zero after clamping.
    const d=p.xy.div(p.w).sub(.5).abs();
    const edge=d.x.max(d.y).mul(2).oneMinus();
    return p.w.greaterThan(0).select(edge.div(this.penumbraCosNode.acos()).clamp(),0);
  }
}

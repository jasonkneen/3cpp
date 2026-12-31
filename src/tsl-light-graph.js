import {
  Node, Fn, vec3, float, mix, normalView, positionViewDirection, diffuseColor, property,
} from "./tsl-core.js";
import { ContextNode } from "./tsl-flow.js";
import { hashArray } from "./tsl-utils.js";
import { BRDF_Lambert, F_Schlick } from "./tsl-lighting.js";
import {
  shininess, specularColor, materialShininess, materialSpecular, materialSpecularStrength, materialReflectivity,
} from "./tsl-material.js";
import { MixOperation, AddOperation } from "./constants.js";

export class LightingContextNode extends ContextNode {
  static get type() { return "LightingContextNode"; }
  constructor(lightsNode,lightingModel=null,materialLightings=[],backdropNode=null,backdropAlphaNode=null) {
    super(lightsNode);
    Object.assign(this,{lightingModel,materialLightings,backdropNode,backdropAlphaNode});
    this.emit=builder=>builder.isolated(this.setup(builder),this.node);
  }
  getContext() {
    const reflectedLight={};
    for (const name of ["directDiffuse","directSpecular","indirectDiffuse","indirectSpecular"])
      reflectedLight[name]=vec3(0).toVar(name);
    return {
      reflectedLight,radiance:vec3(0).toVar(),irradiance:vec3(0).toVar(),iblIrradiance:vec3(0).toVar(),
      ambientOcclusion:float(1).toVar(),materialLightings:this.materialLightings,
      backdrop:this.backdropNode,backdropAlpha:this.backdropAlphaNode,
    };
  }
  setup(builder) {
    const value=this.getContext();
    value.lightingModel=this.lightingModel ?? builder.context.lightingModel;
    return this.value=value;
  }
}
export const lightingContext=(...args)=>new LightingContextNode(...args);

// The built-in render path consumes packed lights in C++. A graph can
// instead supply a specific light list and write its own lighting model.
export class LightingModel {
  start(builder) {
    const lights=builder.lightsNode;
    lights.setupLights(builder,lights.getLightNodes(builder));
    this.indirect(builder);
  }
  finish() {}
  direct() {}
  directRectArea() {}
  indirect() {}
  ambientOcclusion() {}
}
// A shadow catcher masks opacity by the combined direct-light visibility.
// Multiplication keeps a fully occluded light dark even with a lit neighbor.
export class ShadowMaskModel extends LightingModel {
  start(builder) {
    this.visibility=float(1).toVar();
    super.start(builder);
  }
  direct({lightNode},builder) {
    if (lightNode.shadowNode && lightNode.light?.castShadow && builder.object?.receiveShadow &&
        builder.renderer.shadowMap.enabled) this.visibility.mulAssign(lightNode.shadowNode);
  }
  finish({context}) {
    diffuseColor.a.mulAssign(this.visibility.oneMinus());
    context.outgoingLight.assign(diffuseColor.rgb);
  }
}
export class BasicLightingModel extends LightingModel {
  indirect({context}) {
    const {reflectedLight,irradianceLightMap,ambientOcclusion}=context;
    reflectedLight.indirectDiffuse.assign(diffuseColor.rgb.mul(irradianceLightMap ?? 1,ambientOcclusion));
  }
  finish({context,material}) {
    const {environment,outgoingLight}=context;
    if (!environment) return;
    const amount=materialSpecularStrength.mul(materialReflectivity);
    if (material.combine===AddOperation) outgoingLight.addAssign(environment.rgb.mul(amount));
    else outgoingLight.assign(mix(outgoingLight,material.combine===MixOperation ?
      environment.rgb : outgoingLight.mul(environment.rgb),amount));
  }
}
export class PhongLightingModel extends BasicLightingModel {
  constructor(specular=true) { super(); this.specular=specular; }
  direct({lightDirection,lightColor,reflectedLight},builder) {
    const power=normalView.dot(lightDirection).clamp().mul(lightColor);
    reflectedLight.directDiffuse.addAssign(power.mul(BRDF_Lambert({diffuseColor:diffuseColor.rgb})));
    if (!this.specular) return;
    const half=lightDirection.add(positionViewDirection).normalize();
    const {material}=builder;
    const variant=builder.link.surfaceFields?.shininess;
    const exponent=variant ? shininess : float(material.shininessNode ?? materialShininess).max(.0001);
    const d=normalView.dot(half).clamp().pow(exponent).mul(exponent.mul(.5).add(1),.25/Math.PI);
    const f=F_Schlick({f0:variant ? specularColor : material.specularNode ?? materialSpecular,f90:1,dotVH:positionViewDirection.dot(half).clamp()});
    reflectedLight.directSpecular.addAssign(power.mul(f,d,materialSpecularStrength));
  }
  indirect({context}) {
    const {irradiance,reflectedLight,ambientOcclusion}=context;
    reflectedLight.indirectDiffuse.addAssign(irradiance.mul(BRDF_Lambert({diffuseColor:diffuseColor.rgb}),ambientOcclusion));
  }
}

const shadowed=light=>light.castShadow && light.shadow && !light.cascadeGroup &&
  !(light.shadow.shadowNode ?? light.shadowNode)?.isCSMShadowNode;
const projected=light=>light.isProjectorLight || (light.isSpotLight && (light.iesMap || light.map || light.colorNode));
const wrappers=new WeakMap(),identifiers=new WeakMap();
let nextID=1;
function inputID(value) {
  if (value?.id!=null) return value.id;
  if (typeof value!=="function") return -1;
  if (!identifiers.has(value)) identifiers.set(value,nextID++);
  return identifiers.get(value);
}
export class LightsNode extends Node {
  static get type() { return "LightsNode"; }
  constructor() {
    super("vec3",[],s=>s.build(this.setup(s)),true);
    this.totalDiffuseNode=property("vec3","totalDiffuse");
    this.totalSpecularNode=property("vec3","totalSpecular");
    this.outgoingLightNode=property("vec3","outgoingLight");
    this._lights=[];
    this.global=true;
  }
  isCacheable() { return false; }
  get hasLights() { return this._lights.length>0; }
  getLights() { return this._lights; }
  getBuiltinLights() { return this._lights; }
  setLights(lights) {
    this._lights=lights;
    this.requiresNodes=lights.some(projected);
    this.hasShadow=lights.some(shadowed);
    this.hasAreaLight=lights.some(light=>light.isRectAreaLight);
    return this;
  }
  addLight(light) {
    this._lights.push(light);
    if (projected(light)) this.requiresNodes=true;
    if (shadowed(light)) this.hasShadow=true;
    if (light.isRectAreaLight) this.hasAreaLight=true;
  }
  customCacheKey() {
    const keys=[];
    for (const entry of this.getBuiltinLights()) {
      const light=entry.light ?? entry;
      keys.push(entry.id,entry.version ?? 0,light._lightNode?.version ?? 0,+!!light.castShadow,
        inputID(light.map),inputID(light.iesMap),inputID(light.colorNode));
      if (light.castShadow && light.shadow) {
        const {shadowNode,biasNode,filterNode}=light.shadow;
        keys.push(inputID(shadowNode),inputID(biasNode),inputID(filterNode));
      }
    }
    return hashArray(keys);
  }
  getHash(builder) {
    return "lights-"+this.getLightNodes(builder).map(n=>n.getHash()).join(",");
  }
  setupLightsNode(builder) {
    const sources=[...(builder.context.materialLightings ?? []),...this.getBuiltinLights()];
    return sources.sort((a,b)=>a.id-b.id).map(light=>{
      if (light.isNode) return light;
      const Class=light._lightNode;
      if (!Class) throw TypeError("Light has no registered node for "+light.type);
      let node=wrappers.get(light);
      if (!node || node.constructor!==Class) wrappers.set(light,node=new Class(light));
      return node;
    });
  }
  getLightNodes(builder) {
    const data=builder.getDataFromNode(this);
    if (data.sources!==this._lights || data.materialLightings!==builder.context.materialLightings || !data.lightNodes) {
      data.sources=this._lights;
      data.materialLightings=builder.context.materialLightings;
      data.lightNodes=this.setupLightsNode(builder);
    }
    return data.lightNodes;
  }
  setupDirectLight(builder,lightNode,data) {
    const {lightingModel,reflectedLight}=builder.context;
    lightingModel.direct({...data,lightNode,reflectedLight},builder);
  }
  setupDirectRectAreaLight(builder,lightNode,data) {
    const {lightingModel,reflectedLight}=builder.context;
    lightingModel.directRectArea({...data,lightNode,reflectedLight},builder);
  }
  setupLights(builder,nodes) {
    for (const node of nodes) {
      if (node.updateType || node.updateBeforeType || node.updateAfterType) builder.updateNodes.add(node);
      if (node.isLightingNode) node.setup(builder);
      else node.toStack();
    }
    const {lightProbeIrradiance,irradiance}=builder.context;
    if (lightProbeIrradiance) irradiance.addAssign(lightProbeIrradiance);
  }
  setup(builder) {
    const {context}=builder, model=context.lightingModel;
    if (!model) return this.outgoingLightNode;
    const previous=builder.lightsNode;
    builder.lightsNode=this;
    try {
      return Fn(()=>{
        context.outgoingLight=this.outgoingLightNode;
        model.start(builder);
        const {directDiffuse,directSpecular,indirectDiffuse,indirectSpecular}=context.reflectedLight;
        let diffuse=directDiffuse.add(indirectDiffuse);
        if (context.backdrop!=null)
          diffuse=context.backdropAlpha!=null ? mix(diffuse,context.backdrop,context.backdropAlpha) : context.backdrop;
        this.totalDiffuseNode.assign(diffuse);
        this.totalSpecularNode.assign(directSpecular.add(indirectSpecular));
        this.outgoingLightNode.assign(this.totalDiffuseNode.add(this.totalSpecularNode));
        model.finish(builder);
        return this.outgoingLightNode;
      })();
    } finally { builder.lightsNode=previous; }
  }
}
export const lights=(values=[])=>new LightsNode().setLights(values);

export class Lighting {
  constructor() {
    this.enabled=true;
    this._cache=[];
    this._nodes=new WeakMap();
    this._fallback=this.createNode();
    this._tracked=new Set();
    if (typeof FinalizationRegistry!=="undefined" && typeof WeakRef!=="undefined")
      this._cleanup=new FinalizationRegistry(ref=>this._tracked.delete(ref));
  }
  createNode(values=[]) { return lights(values); }
  getNode(scene) {
    if (!scene?.isScene && !scene?.isGroup) return this._fallback;
    let node=this._nodes.get(scene);
    if (!node) {
      this._nodes.set(scene,node=this.createNode());
      if (this._cleanup) {
        const ref=new WeakRef(node);
        this._tracked.add(ref);
        this._cleanup.register(node,ref,ref);
      }
    }
    return node;
  }
  beginRender(scene) { this._cache.push(this.getNode(scene).getLights()); }
  finishRender(scene) { this.getNode(scene).setLights(this._cache.pop()); }
  dispose() {
    for (const ref of this._tracked) {
      this._cleanup.unregister(ref);
      ref.deref()?.dispose();
    }
    this._tracked.clear();
    this._fallback.dispose();
    this._nodes=new WeakMap();
    this._cache.length=0;
  }
}

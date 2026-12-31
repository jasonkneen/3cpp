import { BasicEnvironmentNode, EnvironmentNode } from "./tsl-light-environment.js";
import { depth, screenDPR, viewportSize } from "./tsl-screen.js";
import { rotate } from "./tsl-uv.js";
import { modelViewProjection } from "./tsl-objects.js";
import { cameraNear, cameraFar, cameraProjectionMatrix, modelViewMatrix, positionView,
  positionLocal, positionGeometry, normalViewGeometry, negateOnBackSide, vec2, vec3, uniform, renderGroup, viewZToLogarithmicDepth, viewZToOrthographicDepth,
  Node, materialReference, output, vec4, float, bool, mix, diffuseColor, roughness, metalness } from "./tsl-core.js";
import { premultiplyAlpha } from "./tsl-color.js";
import { PhysicalLightingModel } from "./tsl-physical-light.js";
import { BasicLightingModel, PhongLightingModel, ShadowMaskModel, lightingContext } from "./tsl-light-graph.js";
import { AONode, IrradianceNode, BasicLightMapNode } from "./tsl-light-sources.js";
import { materialAO, ambientOcclusion, materialLightMap, materialPointSize, materialNormal,
  materialClearcoatNormal, materialColor, materialOpacity, materialAlphaTest, materialRoughness,
  materialMetalness, materialIOR, materialSpecularIntensity, materialSpecularColor, materialSpecular,
  materialShininess, shininess, ior, specularColor, specularF90, specularColorBlended,
  clearcoatRoughness, diffuseRoughness } from "./tsl-material.js";
import { getRoughness, diffuseContribution } from "./tsl-lighting.js";
import { clipping, clippingAlpha, hardwareClipping } from "./tsl-clipping.js";
import { NodeMaterialObserver } from "./tsl-observer.js";

// Node materials shade from graphs built with the TSL functions. A slot left
// null falls back to the matching material property.
const nodeSlots = [
  "fragmentNode",
  "mrtNode",
  "vertexNode",
  "geometryNode",
  "outputNode",
  "sizeNode",
  "colorNode",
  "contextNode",
  "aoNode",
  "envNode",
  "lightsNode",
  "backdropNode",
  "backdropAlphaNode",
  "opacityNode",
  "alphaTestNode",
  "depthNode",
  "maskNode",
  "maskShadowNode",
  "castShadowPositionNode",
  "receivedShadowPositionNode",
  "receivedShadowNode",
  "normalNode",
  "clearcoatNormalNode",
  "positionNode",
  "emissiveNode",
  "roughnessNode",
  "diffuseRoughnessNode",
  "metalnessNode",
  "iorNode",
  "clearcoatNode",
  "clearcoatRoughnessNode",
  "transmissionNode",
  "thicknessNode",
  "attenuationDistanceNode",
  "attenuationColorNode",
  "dispersionNode",
  "retroreflectivityNode",
  "sheenNode",
  "sheenRoughnessNode",
  "specularIntensityNode",
  "specularColorNode",
  "anisotropyNode",
  "iridescenceNode",
  "iridescenceIORNode",
  "iridescenceThicknessNode",
];
const surfaceEmission=new Node("vec3",[],()=>"totalEmissiveRadiance",true);
const baseHooks=Symbol("base node material hooks");
export function overridesHook(material,name) {
  const source=material.nodeMaterial ?? material;
  return typeof source[name]==="function" && source[name]!==source[baseHooks]?.[name];
}
export const withNodes = (Base) =>
  class Nodes extends Base {
    get [baseHooks]() { return Nodes.prototype; }
    isNodeMaterial = true;
    constructor(opts) {
      super(opts);
      this.lights ??= this.type==="MeshBasicMaterial" || !!(this.isMeshPhongMaterial ||
        this.isMeshLambertMaterial || this.isMeshStandardMaterial || this.isMeshToonMaterial || this.isShadowMaterial);
      for (const key of nodeSlots) this[key] ??= null;
    }
    setDefaultValues(source) {
      for (const key in source) {
        if (this[key]!==undefined) continue;
        const value=source[key];
        this[key]=value?.clone ? value.clone() : value;
      }
      // Inherit material accessors such as physical attenuation or layers
      // without overwriting an override on the node material subclass.
      const proto=Object.getPrototypeOf(this);
      for (const [key,descriptor] of Object.entries(Object.getOwnPropertyDescriptors(Object.getPrototypeOf(source)))) {
        if (descriptor.get && !(key in proto)) Object.defineProperty(proto,key,descriptor);
      }
    }
    setupPosition() {
      // The vertex template has already applied morphs, skinning,
      // displacement, batching and the instance transform to positionLocal.
      if (this.positionNode!=null) positionLocal.assign(vec3(this.positionNode));
      return positionLocal;
    }
    setupPositionView() { return modelViewMatrix.mul(vec4(positionLocal,1)).xyz; }
    setupModelViewProjection() { return cameraProjectionMatrix.mul(vec4(positionView,1)); }
    setupVertex(builder) {
      this.setupPosition(builder);
      return modelViewProjection;
    }
    setupDiffuseColor(builder) {
      if (builder.context.inputDiffuse) {
        // The draw template has already combined textures, vertex, morph
        // and instance colors and applied the configured alpha operation.
        builder.context.baseDiffuse=true;
        diffuseColor.assign(builder.context.inputDiffuse);
        return;
      }
      if (this.maskNode!=null) bool(this.maskNode).not().discard();
      diffuseColor.assign(vec4(this.colorNode ?? materialColor));
      diffuseColor.a.mulAssign(float(this.opacityNode ?? materialOpacity));
      if (this.alphaTestNode!=null || this.alphaTest>0)
        diffuseColor.a.lessThanEqual(this.alphaTestNode ?? materialAlphaTest).discard();
      if (builder.isOpaque()) diffuseColor.a.assign(1);
    }
    setupSpecular() {
      if (this.isMeshPhysicalMaterial) {
        const tint=vec3(this.specularColorNode ?? materialSpecularColor);
        const intensity=float(this.specularIntensityNode ?? materialSpecularIntensity);
        ior.assign(float(this.iorNode ?? materialIOR));
        const reflectance=ior.sub(1).div(ior.add(1)).pow2().mul(tint).min(1);
        specularColor.assign(reflectance.mul(intensity));
        specularF90.assign(mix(intensity,1,metalness));
      } else {
        specularColor.assign(vec3(.04));
        specularF90.assign(1);
      }
      specularColorBlended.assign(mix(specularColor,diffuseColor.rgb,metalness));
    }
    setupVariants(builder) {
      const template=builder?.context.inputDiffuse;
      if (this.isMeshPhongMaterial) {
        const value=template ? shininess : float(this.shininessNode ?? materialShininess);
        shininess.assign(value.max(.0001));
        if (!template) specularColor.assign(vec3(this.specularNode ?? materialSpecular));
      } else if (this.isMeshStandardMaterial) {
        if (!template) metalness.assign(float(this.metalnessNode ?? materialMetalness));
        const value=template ? roughness : this.roughnessNode ?? materialRoughness;
        roughness.assign(getRoughness({roughness:value}));
        this.setupSpecular(builder);
        diffuseContribution.assign(diffuseColor.rgb.mul(metalness.oneMinus()));
        if (this.useClearcoat) clearcoatRoughness.assign(getRoughness({roughness:clearcoatRoughness}));
        if (this.useDiffuseRoughness) diffuseRoughness.assign(diffuseRoughness.clamp());
      }
    }
    setupOutgoingLight() {
      return this.lights!==false && !this.isMeshBasicMaterial ? vec3(0) : diffuseColor.rgb;
    }
    setupNormal() {
      if (this.isMeshBasicNodeMaterial) return negateOnBackSide(normalViewGeometry);
      return this.normalNode!=null ? vec3(this.normalNode) : materialNormal;
    }
    setupClearcoatNormal() {
      return this.clearcoatNormalNode!=null ? vec3(this.clearcoatNormalNode) : materialClearcoatNormal;
    }
    setupDepth(builder) {
      const {renderer,camera}=builder;
      let value=this.depthNode ?? renderer.getMRT()?.get("depth");
      if (value==null && renderer.capabilities?.logarithmicDepthBuffer) {
        const convert=camera?.isOrthographicCamera ? viewZToOrthographicDepth : viewZToLogarithmicDepth;
        value=convert(positionView.z,cameraNear,cameraFar);
      }
      if (value!=null) depth.assign(value).toStack();
    }
    setupFog(builder,color) {
      if (!builder.fogNode) return color;
      if (color!==output) output.assign(color);
      return vec4(builder.fogNode);
    }
    setupPremultipliedAlpha(builder,color) { return premultiplyAlpha(color); }
    setupOutput(builder,color) {
      if (this.fog) color=this.setupFog(builder,color);
      if (this.premultipliedAlpha) color=this.setupPremultipliedAlpha(builder,color);
      return color;
    }
    setupLightingModel() {
      if (this.isShadowMaterial) return new ShadowMaskModel();
      if (this.isMeshStandardMaterial) {
        const uses=name=>this[name]>0 || this[name+"Node"]!=null;
        return new PhysicalLightingModel(...["clearcoat","sheen","iridescence","anisotropy",
          "transmission","dispersion","retroreflectivity","diffuseRoughness"].map(uses));
      }
      if (this.isMeshBasicMaterial) return new BasicLightingModel();
      if (this.isMeshLambertMaterial || this.isMeshPhongMaterial) return new PhongLightingModel(!!this.isMeshPhongMaterial);
      return null;
    }
    setupEnvironment(builder) {
      const env=this.envNode ?? (this.envMap ?
        materialReference("envMap",this.envMap.isCubeTexture ? "cubeTexture" : "texture") :
        this.isMeshStandardMaterial ? builder.environmentNode : null);
      return !env ? null : this.isMeshStandardMaterial ? new EnvironmentNode(env) : new BasicEnvironmentNode(env);
    }
    setupLightMap() {
      if (!this.lightMap) return null;
      return this.isMeshBasicMaterial ?
        new BasicLightMapNode(materialLightMap) : new IrradianceNode(materialLightMap);
    }
    setupMaterialLightings(builder) {
      const layers=[this.setupEnvironment(builder),this.setupLightMap(builder)].filter(Boolean);
      if (this.aoNode!=null || this.aoMap || builder.context.getAO) layers.push(new AONode(ambientOcclusion));
      const gi=builder.context.getGI?.(null,builder);
      if (gi) layers.push(new IrradianceNode(gi));
      return layers;
    }
    setupLighting(builder) {
      const sceneLight=this.lights!==false && builder.renderer?.lighting?.enabled!==false;
      const lights=this.lightsNode ?? (sceneLight ? builder.lightsNode : null);
      const layers=sceneLight ? this.setupMaterialLightings(builder) : [];
      let value=this.setupOutgoingLight(builder);
      if (lights && (lights.getScope().hasLights || layers.length || this.isShadowMaterial || this.isVolumeNodeMaterial)) {
        value=lightingContext(lights,this.setupLightingModel(builder),layers,this.backdropNode,this.backdropAlphaNode);
      } else if (this.backdropNode!=null) {
        value=this.backdropAlphaNode==null ? vec3(this.backdropNode) :
          mix(value,vec3(this.backdropNode),this.backdropAlphaNode);
      }
      // Emission is part of the lighting result, so subclass adjustments
      // to super.setupLighting() affect it along with reflected light.
      return value.add(surfaceEmission);
    }
    setupAmbientOcclusion(builder) {
      const ao=this.aoNode ?? (builder.material?.aoMap ? materialAO : null);
      const {getAO}=builder.context;
      builder.context.ambientOcclusion=getAO ? getAO(ao,builder) : ao;
    }
    setupClipping(builder) {
      const clip=builder.clippingContext;
      if (!clip || !(clip.unionPlanes.length || clip.intersectionPlanes.length)) return null;
      if (this.alphaToCoverage && builder.renderer.currentSamples>1) return clippingAlpha();
      builder.stack.addToStack(clipping());
      return null;
    }
    setupHardwareClipping(builder) {
      const n=builder.clippingContext?.unionPlanes.length ?? 0;
      builder.hardwareClipping=n>0 && n<=8 && builder.isAvailable("clipDistance");
      if (builder.hardwareClipping) builder.stack.addToStack(hardwareClipping());
    }
    setupObserver(builder) { return new NodeMaterialObserver(builder); }
    build(builder) { return this.setup(builder); }
    setup(builder) {
      // Compile only inputs for the current shader stage. The draw pipeline
      // also supplies template assignments and MRT output locations.
      const outputs={};
      const vertex=["positionNode","vertexNode","sizeNode","scaleNode","rotationNode","dashScaleNode"];
      for (const key of Object.keys(this)) {
        if (!key.endsWith("Node") || !this[key]?.isNode || this[key].isOutputStructNode ||
            vertex.includes(key)!==(builder.shaderStage==="vertex")) continue;
        outputs[key]=builder.build(this[key]);
      }
      return outputs;
    }
  };

// Sprites use a pair of triangles, allowing the GPU to expand and rotate
// the corners in screen space, including for instanced positions.
const halfHeight=uniform(1).setGroup(renderGroup).onRenderUpdate(({renderer})=>renderer.height*.5);
export const withPointNodes=Base=>class extends withNodes(Base) {
  constructor(options) { super({rotationNode:null,scaleNode:null,...options}); }
  setupVertex(builder) {
    return builder.object?.isPoints ? super.setupVertex(builder) : this.setupVertexSprite(builder);
  }
  setupVertexSprite(builder) {
    const projected=super.setupVertex(builder);
    let size=vec2(this.sizeNode ?? materialPointSize).mul(screenDPR);
    if (!builder.camera?.isOrthographicCamera && this.sizeAttenuation)
      size=size.mul(halfHeight.div(positionView.z.negate()));
    if (this.scaleNode!=null) size=size.mul(vec2(this.scaleNode));
    let corner=positionGeometry.xy;
    if (this.rotationNode!=null) corner=rotate(corner,this.rotationNode);
    const offset=corner.mul(size).mul(2).div(viewportSize).mul(projected.w);
    return projected.add(vec4(offset,0,0));
  }
};

// Projected lights can also illuminate classic materials. Share the same
// lighting methods without copying material values or changing the prototype
// of the caller's object. This adapter only lives during shader compilation.
const {setupLighting,setupLightingModel,setupEnvironment,setupLightMap,setupMaterialLightings,setupOutgoingLight}=
  withNodes(class {}).prototype;
export function lightingSurface(material) {
  if (material.isNodeMaterial) return material.nodeMaterial ?? material;
  return Object.assign(Object.create(material),{
    setupLighting,setupLightingModel,setupEnvironment,setupLightMap,setupMaterialLightings,setupOutgoingLight,
  });
}

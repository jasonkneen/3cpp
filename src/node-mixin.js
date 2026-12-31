import { materialAO } from "./tsl-material.js";
import { clipping, clippingAlpha, hardwareClipping } from "./tsl-clipping.js";
import { NodeMaterialObserver } from "./tsl-observer.js";

// Node materials shade from graphs built with the TSL functions. A slot left
// null falls back to the matching material property.
const nodeSlots = [
  "fragmentNode",
  "mrtNode",
  "vertexNode",
  "outputNode",
  "sizeNode",
  "colorNode",
  "contextNode",
  "aoNode",
  "opacityNode",
  "alphaTestNode",
  "depthNode",
  "maskNode",
  "maskShadowNode",
  "castShadowPositionNode",
  "normalNode",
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
  "sheenNode",
  "sheenRoughnessNode",
  "specularIntensityNode",
  "specularColorNode",
  "anisotropyNode",
  "iridescenceNode",
  "iridescenceIORNode",
  "iridescenceThicknessNode",
];
export const withNodes = (Base) =>
  class extends Base {
    isNodeMaterial = true;
    constructor(opts) {
      super(opts);
      for (const key of nodeSlots) this[key] ??= null;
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

import { Node, cubeTexture, float, uniform, roughness } from "./tsl-core.js";
import { materialEnvRotation, reflectVector } from "./tsl-material.js";
import { CubeTexture, LinearFilter } from "./render-target.js";
import { CubeRefractionMapping, EquirectangularRefractionMapping } from "./constants.js";

function placeholder() {
  // A texture with no image yet still needs a complete cubemap binding.
  const face={width:1,height:1,data:new Uint8Array([0,0,0,255])};
  const empty=new CubeTexture(Array(6).fill(face));
  empty.minFilter=LinearFilter;
  return empty;
}

export class PMREMNode extends Node {
  static get type() { return "PMREMNode"; }
  constructor(value,uvNode=null,levelNode=null) {
    super("vec3",[],s=>s.build(this.setup(s)),true);
    this.value=value;
    this.uvNode=uvNode;
    this.levelNode=levelNode;
    this.updateBeforeType="render";
    this._empty=placeholder();
    this._texture=cubeTexture(this._empty);
    this._texture.renderedCube=true;
    this._texture.passNode=this;
    this._maxLod=uniform(0);
    this._size=uniform(0);
  }
  get value() { return this._value; }
  set value(value) { this._value=value; this._pmrem=null; }
  updateFromTexture(texture) {
    const mips=texture.isCompressedCubeTexture ? texture.image[0].mipmaps : texture.mipmaps;
    this._texture.value=texture;
    this._maxLod.value=Math.max(0,(mips?.length ?? 1)-1);
    this._size.value=mips?.[0]?.width ?? texture.image?.[0]?.width ?? 0;
  }
  updateBefore({renderer}) {
    this._pmrem=this.value?.isPMREMTexture ? this.value : renderer._environmentCube(this.value,true);
    this.updateFromTexture(this._pmrem ?? this._empty);
  }
  setup(builder) {
    const {context}=builder;
    const direction=this.uvNode ?? context.getUV?.(this,builder) ?? reflectVector;
    const r=float(this.levelNode ?? context.getTextureLevel?.(this) ?? roughness).clamp();
    return this._texture.sample(materialEnvRotation.mul(direction))
      .level(this._maxLod.mul(r).mul(float(2).sub(r))).rgb;
  }
  dispose() {
    this._empty.dispose();
    this._pmrem=null;
    super.dispose();
  }
}
export const pmremTexture=(...args)=>new PMREMNode(...args);

export class CubeMapNode extends Node {
  static get type() { return "CubeMapNode"; }
  constructor(envNode) {
    super("vec3",[],s=>s.build(this.setup(s).rgb),true);
    this.envNode=envNode;
    this._defaultTexture=placeholder();
    this._cubeTextureNode=cubeTexture(this._defaultTexture);
    this._cubeTextureNode.renderedCube=true;
    this._cubeTextureNode.passNode=this;
    this.updateBeforeType="render";
  }
  _source(material) {
    const env=this.envNode;
    return env.isMaterialReferenceNode ? material[env.property] : env.value ?? env;
  }
  updateBefore({renderer,material}) {
    this._cubeTexture=renderer._environmentCube(this._source(material),false);
    this._cubeTextureNode.value=this._cubeTexture ?? this._defaultTexture;
  }
  setup(builder) {
    const source=this._source(builder.material);
    if (source.isCubeTexture) return this.envNode.isCubeTextureNode ? this.envNode : cubeTexture(source);
    if (source.mapping===EquirectangularRefractionMapping) this._defaultTexture.mapping=CubeRefractionMapping;
    this._cubeTextureNode.uvNode=this._cubeTextureNode.getDefaultUV();
    return this._cubeTextureNode;
  }
  dispose() {
    this._defaultTexture.dispose();
    this._cubeTexture=null;
    super.dispose();
  }
}

import { surfaceProperty } from "./tsl-surface.js";
import {Color, Matrix4, Vector2} from "./math.js";
import { UVMapping } from "./render-target.js";
import {ObjectSpaceNormalMap} from "./constants.js";
import {
  Node, TempNode, uniform, nodeObject, materialReference, texture, bumpMap, float, vec2, vec3,
  normalView, transformNormalToView, TBNViewMatrix, mix, diffuseColor, metalness,
  roughness, positionViewDirection, cameraWorldMatrix, transformDirection, refract,
} from "./tsl-core.js";

export class NormalMapNode extends TempNode {
  constructor(node,scaleNode=null) {
    const sample = nodeObject(node), scale = scaleNode==null ? null : nodeObject(scaleNode);
    super("vec3",[],s=>s.build(this.setup(s)),true);
    Object.assign(this,{node:sample,scaleNode:scale,normalMapType:0,isNormalMapNode:true});
  }
  setup() {
    let local = this.node.xyz.mul(2).sub(1);
    if (this.scaleNode) local = vec3(local.xy.mul(this.scaleNode),local.z);
    return this.normalMapType===ObjectSpaceNormalMap ?
      transformNormalToView(local) : TBNViewMatrix.mul(local).normalize();
  }
}
export const normalMap = (...args)=>new NormalMapNode(...args);

const backgroundMatrix=new Matrix4(), environmentMatrix=new Matrix4();
export const backgroundRotation=uniform(backgroundMatrix,"mat4").onRenderUpdate(({scene})=>{
  const bg=scene?.background;
  return (bg?.isTexture && bg.mapping!==UVMapping) || scene?.backgroundNode?.isNode ?
    backgroundMatrix.makeRotationFromEuler(scene.backgroundRotation).transpose() : backgroundMatrix.identity();
});
export const backgroundIntensity = uniform(1).onRenderUpdate(f=>f.scene?.backgroundIntensity ?? 1);
export const backgroundBlurriness = uniform(0).onRenderUpdate(f=>f.scene?.backgroundBlurriness ?? 0);
export const materialEnvRotation=uniform(environmentMatrix,"mat4").onObjectUpdate(({material,scene})=>{
  const sceneMap=scene?.environment || scene?.environmentNode?.isNode;
  const rotation=sceneMap && !material.envMap ? scene.environmentRotation : material.envMapRotation;
  return rotation ? environmentMatrix.makeRotationFromEuler(rotation).transpose() : environmentMatrix.identity();
});
export const materialEnvIntensity = uniform(1).onObjectUpdate(({material,scene})=>
  material.envMap ? material.envMapIntensity ?? 1 : scene?.environmentIntensity ?? 1);
const anisotropyAxis = new Vector2();
export const materialAnisotropyVector = uniform(anisotropyAxis).onObjectUpdate(({material:m})=>{
  const angle = m.anisotropyRotation ?? 0, amount = m.anisotropy ?? 0;
  return anisotropyAxis.set(Math.cos(angle)*amount,Math.sin(angle)*amount);
});

const scopeTypes = {
  color:"vec3",specular:"vec3",specularColor:"vec3",normal:"vec3",clearcoatNormal:"vec3",
  emissive:"vec3",sheen:"vec3",anisotropy:"vec2",attenuationColor:"vec3",light:"vec3",
};
const defaults = {
  color:new Color(0xffffff),specular:new Color(0x111111),specularColor:new Color(0xffffff),
  emissive:new Color(0),sheenColor:new Color(0),attenuationColor:new Color(0xffffff),
  opacity:1,roughness:1,ior:1.5,iridescenceIOR:1.3,specularIntensity:1,emissiveIntensity:1,
  aoMapIntensity:1,lightMapIntensity:1,shininess:30,sheenRoughness:1,reflectivity:1,
  refractionRatio:.98,dashSize:3,gapSize:1,scale:1,linewidth:1,size:1,attenuationDistance:Infinity,
  clearcoatNormalScale:new Vector2(1,1),normalScale:new Vector2(1,1),bumpScale:1,
};
// Each physical map uses its own channel. Several slots often refer to the
// same packed texture, so cache the graph for each input within this draw.
const channels = {
  color:["map","rgb"],specularStrength:["specularMap","r"],
  specularIntensity:["specularIntensityMap","a"],specularColor:["specularColorMap","rgb"],
  metalness:["metalnessMap","b"],roughness:["roughnessMap","g"],
  diffuseRoughness:["diffuseRoughnessMap","r"],emissive:["emissiveMap","rgb"],
  clearcoat:["clearcoatMap","r"],clearcoatRoughness:["clearcoatRoughnessMap","g"],
  sheen:["sheenColorMap","rgb"],sheenRoughness:["sheenRoughnessMap","a"],
  transmission:["transmissionMap","r"],thickness:["thicknessMap","g"],
};
function read(name,type="float") {
  return uniform(defaults[name] ?? 0,type).onObjectUpdate(({material})=>
    material?.[name] ?? defaults[name] ?? 0);
}
function materialMap(name,value) {
  const t = texture(value);
  t.onObjectUpdate(frame=>{ if (frame.material[name]) t.value=frame.material[name]; });
  return t;
}
export class MaterialNode extends Node {
  static ALPHA_TEST = "alphaTest";
  static COLOR = "color";
  static OPACITY = "opacity";
  static SHININESS = "shininess";
  static SPECULAR = "specular";
  static SPECULAR_STRENGTH = "specularStrength";
  static SPECULAR_INTENSITY = "specularIntensity";
  static SPECULAR_COLOR = "specularColor";
  static REFLECTIVITY = "reflectivity";
  static REFRACTION_RATIO = "refractionRatio";
  static ROUGHNESS = "roughness";
  static DIFFUSE_ROUGHNESS = "diffuseRoughness";
  static METALNESS = "metalness";
  static NORMAL = "normal";
  static CLEARCOAT = "clearcoat";
  static CLEARCOAT_ROUGHNESS = "clearcoatRoughness";
  static CLEARCOAT_NORMAL = "clearcoatNormal";
  static EMISSIVE = "emissive";
  static ROTATION = "rotation";
  static SHEEN = "sheen";
  static SHEEN_ROUGHNESS = "sheenRoughness";
  static ANISOTROPY = "anisotropy";
  static IRIDESCENCE = "iridescence";
  static IRIDESCENCE_IOR = "iridescenceIOR";
  static IRIDESCENCE_THICKNESS = "iridescenceThickness";
  static IOR = "ior";
  static TRANSMISSION = "transmission";
  static THICKNESS = "thickness";
  static ATTENUATION_DISTANCE = "attenuationDistance";
  static ATTENUATION_COLOR = "attenuationColor";
  static LINE_SCALE = "scale";
  static LINE_DASH_SIZE = "dashSize";
  static LINE_GAP_SIZE = "gapSize";
  static LINE_WIDTH = "linewidth";
  static LINE_DASH_OFFSET = "dashOffset";
  static POINT_SIZE = "size";
  static DISPERSION = "dispersion";
  static RETROREFLECTIVITY = "retroreflectivity";
  static LIGHT_MAP = "light";
  static AO = "ao";
  constructor(scope) {
    super(scopeTypes[scope] ?? "float",[],s=>this.setup(s).build(s,this.nodeType),true);
    this.scope=scope;
    this.isMaterialNode=true;
  }
  // A mapped opacity is a vec4 when requested as a vector, but standard
  // scalar opacity inputs use its first component.
  getNodeType(builder) {
    return this.scope==="opacity" && builder?.material?.alphaMap?.isTexture ? "vec4" : this.nodeType;
  }
  build(builder,output) {
    if (output && this.getNodeType(builder)!==this.nodeType && !builder.context.overrideNodes?.get(this))
      return this.setup(builder).build(builder,output);
    return super.build(builder,output);
  }
  getCache(property,type) { return materialReference(property,type); }
  getFloat(property) { return read(property); }
  getColor(property) { return read(property,"vec3"); }
  getTexture(property) { return materialMap(property==="map" ? property : property+"Map"); }
  setup(builder) {
    const name = this.scope, m = builder.material ?? {};
    const bindings = builder.link.materialInputs ??= new Map();
    function bound(key,create) {
      if (!bindings.has(key)) bindings.set(key,create());
      return bindings.get(key);
    }
    const param = (key,t)=>bound(key,()=>read(key,t));
    const map = key=>bound(key,()=>materialMap(key,m[key]));
    if (name==="opacity" && m.alphaMap?.isTexture)
      return bound("mappedOpacity",()=>param("opacity").mul(map("alphaMap")));
    if (name==="ao") return m.aoMap ? map("aoMap").r.sub(1).mul(param("aoMapIntensity")).add(1) : float(1);
    if (name==="light") return m.lightMap ? map("lightMap").rgb.mul(param("lightMapIntensity")) : vec3(0);
    if (name==="iridescenceThickness") {
      const range = bound("iridescenceThicknessRange",()=>uniform([100,400],"vec2")
        .onObjectUpdate(f=>f.material.iridescenceThicknessRange ?? [100,400]));
      return m.iridescenceThicknessMap ? mix(range.x,range.y,map("iridescenceThicknessMap").g) : range.y;
    }
    if (name==="normal" || name==="clearcoatNormal") {
      const key = name+"Map";
      if (m[key]) {
        const n=normalMap(map(key),param(name+"Scale","vec2"));
        n.normalMapType=m.normalMapType ?? 0;
        return n;
      }
      if (name==="normal" && m.bumpMap) return bumpMap(map("bumpMap").r,param("bumpScale"));
      return normalView;
    }
    if (name==="anisotropy") {
      const v = materialAnisotropyVector;
      if (!m.anisotropyMap) return v;
      const texel = map("anisotropyMap");
      const line = texel.rg.mul(2).sub(1).normalize().mul(texel.b);
      return vec2(line.x.mul(v.x).sub(line.y.mul(v.y)),line.y.mul(v.x).add(line.x.mul(v.y)));
    }
    let value;
    if (name==="sheen") value = param("sheenColor","vec3").mul(param("sheen"));
    else if (name==="emissive") value = param("emissive","vec3").mul(param("emissiveIntensity"));
    else if (name==="specularStrength") value = float(1);
    else value = param(name,this.nodeType);
    const channel = channels[name];
    if (channel && m[channel[0]]?.isTexture) value = value.mul(map(channel[0])[channel[1]]);
    return name==="sheenRoughness" ? value.clamp(.0001,1) : value;
  }
}
export const materialAlphaTest = new MaterialNode(MaterialNode.ALPHA_TEST);
export const materialColor = new MaterialNode(MaterialNode.COLOR);
export const materialOpacity = new MaterialNode(MaterialNode.OPACITY);
export const materialShininess = new MaterialNode(MaterialNode.SHININESS);
export const materialSpecular = new MaterialNode(MaterialNode.SPECULAR);
export const materialSpecularStrength = new MaterialNode(MaterialNode.SPECULAR_STRENGTH);
export const materialSpecularIntensity = new MaterialNode(MaterialNode.SPECULAR_INTENSITY);
export const materialSpecularColor = new MaterialNode(MaterialNode.SPECULAR_COLOR);
export const materialReflectivity = new MaterialNode(MaterialNode.REFLECTIVITY);
export const materialRefractionRatio = new MaterialNode(MaterialNode.REFRACTION_RATIO);
export const materialRoughness = new MaterialNode(MaterialNode.ROUGHNESS);
export const materialDiffuseRoughness = new MaterialNode(MaterialNode.DIFFUSE_ROUGHNESS);
export const materialMetalness = new MaterialNode(MaterialNode.METALNESS);
export const materialNormal = new MaterialNode(MaterialNode.NORMAL);
export const materialClearcoat = new MaterialNode(MaterialNode.CLEARCOAT);
export const materialClearcoatRoughness = new MaterialNode(MaterialNode.CLEARCOAT_ROUGHNESS);
export const materialClearcoatNormal = new MaterialNode(MaterialNode.CLEARCOAT_NORMAL);
export const materialEmissive = new MaterialNode(MaterialNode.EMISSIVE);
export const materialRotation = new MaterialNode(MaterialNode.ROTATION);
export const materialSheen = new MaterialNode(MaterialNode.SHEEN);
export const materialSheenRoughness = new MaterialNode(MaterialNode.SHEEN_ROUGHNESS);
export const materialAnisotropy = new MaterialNode(MaterialNode.ANISOTROPY);
export const materialIridescence = new MaterialNode(MaterialNode.IRIDESCENCE);
export const materialIridescenceIOR = new MaterialNode(MaterialNode.IRIDESCENCE_IOR);
export const materialIridescenceThickness = new MaterialNode(MaterialNode.IRIDESCENCE_THICKNESS);
export const materialIOR = new MaterialNode(MaterialNode.IOR);
export const materialTransmission = new MaterialNode(MaterialNode.TRANSMISSION);
export const materialThickness = new MaterialNode(MaterialNode.THICKNESS);
export const materialAttenuationDistance = new MaterialNode(MaterialNode.ATTENUATION_DISTANCE);
export const materialAttenuationColor = new MaterialNode(MaterialNode.ATTENUATION_COLOR);
export const materialLineScale = new MaterialNode(MaterialNode.LINE_SCALE);
export const materialLineDashSize = new MaterialNode(MaterialNode.LINE_DASH_SIZE);
export const materialLineGapSize = new MaterialNode(MaterialNode.LINE_GAP_SIZE);
export const materialLineWidth = new MaterialNode(MaterialNode.LINE_WIDTH);
export const materialLineDashOffset = new MaterialNode(MaterialNode.LINE_DASH_OFFSET);
export const materialPointSize = new MaterialNode(MaterialNode.POINT_SIZE);
export const materialDispersion = new MaterialNode(MaterialNode.DISPERSION);
export const materialRetroreflectivity = new MaterialNode(MaterialNode.RETROREFLECTIVITY);
export const materialLightMap = new MaterialNode(MaterialNode.LIGHT_MAP);
export const materialAO = new MaterialNode(MaterialNode.AO);

// Live surface inputs for graphs without a custom lighting model.
export const emissive = materialEmissive;
export const ambientOcclusion = new Node("float",[],s=>s.vertex ? "1." : "indirectAO",true);
export const diffuseRoughness = surfaceProperty("diffuseRoughness",materialDiffuseRoughness);
export const clearcoat = surfaceProperty("clearcoat",materialClearcoat);
export const clearcoatRoughness = surfaceProperty("clearcoatRoughness",materialClearcoatRoughness);
export const clearcoatNormalView = new Node("vec3",[],s=>{
  if (s.vertex || s.context.normalBuild) return s.build(normalView);
  return s.link.coatNormal ? "nodeCoatNormal" : s.isolated({normalBuild:true},materialClearcoatNormal);
},true);
export const iridescence = surfaceProperty("iridescence",materialIridescence);
export const iridescenceIOR = surfaceProperty("iridescenceIOR",materialIridescenceIOR);
export const iridescenceThickness = surfaceProperty("iridescenceThickness",materialIridescenceThickness);
export const sheen = surfaceProperty("sheen",materialSheen);
export const sheenRoughness = surfaceProperty("sheenRoughness",materialSheenRoughness);
export const shininess = surfaceProperty("shininess",materialShininess);
export const ior = surfaceProperty("ior",materialIOR);
export const transmission = surfaceProperty("transmission",materialTransmission);
export const thickness = surfaceProperty("thickness",materialThickness);
export const attenuationDistance = surfaceProperty("attenuationDistance",materialAttenuationDistance);
export const attenuationColor = surfaceProperty("attenuationColor",materialAttenuationColor);
export const retroreflectivity = materialRetroreflectivity;
export const dispersion = materialDispersion;
export const dashSize = materialLineDashSize;
export const gapSize = materialLineGapSize;
export const pointWidth = materialPointSize;
export const anisotropy = materialAnisotropy.length().clamp();
const axis = anisotropy.greaterThan(0).select(materialAnisotropy.normalize(),vec2(1,0));
export const anisotropyT = TBNViewMatrix.mul(vec3(axis,0));
export const anisotropyB = TBNViewMatrix.mul(vec3(axis.y.negate(),axis.x,0));
export const alphaT = mix(roughness.pow2(),1,anisotropy.pow2());
export const specularColor = surfaceProperty("specularColor",ior.sub(1).div(ior.add(1)).pow2().mul(materialSpecularColor)
  .min(1).mul(materialSpecularIntensity));
export const specularColorBlended = surfaceProperty("specularColorBlended",mix(specularColor,diffuseColor.rgb,metalness));
export const specularF90 = surfaceProperty("specularF90",mix(materialSpecularIntensity,1,metalness));

export const reflectView=positionViewDirection.negate().reflect(normalView);
export const refractView=refract(positionViewDirection.negate(),normalView,materialRefractionRatio);
export const reflectVector=transformDirection(cameraWorldMatrix,reflectView);
export const refractVector=transformDirection(cameraWorldMatrix,refractView);
const bent=anisotropyB.cross(positionViewDirection).cross(anisotropyB).normalize();
export const bentNormalView=mix(bent,normalView,anisotropy.mul(roughness.oneMinus()).oneMinus().pow2().pow2()).normalize();

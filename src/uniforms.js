import { Events } from "./geometry.js";
import { Color, Matrix3, Vector2 } from "./math.js";
import { StaticDrawUsage } from "./constants.js";

export class Uniform {
  constructor(value) { this.value = value; }
  clone() { return new this.constructor(this.value?.clone?.() ?? this.value); }
}
let nextGroup = 0;
export class UniformsGroup extends Events {
  name = "";
  isUniformsGroup = true;
  usage = StaticDrawUsage;
  uniforms = [];
  constructor() {
    super();
    Object.defineProperty(this,"id",{value:nextGroup++});
  }
  add(uniform) { this.uniforms.push(uniform); return this; }
  remove(uniform) {
    const i = this.uniforms.indexOf(uniform);
    if (i !== -1) this.uniforms.splice(i,1);
    return this;
  }
  setName(name) { this.name = name; return this; }
  setUsage(usage) { this.usage = usage; return this; }
  copy(source) {
    this.name = source.name;
    this.usage = source.usage;
    this.uniforms = source.uniforms.map(u => Array.isArray(u) ? u.map(v => v.clone()) : u.clone());
    return this;
  }
  clone() { return new this.constructor().copy(this); }
}

const uniforms = values => Object.fromEntries(
  Object.entries(values).map(([key,value]) => [key,{value}]),
);
const map = name => ({[name]:null,[name+"Transform"]:new Matrix3()});
const surface = () => ({diffuse:new Color(0xffffff),opacity:1,...map("map"),...map("alphaMap"),alphaTest:0});
export const UniformsLib = {
  common:uniforms(surface()),
  specularmap:uniforms(map("specularMap")),
  envmap:uniforms({envMap:null,envMapRotation:new Matrix3(),reflectivity:1,ior:1.5,refractionRatio:.98,dfgLUT:null}),
  aomap:uniforms({...map("aoMap"),aoMapIntensity:1}),
  lightmap:uniforms({...map("lightMap"),lightMapIntensity:1}),
  bumpmap:uniforms({...map("bumpMap"),bumpScale:1}),
  normalmap:uniforms({...map("normalMap"),normalScale:new Vector2(1,1)}),
  displacementmap:uniforms({...map("displacementMap"),displacementScale:1,displacementBias:0}),
  emissivemap:uniforms(map("emissiveMap")),
  metalnessmap:uniforms(map("metalnessMap")),
  roughnessmap:uniforms(map("roughnessMap")),
  gradientmap:uniforms({gradientMap:null}),
  fog:uniforms({fogDensity:.00025,fogNear:1,fogFar:2000,fogColor:new Color(0xffffff)}),
  lights:uniforms({
    ambientLightColor:[],lightProbe:[],sunLights:[],sunLightShadows:[],sunShadowMatrix:[],
    sunShadowCascade:[],directionalLights:[],directionalLightShadows:[],directionalShadowMatrix:[],
    spotLights:[],spotLightShadows:[],spotLightMap:[],spotLightMatrix:[],pointLights:[],
    pointLightShadows:[],pointShadowMatrix:[],hemisphereLights:[],rectAreaLights:[],
    ltc_1:null,ltc_2:null,probesSH:[],probesMin:[],probesMax:[],probesResolution:[],
  }),
  points:uniforms({diffuse:new Color(0xffffff),opacity:1,size:1,scale:1,map:null,
    ...map("alphaMap"),alphaTest:0,uvTransform:new Matrix3()}),
  sprite:uniforms({...surface(),center:new Vector2(.5,.5),rotation:0}),
};

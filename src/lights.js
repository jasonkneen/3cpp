import { Light, Vector3, AmbientLight, DirectionalLight, PointLight, SpotLight, HemisphereLight } from "./core.js";
import {
  AmbientLightNode, DirectionalLightNode, PointLightNode, SpotLightNode, HemisphereLightNode, LightProbeNode,
  IESSpotLightNode, ProjectorLightNode,
} from "./tsl-light-sources.js";
import { RectAreaLightNode } from "./rect-area.js";
import { SphericalHarmonics3 } from "./math-extra.js";

export class LightProbe extends Light {
  isLightProbe = true;
  type = "LightProbe";
  constructor(sh = new SphericalHarmonics3(), intensity = 1) {
    super(0xffffff,intensity);
    this.sh = sh;
  }
  copy(source, recursive) {
    super.copy(source,recursive);
    this.sh.copy(source.sh);
    return this;
  }
}
export class RectAreaLight extends Light {
  isRectAreaLight = true;
  type = "RectAreaLight";
  constructor(color, intensity, width = 10, height = 10) {
    super(color,intensity);
    this.width = width;
    this.height = height;
  }
  get power() { return this.intensity * this.width * this.height * Math.PI; }
  set power(value) { this.intensity = value / (this.width * this.height * Math.PI); }
  copy(source, recursive) {
    super.copy(source,recursive);
    this.width = source.width;
    this.height = source.height;
    return this;
  }
}

export class IESSpotLight extends SpotLight {
  isIESSpotLight = true;
  iesMap = null;
  copy(source,recursive) {
    super.copy(source,recursive);
    this.iesMap=source.iesMap;
    return this;
  }
}
export class ProjectorLight extends SpotLight {
  isProjectorLight = true;
  aspect = null;
  projectionAspect() {
    const image=this.map?.image;
    return this.aspect ?? (image?.width && image.height ? image.width/image.height : 1);
  }
  copy(source,recursive) {
    super.copy(source,recursive);
    this.aspect=source.aspect;
    return this;
  }
}

IESSpotLight.registerNode(IESSpotLightNode);
ProjectorLight.registerNode(ProjectorLightNode);
AmbientLight.registerNode(AmbientLightNode);
DirectionalLight.registerNode(DirectionalLightNode);
PointLight.registerNode(PointLightNode);
SpotLight.registerNode(SpotLightNode);
HemisphereLight.registerNode(HemisphereLightNode);
LightProbe.registerNode(LightProbeNode);
RectAreaLight.registerNode(RectAreaLightNode);

export function writeLight(o, view, data) {
  const base = 128 + 16*data[79], blocks = o.isLightProbe ? 3 : 1;
  if (base + 16*blocks > data.length) throw Error("Local light buffer full");
  data[79] += blocks;
  if (o.isLightProbe) {
    data[base+3] = 5;
    for (const [i,coefficient] of o.sh.coefficients.entries())
      coefficient.clone().multiplyScalar(o.intensity/Math.PI).toArray(data,base+4*(1+i));
  } else {
    data[base+3] = 4;
    new Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(view).toArray(data,base);
    o.color.clone().multiplyScalar(o.intensity).toArray(data,base+4);
    // Extract the emitter orientation independently of any parent scale.
    for (const [axis,size,offset] of [[new Vector3(1,0,0),o.width,8],[new Vector3(0,1,0),o.height,12]])
      axis.transformDirection(o.matrixWorld).transformDirection(view).multiplyScalar(size*.5)
        .toArray(data,base+offset);
  }
}

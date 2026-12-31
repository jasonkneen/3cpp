import coefficients from "./data/ggx.ltc";
import { decodeBase64 } from "./base64.js";
import { wasm } from "./native.js";
import { DataTexture, Vector3, LinearFilter, RGBAFormat } from "./core.js";
import { FloatType, HalfFloatType } from "./constants.js";
import { UniformsLib } from "./uniforms.js";
import { cameraViewMatrix, renderGroup, texture, uniform, vec4 } from "./tsl-core.js";
import { lightViewPosition } from "./tsl-objects.js";
import { AnalyticLightNode } from "./tsl-light-sources.js";

// Two 64x64 RGBA32F tables in little-endian order. Coefficients from
// selfshadow/ltc_code (fit/results/ltc.js), mirrored in r187. See
// tools/licenses/ltc.LICENSE and THREE-LICENSE. Decode once on first use.
function lookup(data,type) {
  const map=new DataTexture(data,64,64,RGBAFormat,type);
  map.magFilter=LinearFilter;
  map.needsUpdate=true;
  return map;
}
const inputs=["LTC_FLOAT_1","LTC_FLOAT_2","LTC_HALF_1","LTC_HALF_2"];
export class RectAreaLightTexturesLib {
  static init() {
    if (this.LTC_FLOAT_1) return this;
    const data=new Float32Array(decodeBase64(coefficients).buffer);
    for (let i=0;i<2;i++) {
      const values=data.subarray(i*16384,(i+1)*16384);
      this[inputs[i]]=lookup(values,FloatType);
      this[inputs[i+2]]=lookup(Uint16Array.from(values,x=>wasm._toHalf(x)),HalfFloatType);
    }
    return this;
  }
}
for (const key of inputs) RectAreaLightTexturesLib[key]=null;
export class RectAreaLightUniformsLib {
  static init() {
    const lib=RectAreaLightTexturesLib.init();
    for (const key of inputs) UniformsLib[key]=lib[key];
    RectAreaLightNode.setLTC(lib);
  }
}

let library=null;
export class RectAreaLightNode extends AnalyticLightNode {
  static get type() { return "RectAreaLightNode"; }
  static version=0;
  static setLTC(lib) {
    if (library!==lib) this.version++;
    library=lib;
  }
  constructor(light=null) {
    super(light);
    this.halfWidth=uniform(new Vector3()).setGroup(renderGroup);
    this.halfHeight=uniform(new Vector3()).setGroup(renderGroup);
    this.updateType="render";
  }
  update(frame) {
    super.update(frame);
    const {matrixWorld,width,height}=this.light;
    this.halfWidth.value.set(1,0,0).transformDirection(matrixWorld).multiplyScalar(width*.5);
    this.halfHeight.value.set(0,1,0).transformDirection(matrixWorld).multiplyScalar(height*.5);
  }
  setupDirectRectArea(builder) {
    const lib=library ?? RectAreaLightTexturesLib.init();
    const preferFloat=builder.isAvailable("float32Filterable") && lib.LTC_FLOAT_1;
    const kind=preferFloat || !lib.LTC_HALF_1 ? "FLOAT" : "HALF";
    const sample=i=>texture(lib["LTC_"+kind+"_"+i]);
    const transform=v=>cameraViewMatrix.mul(vec4(v,0)).xyz;
    return {lightColor:this.colorNode,lightPosition:lightViewPosition(this.light),
      halfWidth:transform(this.halfWidth),halfHeight:transform(this.halfHeight),
      ltc_1:sample(1),ltc_2:sample(2)};
  }
}

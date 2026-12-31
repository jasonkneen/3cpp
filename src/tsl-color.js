import {
  Node, ReferenceNode, addMethodChaining, nodeObject, vec3, vec4, mat3, float,
  mix, dot, sRGBTransferEOTF,
} from "./tsl-core.js";
import { ColorManagement, LinearSRGBColorSpace, SRGBTransfer, NoToneMapping,
  LinearToneMapping, ReinhardToneMapping, CineonToneMapping, ACESFilmicToneMapping,
  AgXToneMapping, NeutralToneMapping } from "./constants.js";
import { toneShader, toneName } from "./tone-functions.js";

export function sRGBTransferOETF(value) {
  const c = vec3(value);
  const curve = c.max(0).pow(.41666).mul(1.055).sub(.055);
  return c.lessThanEqual(.0031308).select(c.mul(12.92),curve);
}
export class ColorSpaceNode extends Node {
  constructor(color,source,target) {
    const c = nodeObject(color);
    super(c.nodeType,[c],s => {
      const from = this.resolveColorSpace(s,this.source);
      const to = this.resolveColorSpace(s,this.target);
      if (!ColorManagement.enabled || !from || !to || from === to) return s.build(c);
      const a = ColorManagement.spaces[from], b = ColorManagement.spaces[to];
      if (!a || !b) throw RangeError("Color space conversion unavailable for " + from + " to " + to);
      let rgb = c.rgb;
      if (a.transfer === SRGBTransfer) rgb = sRGBTransferEOTF(rgb);
      if (a.primaries !== b.primaries)
        rgb = mat3(b.fromXYZ).mul(mat3(a.toXYZ).mul(rgb));
      if (b.transfer === SRGBTransfer) rgb = sRGBTransferOETF(rgb);
      return s.build(c.nodeType === "vec4" ? vec4(rgb,c.a) : rgb);
    });
    this.source = source;
    this.target = target;
    this.colorNode = c;
    this.isColorSpaceNode = true;
  }
  resolveColorSpace(builder,space) {
    if (space === "WorkingColorSpace") return ColorManagement.workingColorSpace;
    if (space === "OutputColorSpace")
      return builder.context.outputColorSpace ?? builder.link?.renderer?.outputColorSpace ?? builder.renderer?.outputColorSpace;
    return space;
  }
}
export const convertColorSpace = (...args) => new ColorSpaceNode(...args);
export const workingToColorSpace = (color,to) => convertColorSpace(color,"WorkingColorSpace",to);
export const colorSpaceToWorking = (color,from) => convertColorSpace(color,from,"WorkingColorSpace");
export function premultiplyAlpha(color) {
  const c = vec4(color);
  return vec4(c.rgb.mul(c.a),c.a);
}
export function unpremultiplyAlpha(color) {
  const c = vec4(color);
  return c.a.equal(0).select(vec4(0),vec4(c.rgb.div(c.a),c.a));
}
export const blendBurn = (base,top) => vec3(base).oneMinus().div(top).min(1).oneMinus();
export const blendDodge = (base,top) => vec3(base).div(vec3(top).oneMinus()).min(1);
export const blendScreen = (base,top) => vec3(base).oneMinus().mul(vec3(top).oneMinus()).oneMinus();
export function blendOverlay(base,top) {
  const a = vec3(base), b = vec3(top);
  return a.lessThan(.5).select(a.mul(b).mul(2),a.oneMinus().mul(b.oneMinus()).mul(2).oneMinus());
}
export function blendColor(base,top) {
  const a = vec4(base), b = vec4(top);
  const back = a.a.mul(b.a.oneMinus());
  return unpremultiplyAlpha(vec4(a.rgb.mul(back).add(b.rgb.mul(b.a)),back.add(b.a)));
}
const rec709 = vec3(...ColorManagement.spaces[LinearSRGBColorSpace].luminanceCoefficients);
export const workingLuminanceCoefficients = new Node("vec3",[],s =>
  s.build(vec3(...ColorManagement.spaces[ColorManagement.workingColorSpace].luminanceCoefficients)),true);
export const luminance = (c,coeffs = workingLuminanceCoefficients) => dot(vec3(c),coeffs);
export const grayscale = luminance;
export const saturation = (c,amount = 1,coeffs) => mix(luminance(c,coeffs),vec3(c),amount).max(0);
export function vibrance(c,amount = 0) {
  const rgb = vec3(c);
  const peak = rgb.r.max(rgb.g).max(rgb.b);
  const spread = rgb.dot(vec3(1)).sub(peak.mul(3));
  return mix(rgb,peak,spread.mul(amount)).max(0);
}
export function hue(c,angle = 1) {
  const axis = vec3(1/Math.sqrt(3)), v = vec3(c), a = float(angle);
  const t = a.cos();
  return v.mul(t).add(axis.cross(v).mul(a.sin()),axis.mul(axis.dot(v)).mul(t.oneMinus())).max(0);
}
export function cdl(c,slope = 1,offset = 0,power = 1,amount = 1,coeffs = rec709) {
  const rgba = vec4(c);
  const x = rgba.rgb.mul(slope).add(offset).max(0);
  const corrected = x.greaterThan(0).select(x.pow(power),x);
  return vec4(mix(luminance(rgba.rgb,coeffs),corrected,amount).max(0),rgba.a);
}
export const posterize = (input,steps) => nodeObject(input).mul(steps).floor().div(steps);

export class RendererReferenceNode extends ReferenceNode {
  constructor(property,type,renderer = null) {
    super(property,type,renderer);
    this.renderer = renderer;
    this.updateType = "render";
    this.isRendererReferenceNode = true;
  }
  updateReference(frame) { return this.reference = this.renderer ?? frame.renderer; }
}
export const rendererReference = (...args) => new RendererReferenceNode(...args);
export const toneMappingExposure = rendererReference("toneMappingExposure","float");

function toneRGB(mode,color,exposure = toneMappingExposure) {
  const rgb = vec3(color), gain = float(exposure);
  if (mode === NoToneMapping) return rgb;
  const name = toneName[mode];
  if (!name) throw RangeError("Unknown tone mapping mode " + mode);
  return new Node("vec3",[rgb,gain],s => {
    s.functions.add(toneShader);
    return "node"+name+"("+s.build(rgb)+","+s.build(gain)+")";
  });
}
export const linearToneMapping = (c,e) => toneRGB(LinearToneMapping,c,e);
export const reinhardToneMapping = (c,e) => toneRGB(ReinhardToneMapping,c,e);
export const cineonToneMapping = (c,e) => toneRGB(CineonToneMapping,c,e);
export const acesFilmicToneMapping = (c,e) => toneRGB(ACESFilmicToneMapping,c,e);
export const agxToneMapping = (c,e) => toneRGB(AgXToneMapping,c,e);
export const neutralToneMapping = (c,e) => toneRGB(NeutralToneMapping,c,e);

export class ToneMappingNode extends Node {
  constructor(mapping,exposure = toneMappingExposure,color = null) {
    super("vec4",[],s => {
      const c = vec4(this.colorNode ?? s.context.color);
      const mapping=s.renderer?.library?.getToneMappingFunction(this._toneMapping);
      const result=mapping ? mapping(c.rgb,this.exposureNode) : toneRGB(this._toneMapping,c.rgb,this.exposureNode);
      return s.build(vec4(result,c.a));
    });
    this._toneMapping = mapping;
    this.colorNode = color == null ? null : nodeObject(color);
    this.exposureNode = exposure == null ? toneMappingExposure : float(exposure);
    this.isToneMappingNode = true;
  }
  getToneMapping() { return this._toneMapping; }
  setToneMapping(mode) { this._toneMapping = mode; this.needsUpdate = true; return this; }
}
export const toneMapping = (...args) => new ToneMappingNode(...args);
export class RenderOutputNode extends Node {
  constructor(color,mapping = null,space = null) {
    super("vec4",[],s => {
      const mode = this._toneMapping ?? s.context.toneMapping ?? s.link.renderer?.toneMapping ?? NoToneMapping;
      const target = this.outputColorSpace ?? s.context.outputColorSpace ?? s.link.renderer?.outputColorSpace;
      const color = vec4(this.colorNode ?? s.context.color);
      let v = vec4(color.rgb,color.a.saturate());
      if (this.premultipliedAlpha) v = unpremultiplyAlpha(v);
      if (mode) v = toneMapping(mode,toneMappingExposure,v);
      if (target) v = workingToColorSpace(v,target);
      return s.build(this.premultipliedAlpha ? premultiplyAlpha(v) : v);
    });
    this._toneMapping = mapping;
    this.colorNode = color == null ? null : nodeObject(color);
    this.outputColorSpace = space;
    this.premultipliedAlpha = true;
    this.isRenderOutputNode = true;
  }
  setToneMapping(mode) { this._toneMapping = mode; this.needsUpdate = true; return this; }
  getToneMapping() { return this._toneMapping; }
}
export const renderOutput = (...args) => new RenderOutputNode(...args);

for (const [name,fn] of Object.entries({
  sRGBTransferOETF,sRGBTransferEOTF,convertColorSpace,workingToColorSpace,colorSpaceToWorking,
  premultiplyAlpha,unpremultiplyAlpha,blendBurn,blendDodge,blendScreen,blendOverlay,blendColor,
  saturation,vibrance,hue,grayscale,luminance,cdl,posterize,renderOutput,
  toneMapping:(c,m,e) => toneMapping(m,e,c),
})) addMethodChaining(name,fn);

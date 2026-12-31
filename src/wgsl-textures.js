import { FloatType, ShortType, UnsignedShortType } from "./constants.js";
import { NearestFilter } from "./render-target.js";
import { NodeCode } from "./node-frame.js";

const volume=t=>t.is3DTexture || t.isData3DTexture || t.isStorage3DTexture;
const samples=(b,t)=>b.renderer?.backend?.utils?.getTextureSampleData?.(t)?.primarySamples ?? t.samples ?? 1;
const call=(op,...args)=>op+"( "+args.filter(a=>a!=null).join(", ")+" )";
const sampler=name=>name+"_sampler";
const wrapName=mode=>mode===1000 ? "repeat" : mode===1002 ? "mirror" : "clamp";
function wrap(mode,x) {
  if (mode===1000) return "fract("+x+")";
  if (mode===1002) return "1.0-abs(fract("+x+"*0.5)*2.0-1.0)";
  return "clamp("+x+",0.0,1.0)";
}
function include(b,name,code) {
  const list=b.codes[b.shaderStage] ??= [];
  if (!list.some(entry=>entry.name===name)) list.push(new NodeCode(name,"code",code));
  return name;
}

// Direct WGSL hooks for authored nodes and shader code. The normal material
// path goes through the portable GLSL builder and the C++/Naga compiler.
export const wgslTextures=Base=>class extends Base {
  isSampleCompare(t) {
    return !!t.isDepthTexture && t.compareFunction!=null &&
      (this.renderer?.hasCompatibility?.("depthTextureCompare") ?? true);
  }
  isUnfilterable(t) {
    return this.getComponentTypeFromTexture(t)!=="float" ||
      (t.type===FloatType && !this.isAvailable("float32Filterable")) ||
      (!this.isSampleCompare(t) && t.minFilter===NearestFilter && t.magFilter===NearestFilter) ||
      samples(this,t)>1 || (t.normalized===true && (t.type===ShortType || t.type===UnsignedShortType));
  }
  generateTextureSize(t,name,level) {
    return call("textureDimensions",name,t.isStorageTexture || samples(this,t)>1 ? null : level);
  }
  generateTextureDimension(t,name,level) {
    return this.generateTextureSize(t,name,level==null ? null : call("u32",level));
  }
  generateTextureLoad(t,name,uv,level,layer,offset) {
    const p=offset ? "("+uv+" + "+offset+")" : uv;
    return call("textureLoad",name,p,layer,call("u32",level ?? "0u"));
  }
  generateStorageTextureLoad(t,name,uv,level,layer,offset) {
    return call("textureLoad",name,offset ? "("+uv+" + "+offset+")" : uv,layer);
  }
  generateTextureStore(t,name,uv,layer,value) {
    return call("textureStore",name,uv,layer,value);
  }
  generateWrapFunction(t) {
    const modes=[t.wrapS,t.wrapT];
    if (volume(t)) modes.push(t.wrapR);
    const name="cpp3_coord_"+modes.map(wrapName).join("_");
    const type="vec"+modes.length+"f";
    const axes=modes.map((mode,i)=>wrap(mode,"p."+"xyz"[i]));
    return include(this,name,"fn "+name+"(p:"+type+")->"+type+"{return "+call(type,...axes)+";}");
  }
  generateTextureLod(t,name,uv,layer,offset,level="0u") {
    if (t.isCubeTexture)
      return call("textureSampleLevel",name,sampler(name),uv,call(t.isDepthTexture?"u32":"f32",level));
    const type=volume(t)?"vec3":"vec2", size=this.generateTextureDimension(t,name,level);
    const shifted=offset ? uv+" + "+type+"f("+offset+")/"+type+"f("+size+")" : uv;
    const xy=call(this.generateWrapFunction(t),shifted);
    const p=type+"u(floor("+xy+"*"+type+"f("+size+")))";
    return this.generateTextureLoad(t,name,"min("+p+","+size+"-1u)",level,layer);
  }
  generateFilteredTexture(t,name,uv,offset,level="0u",layer) {
    if (t.isCubeTexture || samples(this,t)>1 || this.getComponentTypeFromTexture(t)!=="float")
      return this.generateTextureLod(t,name,uv,layer,offset,level);
    const n=volume(t)?3:2,vector="vec"+n+"f",array=layer!=null;
    const shape=array?"2d_array":n+"d",depth=!!t.isDepthTexture;
    const type=depth?"texture_depth_"+shape:"texture_"+shape+"<f32>";
    const wrap=this.generateWrapFunction(t);
    const fn="cpp3_filter_"+shape+"_"+wrap+(depth?"_depth":"");
    const channel=depth?"f32":"vec4f";
    // Wrap every tap independently, including neighbors across a seam.
    const taps=(axis,delta)=>{
      if (axis===n) {
        const p=wrap+"((base+"+vector+"("+delta.join(",")+"))/size)";
        return "textureLoad(tex,min(vec"+n+"u("+p+"*size),extent-1u),"+(array?"slice,":"")+"mip)";
      }
      return "mix("+taps(axis+1,[...delta,"0.5"])+","+taps(axis+1,[...delta,"1.5"])+
        ",fraction."+"xyz"[axis]+")";
    };
    include(this,fn,"fn "+fn+"(tex:"+type+",uv:"+vector+",shift:"+vector+",mip:u32"+
      (array?",slice:u32":"")+")->"+channel+"{\n"+
      "let extent=textureDimensions(tex,mip);let size="+vector+"(extent);\n"+
      "let p=uv*size+shift-0.5;let base=floor(p);let fraction=fract(p);\n"+
      "return "+taps(0,[])+";\n}");
    return call(fn,name,uv,vector+"("+(offset ?? "0.0")+")",call("u32",level),array?call("u32",layer):null);
  }
  generateTexture(t,name,uv,layer,offset,stage=this.shaderStage) {
    if (stage!=="fragment" || this.isUnfilterable(t))
      return this.generateTextureSampleLevel(t,name,uv,"0",layer,offset);
    return call("textureSample",name,sampler(name),uv,layer,offset);
  }
  generateTextureSampleLevel(t,name,uv,level,layer,offset) {
    if (!this.isUnfilterable(t)) return call("textureSampleLevel",name,sampler(name),uv,layer,level,offset);
    if (this.isFilteredTexture(t)) return this.generateFilteredTexture(t,name,uv,offset,level,layer);
    return this.generateTextureLod(t,name,uv,layer,offset,level);
  }
  generateTextureLevel(t,name,uv,level,layer,offset) {
    return this.generateTextureSampleLevel(t,name,uv,level,layer,offset);
  }
  generateTextureBias(t,name,uv,bias,layer,offset,stage=this.shaderStage) {
    if (stage!=="fragment" || this.isUnfilterable(t))
      return this.generateTextureSampleLevel(t,name,uv,bias,layer,offset);
    return call("textureSampleBias",name,sampler(name),uv,layer,bias,offset);
  }
  generateTextureGrad(t,name,uv,grad,layer,offset,stage=this.shaderStage) {
    if (stage!=="fragment" || this.isUnfilterable(t))
      return this.generateTexture(t,name,uv,layer,offset,stage);
    return call("textureSampleGrad",name,sampler(name),uv,layer,...grad,offset);
  }
  generateTextureCompare(t,name,uv,ref,layer,offset,stage=this.shaderStage) {
    return call(stage==="fragment"?"textureSampleCompare":"textureSampleCompareLevel",
      name,sampler(name),uv,layer,ref,offset);
  }
  generateTextureGather(t,name,uv,channel,layer,offset) {
    if (samples(this,t)>1) {
      const size="vec2i("+this.generateTextureSize(t,name)+")";
      const p="vec2i(floor("+uv+"*vec2f("+size+")-0.5))"+(offset?"+"+offset:"");
      const tap=(x,y)=>{
        const pos="clamp("+p+"+vec2i("+x+","+y+"),vec2i(0),"+size+"-1)";
        return this.generateTextureLoad(t,name,pos,"0u",layer)+(t.isDepthTexture?"":"["+channel+"]");
      };
      return call("vec4",tap(0,1),tap(1,1),tap(1,0),tap(0,0));
    }
    return call("textureGather",t.isDepthTexture?null:channel,name,sampler(name),uv,layer,offset);
  }
  generateTextureGatherCompare(t,name,uv,ref,layer,offset) {
    return call("textureGatherCompare",name,sampler(name),uv,layer,ref,offset);
  }
};

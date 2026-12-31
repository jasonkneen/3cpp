import { LinearFilter, LinearMipmapNearestFilter, NearestMipmapLinearFilter,
  LinearMipmapLinearFilter, NearestFilter } from "./render-target.js";

const filtered=new Set([LinearFilter,LinearMipmapNearestFilter,NearestMipmapLinearFilter,LinearMipmapLinearFilter]);
const array=t=>t.isDataArrayTexture || t.isArrayTexture || t.isCompressedArrayTexture;
const volume=t=>t.is3DTexture || t.isData3DTexture || t.isStorage3DTexture;
const dim=t=>volume(t) || t.isCubeTexture ? "vec3" : "vec2";
const coord=(uv,layer,integer=false)=>layer==null ? uv :
  (integer ? "ivec3(" : "vec3(")+uv+","+layer+")";
const sampled=(t,expr)=>t.isDepthTexture ? "("+expr+").r" : expr;
export function flipped(t) {
  return !volume(t) && !t.isCubeTexture && !!(t.isRenderTargetTexture || t.isFramebufferTexture || t.isDepthTexture);
}

// Both render stages and compute use this path. Let the node supply the
// coordinates and choose the operation so subclasses can override either.
export function textureExpression(s,node,coord) {
  const base=node.getBase(), name=s.sampler(base), t=base.value;
  const {sampler,levelNode,offsetNode,compareNode,gatherNode,gradNode,biasNode}=node;
  if (sampler && s.compute) s.sampled.add(base);
  if (base.shadowUV) coord=base.shadowUV(coord);
  const layer=array(t) ? node.depthNode ?? (coord.nodeType.endsWith("3") ? coord.z : null) : null;
  const slice=array(t) ? (layer ? layer.build(s,sampler?"float":"int") : sampler?"0.0":"0") : null;
  const uv=node.generateUV(s,node.setupUV(s,coord));
  const level=levelNode?.build(s,"float") ?? null;
  const bias=biasNode?.build(s,"float") ?? null;
  const compare=compareNode?.build(s,"float") ?? null;
  const grad=gradNode?.map(g=>g.build(s,dim(t))) ?? null;
  const gather=gatherNode?.build(s,"int") ?? null;
  const flip=flipped(t) && s.isFlipY();
  let offset=offsetNode ? node.generateOffset(s,offsetNode) : null;
  if (offset) {
    if (t.isCubeTexture) throw Error("A cubemap does not have a texel offset");
    if (flip) offset="("+offset+"*ivec2(1,-1))";
  }
  const previous=s.textureSource;
  s.textureSource=base;
  try {
    return node.generateSnippet(s,name,uv,level,bias,slice,compare,grad,gather,offset,flip?"true":"false");
  } finally { s.textureSource=previous; }
}

// The engine lowers portable material/compute graphs to GLSL before native
// compilation or WGSL translation. Keep dynamic offsets legal in ES 3.00:
// textureOffset requires a compile-time constant, while TSL accepts a node.
function normalized(t,name,uv,offset,level="0.0") {
  if (!offset) return uv;
  const type=dim(t);
  const size=type+"(textureSize("+name+",int("+level+"))"+(array(t)?".xy":"")+")";
  return "("+uv+"+"+type+"("+offset+")/"+size+")";
}
function fetch(t,name,uv,layer,offset,level) {
  const p=normalized(t,name,uv,offset,level);
  return "textureLod("+name+","+coord(p,layer)+","+level+")";
}
function comparison(t,reference,value) {
  const fn=t.compareFunction ?? 515;
  const op=["","<","==","<=",">","!=",">=",""][fn-512];
  if (op===undefined) throw TypeError("Invalid depth comparison");
  return op ? "float("+reference+op+value+")" : fn===519 ? "1.0" : "0.0";
}
function taps(s,t,name,uv,layer,offset,channel,ref,flip) {
  if (volume(t) || t.isCubeTexture) throw TypeError("Expected a 2D or layered texture");
  const size="vec2(textureSize("+name+",0)"+(layer!=null?".xy":"")+")";
  const p=normalized(t,name,uv,offset);
  const xy=s.unique("texel"),fraction="fract("+xy+")";
  s.lines.push("vec2 "+xy+"="+p+"*"+size+"-vec2(0.5);");
  const tap=(x,y)=>{
    const at="(floor("+xy+")+vec2("+(x+.5)+","+(y+.5)+"))/"+size;
    const value=fetch(t,name,at,layer,null,"0.0")+"["+(channel ?? "0")+"]";
    return ref==null ? value : comparison(t,ref,value);
  };
  if (channel!=null) {
    const values="vec4("+[tap(0,1),tap(1,1),tap(1,0),tap(0,0)].join(",")+")";
    if (!flip || flip==="false") return values;
    return flip==="true" ? values+".wzyx" : "("+flip+"?"+values+".wzyx:"+values+")";
  }
  const row=y=>"mix("+tap(0,y)+","+tap(1,y)+","+fraction+".x)";
  return "mix("+row(0)+","+row(1)+","+fraction+".y)";
}
export class TextureBuilder {
  isFlipY() { return true; }
  isFilteredTexture(t) { return filtered.has(t.magFilter) || filtered.has(t.minFilter); }
  generateTextureSize(t,name,level="0") { return "textureSize("+name+","+level+")"; }
  generateTexture(t,name,uv,layer,offset) {
    if (this.compute || this.vertex) return this.generateTextureLevel(t,name,uv,"0.0",layer,offset);
    return sampled(t,"texture("+name+","+coord(normalized(t,name,uv,offset),layer)+")");
  }
  generateTextureLevel(t,name,uv,level,layer,offset) {
    return sampled(t,fetch(t,name,uv,layer,offset,level));
  }
  generateTextureLod(t,name,uv,layer,offset,level="0.0") {
    return this.generateTextureLevel(t,name,uv,level,layer,offset);
  }
  generateTextureBias(t,name,uv,bias,layer,offset) {
    if (this.compute || this.vertex) return this.generateTextureLevel(t,name,uv,bias,layer,offset);
    return sampled(t,"texture("+name+","+coord(normalized(t,name,uv,offset),layer)+","+bias+")");
  }
  generateTextureGrad(t,name,uv,grad,layer,offset) {
    const p=coord(normalized(t,name,uv,offset),layer);
    return sampled(t,"textureGrad("+name+","+p+","+grad.join(",")+")");
  }
  generateTextureLoad(t,name,uv,level,layer,offset) {
    const p=coord(offset ? "("+uv+"+"+offset+")" : uv,layer,true);
    return sampled(t,"texelFetch("+name+","+p+",int("+(level ?? "0")+"))");
  }
  generateTextureCompare(t,name,uv,ref,layer,offset) {
    if (t.isCubeTexture || (this.textureSource?.shadowFilter ?? t.magFilter)===NearestFilter)
      return comparison(t,ref,fetch(t,name,uv,layer,offset,"0.0")+".r");
    return taps(this,t,name,uv,layer,offset,null,ref);
  }
  generateTextureGather(t,name,uv,channel,layer,offset,flip) {
    return taps(this,t,name,uv,layer,offset,t.isDepthTexture?"0":channel,null,flip);
  }
  generateTextureGatherCompare(t,name,uv,ref,layer,offset,flip) {
    return taps(this,t,name,uv,layer,offset,"0",ref,flip);
  }
  generateStorageTextureLoad(t,name,uv,level,layer,offset) {
    const p=coord(offset ? "("+uv+"+"+offset+")" : uv,layer,true);
    return "imageLoad("+name+","+p+")";
  }
  generateTextureStore(t,name,uv,layer,value) {
    return "imageStore("+name+","+coord(uv,layer,true)+","+value+")";
  }
}

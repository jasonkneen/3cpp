// Texture operations shared by draw and compute graphs. Offsets are expressed
// in texels, before filtering. Use the selected mip's size for normalization.
export function textureExpression(s,node,coord) {
  const base = node.getBase(), name = s.sampler(base);
  const {sampler,levelNode,offsetNode,compareNode,gatherNode,gradNode,biasNode} = node;
  if (sampler && s.compute) s.sampled.add(base);
  const volume = base.samplerType==="sampler3D", cube = base.samplerType==="samplerCube";
  const layer = base.samplerType==="sampler2DArray";
  const dimension = volume || cube ? "vec3" : "vec2";
  const cast = sampler ? dimension : "i"+dimension;
  const lod = levelNode ? levelNode.build(s,"float") : "0.0";
  const size = dimension+"(textureSize("+name+",int("+lod+"))"+(layer?".xy":"")+")";
  if (base.shadowUV) coord=base.shadowUV(coord);
  let p = coord.build(s,cast);
  if (offsetNode) {
    if (cube) throw Error("A cubemap does not have a texel offset");
    p = "("+p+"+"+offsetNode.build(s,cast)+(sampler?"/"+size:"")+")";
  }
  // TSL's render textures start at the top. The underlying attachments
  // are stored bottom-up for use by WebGL materials.
  const t = base.value;
  // File cubemaps are left-handed. All 3cpp render targets, including
  // filtered probes, already use the engine's world-space face order.
  if (cube && !base.renderedCube && !t.isRenderTargetTexture && !t.isDepthTexture)
    p="("+p+"*vec3(-1.,1.,1.))";
  if (!cube && !volume && (t.isRenderTargetTexture || t.isFramebufferTexture || t.isDepthTexture)) p = sampler ?
    "vec2(("+p+").x,1.0-("+p+").y)" :
    "ivec2(("+p+").x,int("+size+".y)-1-("+p+").y)";
  const z = layer ? (node.depthNode ?? (coord.nodeType.endsWith("3") ? coord.z : null)) : null;
  const slice = z ? z.build(s,sampler?"float":"int") : sampler?"0.0":"0";
  const loc = xy => layer ? (sampler?"vec3":"ivec3")+"("+xy+","+slice+")" : xy;
  const location = loc(p);
  if (!sampler) return "texelFetch("+name+","+location+",int("+lod+"))";
  const texel = xy => "textureLod("+name+","+loc(xy)+","+lod+")";
  if (gatherNode || compareNode) {
    if (cube && compareNode && !gatherNode) {
      const ref=compareNode.build(s,"float");
      const fn=base.value.compareFunction ?? 515;
      const op=["","<","==","<=",">","!=",">=",""][fn-512];
      if (op===undefined) throw TypeError("Invalid cubemap depth comparison");
      return op ? "float("+ref+op+texel(p)+".r)" : fn===519 ? "1.0" : "0.0";
    }
    if (volume || cube) throw TypeError("Expected a 2D or layered texture");
    // Four point samples also work on GLSL ES 3.00 without textureGather.
    const xy = s.unique("texel"), fraction = "fract("+xy+")";
    s.lines.push("vec2 "+xy+"="+p+"*"+size+"-vec2(0.5);");
    const ref = compareNode?.build(s,"float");
    const channel = gatherNode ? gatherNode.build(s,"int") : "0";
    const fn = base.value.compareFunction ?? 515;
    const op = ["","<","==","<=",">","!=",">=",""][fn-512];
    const tap = (x,y) => {
      const center = "(floor("+xy+")+vec2("+(x+.5)+","+(y+.5)+"))/"+size;
      const value = texel(center)+"["+channel+"]";
      if (!ref) return value;
      if (op===undefined) throw TypeError("Invalid depth comparison");
      return op ? "float("+ref+op+value+")" : fn===519 ? "1.0" : "0.0";
    };
    if (gatherNode) return "vec4("+[tap(0,1),tap(1,1),tap(1,0),tap(0,0)].join(",")+")";
    if ((base.shadowFilter ?? base.value.magFilter)===1003)
      return op ? "float("+ref+op+texel(p)+".r)" : fn===519?"1.0":"0.0";
    const row = y => "mix("+tap(0,y)+","+tap(1,y)+","+fraction+".x)";
    return "mix("+row(0)+","+row(1)+","+fraction+".y)";
  }
  if (gradNode) return "textureGrad("+name+","+location+","+
    gradNode.map(g=>g.build(s,dimension)).join(",")+")";
  if (levelNode) return texel(p);
  const bias = biasNode?.build(s,"float");
  if (s.compute || s.vertex) return "textureLod("+name+","+location+","+(bias ?? "0.0")+")";
  return "texture("+name+","+location+(bias ? ","+bias : "")+")";
}

import { lighting } from "./tsl-lighting-scenes.js";
import { materialX } from "./materialx-scenes.js";

// Each case is a public TSL expression run unchanged by 3cpp and the optional
// r187 reference renderer. Sample an interior pixel in linear color space.
export async function measure(T,backend,grab) {
  const S = T.TSL;
  const r = new T[backend]({ antialias:false, preserveDrawingBuffer:true });
  await r.init?.();
  const size = 32;
  r.setSize(size,size);
  r.outputColorSpace = T.LinearSRGBColorSpace;
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z = 3;
  const geo = new T.PlaneGeometry(2,2);
  const scene = new T.Scene(), mesh = new T.Mesh(geo);
  scene.add(mesh);
  const result = {};
  const samples = [];
  function check(name,v) { samples.push([name,S.vec4(v,1)]); }
  const a = S.float(.3), b = S.float(.8);
  check("promotion",S.vec3(
    S.uint(1).add(-3).lessThan(0).select(.25,0),
    S.uint(3).add(S.int(-5)).lessThan(0).select(.5,0),
    S.add(2,S.uint(1)).bitAnd(3).toFloat().div(4)));
  check("chainedInt",S.vec3(1.8,2.5,3.1).toIVec3().toVec3().div(4));
  check("chainedUint",S.vec3(3.7,1.5,.08).toUVec3().toVec3().div(4));
  check("chainedBool",S.vec3(0,1,0).toBVec3().toVec3());
  check("chainedColor",S.vec3(.25,.5,.75).toColor().toVertexStage());
  check("chainedArray",S.vec3(.25,.75,.5).toArray(4).element(3));
  check("chainedRange",S.vec3(-.5,.25,1.25).remapClamp(0,1,.25,.75));
  check("chainedRefraction",S.vec3(0,0,-1).refract(S.vec3(0,0,1),.5).negate());
  check("chainedAssign",S.Fn(()=>{
    const n=S.vec3(.3,.5,.7).toVar();
    n.remapAssign(.1,.9);
    return n;
  })());
  check("ordering",S.vec3(a.mix(.1,b),b.step(.9),a.smoothstep(.1,.8)));
  check("edits",S.vec3(.1,.2,.3).setYZ(S.vec2(.25,.7)).flipR());
  check("normal",S.transformNormal(S.vec3(2,3,0),S.mat3(2,0,0,0,3,0,0,0,4)));
  check("euler",S.rotate(S.vec3(.5,0,0),S.vec3(S.HALF_PI,0,S.HALF_PI),"XYZ"));
  check("uv",S.vec3(S.rotateUV(S.vec2(.75,.5),S.HALF_PI),S.spritesheetUV(S.vec2(2,4),S.vec2(.5),S.float(2)).y));
  check("equirect",S.vec3(S.equirectUV(S.equirectDirection(S.vec2(.3,.7))),S.checker(S.vec2(.1,.9))));
  check("osc",S.vec3(S.oscSine(a),S.oscTriangle(b),S.oscSquare(a)));
  check("curve",S.vec3(S.gain(a,S.float(2)),S.parabola(b,S.float(2)),S.sinc(a,S.float(2))));
  check("bytes",S.unpackUnorm4x8(S.packUnorm4x8(S.vec4(.1,.3,.7,.75))).xyz);
  check("bits",S.vec3(S.countOneBits(S.uint(0xf0f0f)),S.countLeadingZeros(S.uint(1)),S.countTrailingZeros(S.uint(64))).div(32));
  check("pcg",S.vec3(S.hash(S.uint(0)),S.hash(S.uint(70)),S.hash(S.uint(4000))));
  check("ortho",S.vec3(S.matcapUV,S.positionViewDirection.z));
  const rgb = S.vec3(.18,.42,.73), layer = S.vec3(.3,.7,.25);
  check("overlay",S.blendOverlay(rgb,layer));
  check("burn",S.blendBurn(rgb,layer));
  check("dodge",S.blendDodge(rgb,layer));
  check("screen",S.blendScreen(rgb,layer));
  check("over",S.blendColor(S.vec4(rgb,.4),S.vec4(layer,.6)).rgb);
  check("alpha",S.unpremultiplyAlpha(S.premultiplyAlpha(S.vec4(rgb,.25))).rgb);
  check("oetf",S.workingToColorSpace(S.vec4(rgb,1),T.SRGBColorSpace).rgb);
  check("eotf",S.colorSpaceToWorking(S.vec4(rgb,1),T.SRGBColorSpace).rgb);
  check("hue",S.hue(rgb,S.float(.3)));
  check("vibrance",S.vibrance(rgb,S.float(.15)));
  check("saturation",S.saturation(rgb,S.float(.5)));
  check("cdl",S.cdl(S.vec4(rgb,1),S.vec3(.8),S.vec3(.1),S.vec3(1.3),S.float(.7)).rgb);
  const hdr = S.vec3(.08,.45,1.8);
  for (const curve of ["linear","reinhard","cineon","acesFilmic","agx","neutral"])
    check(curve,S[curve+"ToneMapping"](hdr,S.float(1.2)));
  r.toneMappingExposure = 1.5;
  check("exposure",S.toneMapping(T.ReinhardToneMapping,S.toneMappingExposure,S.vec4(hdr,1)).rgb);
  check("output",S.renderOutput(S.vec4(rgb,.9),T.ReinhardToneMapping,T.SRGBColorSpace).rgb);
  check("localArray",S.Fn(()=>{
    const v = S.array([S.vec3(.2,.3,.4),S.vec3(.5,.25,0)]).toVar();
    v.element(1).addAssign(v.element(0));
    return v.element(1);
  })());
  const Layer = S.struct({tint:"vec3",power:"float"},"Layer");
  check("struct",S.Fn(()=>{
    const l = Layer(S.vec3(.2,.4,.6),S.float(.5)).toVar();
    return l.get("tint").mul(l.get("power"));
  })());
  const table = S.buffer(new Float32Array([.15,.45,.7,1,.4,.1,.55,1]),"vec4",2);
  check("buffer",table.element(S.int(1)).rgb);
  check("switch",S.Fn(()=>{
    const c = S.vec3(0).toVar();
    S.Switch(S.int(2))
      .Case(0,1,()=>{c.assign(S.vec3(.5,0,0));})
      .Case(2,3,()=>{c.assign(S.vec3(0,.6,0));})
      .Default(()=>{c.assign(S.vec3(0,0,.7));});
    return c;
  })());
  check("loop",S.Fn(()=>{
    const total = S.int(0).toVar();
    S.Loop({start:4},({i})=>{total.addAssign(i);});
    return S.vec3(S.float(total).div(10));
  })());
  const original = S.uniform(.25);
  const triple = S.vec3(original,original.mul(.5),original.add(.125));
  check("override",S.overrideNode(original,()=>original.mul(2),triple));
  check("isolate",S.isolate(triple));
  check("nestedOverride",S.overrideNodes([[original,S.float(.75)]],
    S.overrideNode(original,S.float(.125),triple)));
  const pixels2D = new Uint8Array([
    25,15,5,255, 75,65,55,255,
    125,115,105,255, 225,215,205,255,
  ]);
  const tex = new T.DataTexture(pixels2D,2,2);
  tex.needsUpdate = true;
  const linear = new T.DataTexture(pixels2D,2,2);
  linear.minFilter = linear.magFilter = T.LinearFilter;
  linear.needsUpdate = true;
  const p = S.vec2(.75,.25), layer2D = S.uniformTexture(tex);
  check("explicitLevel",S.textureLevel(tex,p,0).rgb);
  check("derivatives",S.texture(linear,p).grad(S.vec2(.1,0),S.vec2(0,.1)).rgb);
  check("texelOffset",S.textureLoad(tex,S.ivec2(0)).offset(S.ivec2(1,1)).rgb);
  check("gather",S.texture(linear,S.vec2(.5)).gather(0).xyz);
  check("resample",S.sample(at=>layer2D.sample(at).rgb).sample(S.vec2(.25,.75)));
  check("customUV",S.replaceDefaultUV(S.vec2(.25,.25),S.texture(tex)).rgb);
  check("mipCount",S.vec3(S.maxMipLevel(layer2D).div(2)));
  check("bicubic",S.textureBicubicLevel(S.texture(linear,S.vec2(.52,.67)),S.float(0)).rgb);
  const volume = new T.Data3DTexture(pixels2D,2,1,2);
  volume.format = T.RGBAFormat;
  volume.minFilter = volume.magFilter = T.NearestFilter;
  volume.needsUpdate = true;
  check("volumeLevel",S.texture3DLevel(volume,S.vec3(.25,.5,.75),0).rgb);
  check("volumeLoad",S.texture3DLoad(volume,S.ivec3(1,0,1)).rgb);
  check("volumeNormal",S.texture3D(volume).normal(S.vec3(.5,.5,.0)));
  check("bias",S.texture(linear,p).bias(0).rgb);
  materialX(S,check);
  lighting(S,check);
  // Compile eight independent columns together. They share a shader and
  // uniforms but have separate pixel checks, including on the reference GPU.
  const columns = 8, width = size / columns;
  for (let i=0; i<samples.length; i+=columns) {
    const group = samples.slice(i,i+columns);
    const x = S.uv().x.mul(columns);
    let color = group.at(-1)[1];
    for (let j=group.length-2; j>=0; --j)
      color = x.lessThan(j+1).select(group[j][1],color);
    const m = new T.MeshBasicNodeMaterial();
    m.outputColorTransform = false;
    m.fragmentNode = color;
    mesh.material = m;
    r.render(scene,camera);
    const pixels = grab(r,size);
    group.forEach(([name],j) => {
      const start = 4*(size/2*size+(j+.5)*width);
      result[name] = pixels.slice(start,start+3);
    });
    m.dispose();
  }
  tex.dispose();
  linear.dispose();
  volume.dispose();
  geo.dispose();
  r.dispose();
  return result;
}

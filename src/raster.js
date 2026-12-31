// One compact raster state travels with each draw, including draws replayed
// for another material group. Bit positions match State and Raster in C++.
import { BackSide, DoubleSide } from "./core.js";
import {
  NoBlending, NormalBlending, AdditiveBlending, SubtractiveBlending, MultiplyBlending,
  CustomBlending, MaterialBlending, LessEqualDepth, SrcAlphaFactor, OneMinusSrcAlphaFactor, AddEquation,
  ZeroFactor, MinEquation, MaxEquation,
} from "./constants.js";

export function rasterFlags(m, mask = 0, side = m.side) {
  const mode = m.blending ?? NormalBlending;
  const enabled = mode !== NoBlending && (mode !== NormalBlending || m.transparent);
  return (enabled ? 1 : 0) | (!m.depthTest ? 2 : 0) | (!m.depthWrite ? 4 : 0) |
    (side === BackSide ? 8 : 0) | (side === DoubleSide ? 16 : 0) |
    (m.colorWrite === false ? 128 : 0) | (m.alphaToCoverage ? 256 : 0) |
    (m.polygonOffset ? 512 : 0) | (((m.depthFunc ?? LessEqualDepth) & 7) << 10) |
    (m.stencilWrite || mask ? 8192 : 0) | (mask === 3 ? 128 | 4 : 0);
}

// Each factor is a four-bit index relative to ZeroFactor. The two operations
// follow in bits 16..21. Min/max ignore factors in GL and require One in WGSL.
function pack(src,dst,alphaSrc,alphaDst,op = 0,alphaOp = 0) {
  return src | (dst<<4) | (alphaSrc<<8) | (alphaDst<<12) | (op<<16) | (alphaOp<<19);
}
function blend(m) {
  const premul = m.premultipliedAlpha ?? m.premultiplyAlpha;
  switch (m.blending) {
    case AdditiveBlending: return pack(premul ? 1 : 4,1,1,1);
    case SubtractiveBlending: return pack(0,3,0,1);
    case MultiplyBlending: return premul ? pack(8,5,0,1) : pack(0,2,0,1);
    case CustomBlending: {
      const op = m.blendEquation ?? AddEquation, alphaOp = m.blendEquationAlpha ?? op;
      const src = (m.blendSrc ?? SrcAlphaFactor) - ZeroFactor;
      const dst = (m.blendDst ?? OneMinusSrcAlphaFactor) - ZeroFactor;
      const aSrc = m.blendSrcAlpha == null ? src : m.blendSrcAlpha - ZeroFactor;
      const aDst = m.blendDstAlpha == null ? dst : m.blendDstAlpha - ZeroFactor;
      if (Math.min(src,dst,aSrc,aDst)<0 || Math.max(src,dst,aSrc,aDst)>14 ||
          Math.min(op,alphaOp)<AddEquation || Math.max(op,alphaOp)>MaxEquation)
        throw RangeError("Invalid custom blending state");
      return pack(op>=MinEquation ? 1:src, op>=MinEquation ? 1:dst,
        alphaOp>=MinEquation ? 1:aSrc, alphaOp>=MinEquation ? 1:aDst,
        op-AddEquation,alphaOp-AddEquation);
    }
    default: return pack(premul ? 1 : 4,5,1,5);
  }
}

// Three uses the GL enum values for stencil operations. Normalize only here
// so all three backends receive the same three-bit operation indices.
const stencilOps = new Map([7680,0,7681,7682,7683,5386,34055,34056].map((v,i)=>[v,i]));
function stencilOp(value) {
  const op = stencilOps.get(value);
  if (op === undefined) throw RangeError("Invalid stencil operation " + value);
  return op;
}
export function writeRaster(m,flags,u32,f32,at,mask = 0,renderer = null) {
  const factors = flags & 1 ? blend(m) : 0;
  let custom = m.blending === CustomBlending;
  u32[at] = factors;
  if (renderer) {
    const mrt=renderer.getMRT(), textures=renderer.getRenderTarget().textures;
    if (textures.length>8) throw RangeError("Too many color attachments");
    // Bit 22 distinguishes an enabled Zero/Zero operation from no blend.
    // Keep material factors alongside the overrides for GL compatibility.
    const enabled=1<<22;
    u32[at] |= textures.length<<24;
    for (let i=0;i<textures.length;++i) {
      const mode=mrt.getBlendMode(textures[i].name);
      if (mode.blending===CustomBlending) custom=true;
      u32[at+10+i] = mode.blending===MaterialBlending ? (flags&1 ? enabled|factors : 0) :
        mode.blending===NoBlending ? 0 : enabled|blend(mode);
    }
  }
  if (mask) {
    // MaskPass writes 1 and leaves the cleared region at 0. Later draws
    // test either side without changing the material or stencil contents.
    const writing = mask === 3;
    u32[at+1] = writing ? 7 | (2<<9) : 2;
    u32[at+2] = writing ? 0xffff : 0xff;
    u32[at+3] = writing ? 1 : mask-1;
  } else if (flags & 8192) {
    u32[at+1] = (m.stencilFunc & 7) | (stencilOp(m.stencilFail)<<3) |
      (stencilOp(m.stencilZFail)<<6) | (stencilOp(m.stencilZPass)<<9);
    u32[at+2] = (m.stencilFuncMask & 255) | ((m.stencilWriteMask & 255)<<8);
    u32[at+3] = Math.max(0,Math.min(255,m.stencilRef));
  } else u32[at+1] = u32[at+2] = u32[at+3] = 0;
  f32[at+4] = m.polygonOffset ? m.polygonOffsetUnits : 0;
  f32[at+5] = m.polygonOffset ? m.polygonOffsetFactor : 0;
  if (custom && m.blendColor) {
    const c = m.blendColor;
    f32[at+6] = c.r;
    f32[at+7] = c.g;
    f32[at+8] = c.b;
    f32[at+9] = m.blendAlpha;
  } else f32[at+6] = f32[at+7] = f32[at+8] = f32[at+9] = 0;
}

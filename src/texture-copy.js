import { DepthStencilFormat } from "./constants.js";

function extent(texture,level) {
  if (!texture?.isTexture) throw TypeError("Expected a texture");
  const face = texture.isCubeTexture ? texture.image?.[0] : texture.image;
  const { width, height, depth = 1 } = face?.image ?? face ?? {};
  const volume = texture.isData3DTexture;
  if (![width,height,depth].every(n=>Number.isSafeInteger(n) && n>0 && n<=0x7fffffff))
    throw RangeError("Texture has no usable dimensions");
  if (!Number.isInteger(level) || level<0 ||
      level>Math.floor(Math.log2(Math.max(width,height,volume ? depth : 1))) ||
      (level && texture.isDepthTexture))
    throw RangeError("Invalid texture mipmap level");
  return [Math.max(1,width>>level),Math.max(1,height>>level),
    texture.isCubeTexture ? 6 : volume ? Math.max(1,depth>>level) : depth];
}

// WebGPU addresses attachments from the top. Data textures keep the exact
// uploaded row order. Convert both origins, then flip only when crossing
// between these two representations. Keep this layout in sync with TextureCopy.
export function textureCopy(src,dst,box,position,srcLevel,dstLevel,topDown) {
  const [sw,sh,sd]=extent(src,srcLevel), [dw,dh,dd]=extent(dst,dstLevel);
  if (box && !box.isBox2 && !box.isBox3) throw TypeError("Expected a Box2 or Box3");
  if (position && !position.isVector2 && !position.isVector3)
    throw TypeError("Expected a Vector2 or Vector3");
  const {x=0,y=0,z=0}=box?.min ?? {}, {x:u=0,y:v=0,z:r=0}=position ?? {};
  const w=box ? box.max.x-x : sw, h=box ? box.max.y-y : sh;
  const layers=box?.isBox3 ? box.max.z-z : !box && !topDown && !src.isCubeTexture ? sd : 1;
  if (![x,y,z,u,v,r,w,h,layers].every(n=>Number.isSafeInteger(n) && n>=0) ||
      !w || !h || !layers || x+w>sw || y+h>sh || z+layers>sd ||
      u+w>dw || v+h>dh || r+layers>dd)
    throw RangeError("Texture copy exceeds source or destination");
  if (src.format!==dst.format || src.type!==dst.type || !!src.isDepthTexture!==!!dst.isDepthTexture)
    throw TypeError("Texture copy requires matching formats and types");
  if (dst.renderTarget?.samples>1 && dstLevel===0)
    throw Error("Cannot copy into a multisampled attachment");
  const inverted=t=>!!(topDown && !t.isCubeTexture && !t.isData3DTexture &&
    (t.isRenderTargetTexture || t.isFramebufferTexture || t.isDepthTexture));
  const a=inverted(src), b=inverted(dst);
  return Int32Array.of(x,a ? sh-y-h : y,z,srcLevel,u,b ? dh-v-h : v,r,dstLevel,
    w,h,layers,+(a!==b && h>1),src.isDepthTexture ? src.format===DepthStencilFormat ? 2 : 1 : 0,
    +!!src.isRenderTargetTexture,+!!dst.isRenderTargetTexture);
}

import { TextureNode } from "./tsl-core.js";
import { DepthTexture, FramebufferTexture, LinearMipmapLinearFilter, Source } from "./render-target.js";
import { linearDepth, screenUV } from "./tsl-screen.js";

// A node may be used by nested render passes with different dimensions.
// Each target gets its own image descriptor and GPU capture. Derivative
// samples share the base node's capture for the current render.
export class ViewportTextureNode extends TextureNode {
  constructor(uvNode=screenUV,levelNode=null,framebufferTexture=null) {
    const texture=framebufferTexture ?? new FramebufferTexture();
    if (!framebufferTexture) texture.minFilter=LinearMipmapLinearFilter;
    super(texture,uvNode,levelNode);
    this.defaultFramebuffer=texture;
    this.isViewportTextureNode=this.isOutputTextureNode=true;
    this.generateMipmaps=false;
    this.updateBeforeType="render";
    this._cacheTextures=new WeakMap();
  }
  getTextureForReference(reference=null) {
    if (this.referenceNode) return this.referenceNode.getTextureForReference(reference);
    if (!reference) return this.defaultFramebuffer;
    let texture=this._cacheTextures.get(reference);
    if (!texture) {
      texture=this.defaultFramebuffer.clone();
      texture.source=new Source({...this.defaultFramebuffer.image});
      this._cacheTextures.set(reference,texture);
      const dispose=()=>{
        reference.removeEventListener("dispose",dispose);
        this._cacheTextures.delete(reference);
        texture.dispose();
      };
      reference.addEventListener?.("dispose",dispose);
    }
    return texture;
  }
  updateReference({renderer}) {
    this.value=this.getTextureForReference(renderer.getRenderTarget() ?? renderer.getCanvasTarget?.());
    return this.value;
  }
  updateBefore({renderer}) {
    const target=renderer.getRenderTarget();
    const size=target ?? renderer.getDrawingBufferSize();
    const width=size.width ?? size.x, height=size.height ?? size.y;
    const texture=this.value;
    if (texture.image.width!==width || texture.image.height!==height) {
      Object.assign(texture.image,{width,height});
      texture.needsUpdate=true;
    }
    const previous=texture.generateMipmaps;
    texture.generateMipmaps=this.generateMipmaps;
    try {
      renderer.copyFramebufferToTexture(texture);
    } finally {
      texture.generateMipmaps=previous;
    }
  }
  clone() {
    const node=this._copyTo(new this.constructor(this.uvNode,this.levelNode,this.defaultFramebuffer));
    node.generateMipmaps=this.generateMipmaps;
    return node;
  }
}

const shared=new FramebufferTexture();
export class ViewportSharedTextureNode extends ViewportTextureNode {
  constructor(uvNode=screenUV,levelNode=null) { super(uvNode,levelNode,shared); }
  getTextureForReference() { return shared; }
  updateReference() { return this.getBase(); }
}

const sharedDepth=new DepthTexture();
export class ViewportDepthTextureNode extends ViewportTextureNode {
  constructor(uvNode=screenUV,levelNode=null,depthTexture=null) {
    super(uvNode,levelNode,depthTexture ?? sharedDepth);
  }
}

export const viewportTexture=(...args)=>new ViewportTextureNode(...args);
export const viewportMipTexture=(...args)=>Object.assign(viewportTexture(...args),{generateMipmaps:true});
export const viewportSharedTexture=(...args)=>new ViewportSharedTextureNode(...args);
export const viewportDepthTexture=(...args)=>new ViewportDepthTextureNode(...args);
const opaque=viewportMipTexture();
export const viewportOpaqueMipTexture=(uv=screenUV,level=null)=>{
  const sample=opaque.sample(uv);
  return level==null ? sample : sample.level(level);
};
export const viewportLinearDepth=linearDepth(viewportDepthTexture());
export const viewportSafeUV=(uv=screenUV)=>
  linearDepth(viewportDepthTexture(uv)).lessThan(linearDepth()).select(screenUV,uv);

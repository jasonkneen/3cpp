import { Events } from "./geometry.js";
import { Vector2 } from "./math.js";
import { Vector4 } from "./spatial.js";
import { FramebufferTexture, DepthTexture } from "./render-target.js";

// Canvas coordinates are logical pixels. Only the drawing buffer and
// backend viewport are scaled by the pixel ratio.
export class CanvasTarget extends Events {
  constructor(element) {
    super();
    const {width,height}=element;
    this.domElement=element;
    this._pixelRatio=1;
    this._width=width;
    this._height=height;
    this._viewport=new Vector4(0,0,width,height);
    this._scissor=this._viewport.clone();
    this._scissorTest=false;
    this.colorTexture=new FramebufferTexture(width,height);
    this.depthTexture=new DepthTexture(width,height);
  }
  getPixelRatio() { return this._pixelRatio; }
  getSize(out=new Vector2()) { return out.set(this._width,this._height); }
  getDrawingBufferSize(out=new Vector2()) {
    return out.set(Math.floor(this._width*this._pixelRatio),Math.floor(this._height*this._pixelRatio));
  }
  setPixelRatio(ratio=1) {
    if (this._pixelRatio===ratio) return;
    this.setDrawingBufferSize(this._width,this._height,ratio);
  }
  setDrawingBufferSize(w,h,ratio=this._pixelRatio) {
    if (this.xr?.isPresenting) return;
    this._pixelRatio=ratio;
    this.setSize(w,h,false);
  }
  setSize(w,h,updateStyle=true) {
    if (this.xr?.isPresenting) return;
    this._width=w;
    this._height=h;
    const canvas=this.domElement;
    canvas.width=Math.floor(w*this._pixelRatio);
    canvas.height=Math.floor(h*this._pixelRatio);
    if (updateStyle && canvas.style) {
      canvas.style.width=w+"px";
      canvas.style.height=h+"px";
    }
    for (const texture of [this.colorTexture,this.depthTexture]) {
      texture.image.width=canvas.width;
      texture.image.height=canvas.height;
    }
    this.setViewport(0,0,w,h);
    this.dispatchEvent({type:"resize"});
  }
  setViewport(x,y,w,h,minDepth=0,maxDepth=1) {
    if (x?.isVector4) this._viewport.copy(x);
    else this._viewport.set(x,y,w,h);
    this._viewport.minDepth=minDepth;
    this._viewport.maxDepth=maxDepth;
  }
  getViewport(out=new Vector4()) { return out.copy(this._viewport); }
  setScissor(x,y,w,h) {
    if (x?.isVector4) this._scissor.copy(x);
    else this._scissor.set(x,y,w,h);
  }
  getScissor(out=new Vector4()) {
    const v=this._scissor;
    out.x=v.x;
    out.y=v.y;
    out.width=v.z;
    out.height=v.w;
    return out;
  }
  setScissorTest(enabled) { this._scissorTest=enabled; }
  getScissorTest() { return this._scissorTest; }
}

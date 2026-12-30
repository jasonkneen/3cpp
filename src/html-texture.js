import { Texture } from "./render-target.js";

// Keep the source element in the application's DOM. A private drawable
// subtree allows the same element to feed more than one renderer.
function styledCopy(element) {
  const copy = element.cloneNode(true);
  const originals = [element,...element.querySelectorAll("*")];
  const clones = [copy,...copy.querySelectorAll("*")];
  for (let i=0; i<clones.length; ++i) {
    const src = originals[i], dst = clones[i];
    if (dst.matches("script,style,link,iframe,object,embed")) { dst.remove(); continue; }
    for (const a of [...dst.attributes]) if (/^on/i.test(a.name)) dst.removeAttribute(a.name);
    if (src.isConnected && dst.style) {
      const style = src.ownerDocument.defaultView.getComputedStyle(src);
      for (const name of style) dst.style.setProperty(name,style.getPropertyValue(name));
    }
    if (src.localName === "canvas") dst.getContext("2d")?.drawImage(src,0,0);
    if (src.localName === "input" || src.localName === "textarea") dst.value = src.value;
  }
  Object.assign(copy.style,{margin:"0",position:"relative",top:"0",left:"0",transform:"none"});
  copy.setAttribute("drawable","");
  return copy;
}

export class HTMLTexture extends Texture {
  isHTMLTexture = true;
  generateMipmaps = false;
  #surface;
  #parent;
  #observe;
  #resize;
  #generation = 0;
  #active = false;
  #onChange = () => this.update();
  constructor(element,...options) {
    super(element,...options);
    this.needsUpdate = true;
    if (element?.ownerDocument) this.update();
  }
  clone() {
    return new HTMLTexture().copy(this);
  }
  copy(other) {
    this.#detach();
    super.copy(other);
    this.update();
    return this;
  }
  get canvas() {
    if (!this.#active) this.update();
    return this.#surface;
  }
  update() {
    const el = this.image, doc = el?.ownerDocument;
    if (!doc) return;
    if (!this.#active) {
      this.#active = true;
      const c = this.#surface = doc.createElement("canvas");
      const view = doc.defaultView;
      if (view.MutationObserver) {
        this.#observe = new view.MutationObserver(this.#onChange);
        this.#observe.observe(el,{attributes:true,childList:true,subtree:true,characterData:true});
      }
      if (view.ResizeObserver) {
        this.#resize = new view.ResizeObserver(this.#onChange);
        this.#resize.observe(el);
      }
      el.addEventListener("input",this.#onChange);
      el.addEventListener("load",this.#onChange,true);
      this.#parent = el.parentNode;
      if (this.#parent?.requestPaint) this.#parent.addEventListener("paint",this.#onChange);
      c.setAttribute("layoutsubtree","");
      c.setAttribute("content","drawable");
      c.setAttribute("aria-hidden","true");
      c.inert = true;
      // The browser needs to lay out this subtree for drawElementImage.
      c.style.cssText = "position:fixed;left:0;top:0;z-index:-2147483648;pointer-events:none;opacity:.0001";
    }
    const canvas = this.#surface, ctx = canvas.getContext("2d");
    const token = ++this.#generation;
    const w = el.offsetWidth || parseInt(el.style.width) || el.width || 1;
    const h = el.offsetHeight || parseInt(el.style.height) || el.height || 1;
    const copy = styledCopy(el);
    const paint = (image, draw) => {
      if (token !== this.#generation) return;
      ctx.clearRect(0,0,w,h);
      draw.call(ctx,image,0,0);
      this.needsUpdate = true;
      this.dispatchEvent({type:"paint"});
    };
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (ctx.drawElementImage && canvas.requestPaint) {
      canvas.onpaint = () => paint(copy,ctx.drawElementImage);
      canvas.replaceChildren(copy);
      if (!canvas.isConnected) (doc.body ?? doc.documentElement).appendChild(canvas);
      canvas.requestPaint();
    } else {
      // Browsers without drawable DOM support can rasterize a self-contained
      // SVG image. No pixel readback or remote resource fetch is required.
      const xml = new doc.defaultView.XMLSerializer().serializeToString(copy);
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+
        '"><foreignObject width="100%" height="100%">'+xml+'</foreignObject></svg>';
      const image = doc.createElement("img");
      image.onload = () => paint(image,ctx.drawImage);
      image.onerror = () => this.dispatchEvent({type:"error"});
      image.src = "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
    }
  }
  #detach() {
    if (!this.#active) return;
    this.#active = false;
    ++this.#generation;
    this.#observe?.disconnect();
    this.#resize?.disconnect();
    this.image?.removeEventListener("input",this.#onChange);
    this.image?.removeEventListener("load",this.#onChange,true);
    this.#parent?.removeEventListener("paint",this.#onChange);
    this.#parent = null;
    this.#surface.onpaint = null;
    this.#surface.remove();
    this.#surface = null;
  }
  dispose() {
    this.#detach();
    super.dispose();
  }
}

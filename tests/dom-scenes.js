export async function measure(T,backend,grab) {
  const r = new T[backend]({antialias:false,preserveDrawingBuffer:true});
  await r.init?.();
  r.setSize(32,32);
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z = 3;
  const material = new T.MeshBasicMaterial();
  const s = new T.Scene().add(new T.Mesh(new T.PlaneGeometry(2,2),material));
  const element = document.createElement("div");
  element.style.cssText = "display:block;width:16px;height:16px;background:rgb(255,0,0)";
  document.body.append(element);
  const html = new T.HTMLTexture(element);
  const paint = () => new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>reject(Error("Missing HTML paint event")),5000);
    const done = () => {
      clearTimeout(timer);
      html.removeEventListener("paint",done);
      resolve();
    };
    html.addEventListener("paint",done);
  });
  const frame = () => {
    // Only the test's final screenshot can read back to JavaScript.
    const original = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = ()=>{throw Error("Unexpected CPU copy");};
    try { r.render(s,camera); }
    finally { CanvasRenderingContext2D.prototype.getImageData = original; }
    const pixels = grab(r,32);
    return [8,24].map(y=>pixels.slice(4*(y*32+16),4*(y*32+16)+3));
  };
  await paint();
  material.map = html;
  const before = frame();
  element.style.background = "rgb(0,255,0)";
  element.style.width = "32px";
  for (let i=0; i<4; ++i) {
    await paint();
    if (html.canvas.width === 32) break;
  }
  const after = frame();
  const current = html.canvas;
  html.dispose();
  const detached = !current.isConnected && element.parentNode === document.body;
  element.remove();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "red";
  ctx.fillRect(0,0,32,16);
  ctx.fillStyle = "lime";
  ctx.fillRect(0,16,32,16);
  material.map = new T.CanvasTexture(canvas);
  const regular = frame();
  material.map.flipY = false;
  material.map.needsUpdate = true;
  const reversed = frame();
  material.map.dispose();
  const img = new Image();
  img.src = canvas.toDataURL();
  await img.decode();
  material.map = new T.Texture(img);
  material.map.needsUpdate = true;
  const image = frame();
  material.map.dispose();
  let video;
  if (typeof VideoFrame === "function") {
    const source = new VideoFrame(canvas,{timestamp:0});
    material.map = new T.VideoFrameTexture();
    material.map.setFrame(source);
    video = frame();
    material.map.dispose();
    source.close();
  }
  const leaked = r.info.memory.textures;
  r.dispose();
  return {before,after,detached,regular,reversed,image,video,leaked};
}

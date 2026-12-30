export function createCanvasElement() {
  const canvas = document.createElementNS?.("http://www.w3.org/1999/xhtml","canvas") ??
    document.createElement("canvas");
  if (canvas.style) canvas.style.display = "block";
  return canvas;
}
function drawImage(image) {
  const canvas = createCanvasElement();
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (image.data) {
    const dst = context.createImageData(image.width,image.height);
    dst.data.set(image.data);
    context.putImageData(dst,0,0);
  } else context.drawImage(image,0,0);
  return canvas;
}
export class ImageUtils {
  static getDataURL(image) {
    if (image.src?.startsWith("data:") || typeof document === "undefined") return image.src;
    const canvas = image.toDataURL ? image : drawImage(image);
    return canvas.width > 2048 || canvas.height > 2048 ?
      canvas.toDataURL("image/jpeg",.6) : canvas.toDataURL("image/png");
  }
  static sRGBToLinear(image) {
    const {width,height} = image;
    const canvas = image.data ? null : drawImage(image);
    const ctx = canvas?.getContext("2d");
    const pixels = ctx?.getImageData(0,0,width,height);
    const data = pixels?.data ?? image.data.slice();
    const scale = data.BYTES_PER_ELEMENT === 1 ? 255 : 1;
    for (let i = 0; i < data.length; ++i) {
      const x = data[i] / scale;
      const linear = x <= .04045 ? x / 12.92 : ((x+.055)/1.055) ** 2.4;
      data[i] = scale === 1 ? linear : Math.round(linear*scale);
    }
    if (!canvas) return {data,width,height};
    ctx.putImageData(pixels,0,0);
    return canvas;
  }
}

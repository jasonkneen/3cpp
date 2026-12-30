import { Texture, LinearFilter } from "./core.js";

export class StorageTexture extends Texture {
  isStorageTexture = true;
  constructor(width = 1, height = 1) {
    super({ width, height });
    this.minFilter = LinearFilter;
  }
  setSize(width, height) {
    const image = this.image;
    if (width === image.width && height === image.height) return;
    this.image = { width, height };
    this.dispose();
  }
}

class StorageLayers extends StorageTexture {
  constructor(width = 1, height = 1, depth = 1) {
    super(width, height);
    this.image.depth = depth;
  }
  setSize(width, height, depth = this.image.depth) {
    const image = this.image;
    if (width === image.width && height === image.height && depth === image.depth) return;
    this.image = { width, height, depth };
    this.dispose();
  }
}
export class Storage3DTexture extends StorageLayers {
  isStorage3DTexture = true;
  is3DTexture = true;
}
export class StorageArrayTexture extends StorageLayers {
  isArrayTexture = true;
}

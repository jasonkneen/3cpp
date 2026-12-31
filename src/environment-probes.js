import { CubeRenderTarget, PMREMGenerator } from "./resources.js";
import { CubeReflectionMapping, CubeRefractionMapping, EquirectangularRefractionMapping } from "./constants.js";

// Resources are renderer-local. Share a filtered probe between graphs but
// never its attachments across devices. A GPU capture has a separate revision
// from a texture upload, and either can invalidate an existing probe.
export class EnvironmentProbes {
  constructor(renderer) {
    this.renderer=renderer;
    this.generator=new PMREMGenerator(renderer);
    this.converted=new Map();
    this.filtered=new Map();
  }
  get(source,filter) {
    if (!source?.isTexture) return null;
    if (filter ? source.isPMREMTexture : source.isCubeTexture) return source;
    const {image,version,pmremVersion}=source;
    if (source.isCubeTexture ? image?.length!==6 || !Array.from(image).every(Boolean) :
        !(image?.width>0 && image.height>0)) return null;
    const cache=filter ? this.filtered : this.converted;
    let entry=cache.get(source);
    if (!entry || entry.version!==version || entry.revision!==pmremVersion) {
      let target=entry?.target;
      if (filter) {
        target=source.isCubeTexture ? this.generator.fromCubemap(source,target) :
          this.generator.fromEquirectangular(source,target);
      } else {
        target ??= new CubeRenderTarget(image.height);
        target.setSize(image.height);
        target.fromEquirectangularTexture(this.renderer,source);
      }
      if (!entry) {
        const release=()=>{
          source.removeEventListener("dispose",release);
          cache.delete(source);
          target.dispose();
        };
        entry={target,release};
        cache.set(source,entry);
        source.addEventListener("dispose",release);
      }
      entry.version=version;
      entry.revision=pmremVersion;
      target.texture.pmremVersion=pmremVersion;
    }
    const result=entry.target.texture;
    if (!filter) result.mapping=source.mapping===EquirectangularRefractionMapping ?
      CubeRefractionMapping : CubeReflectionMapping;
    return result;
  }
  dispose() {
    for (const cache of [this.filtered,this.converted])
      for (const entry of cache.values()) entry.release();
    this.generator.dispose();
  }
}

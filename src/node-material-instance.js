import { Material } from "./core.js";

// Instances share their source graph, but the source's uniform inputs
// (including userData references) are resolved against the current draw.
export class NodeMaterialInstance extends Material {
  constructor(source) {
    if (!source?.isNodeMaterial) throw TypeError("Expected a NodeMaterial");
    super();
    this.nodeMaterial=source;
    Object.defineProperty(this,"version",{
      configurable:true,get:()=>this.nodeMaterial.version,set() {},
    });
    this.copy(source);
    this.type="NodeMaterialInstance";
    this.isNodeMaterialInstance=true;
  }
  copy(source) {
    if (source.isNodeMaterialInstance) this.nodeMaterial=source.nodeMaterial;
    const keys=new Set(Object.keys(source));
    // Class-specific defaults live on prototypes in 3cpp. Snapshot their
    // values too, without replacing the instance's own methods or identity.
    for (let p=Object.getPrototypeOf(source);p && p!==Material.prototype;p=Object.getPrototypeOf(p))
      for (const key of Object.getOwnPropertyNames(p)) {
        const descriptor=Object.getOwnPropertyDescriptor(p,key);
        if (typeof descriptor.value!=="function") keys.add(key);
      }
    for (const key of keys) {
      if (["id","uuid","_uuid","version","_listeners","nodeMaterial","type","userData"].includes(key)) continue;
      if (key.endsWith("Node")) {
        if (!Object.hasOwn(this,key)) Object.defineProperty(this,key,{
          enumerable:true,get:()=>this.nodeMaterial[key],
        });
      } else this[key]=source[key];
    }
    this.userData=Object.fromEntries(Object.entries(source.userData).map(([key,value])=>
      [key,value?.clone && !value.isTexture ? value.clone() : value]));
    return this;
  }
  clone() { return new NodeMaterialInstance(this.nodeMaterial).copy(this); }
  customProgramCacheKey() { return this.nodeMaterial.uuid+","+this.nodeMaterial.version; }
  build(builder) { return this.nodeMaterial.build(builder); }
}

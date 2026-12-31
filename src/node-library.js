import {
  MeshPhongNodeMaterial, MeshStandardNodeMaterial, MeshPhysicalNodeMaterial, MeshToonNodeMaterial,
  MeshBasicNodeMaterial, MeshLambertNodeMaterial, MeshNormalNodeMaterial, MeshMatcapNodeMaterial,
  LineBasicNodeMaterial, PointsNodeMaterial, ShadowNodeMaterial,
} from "./core.js";
import { LineDashedNodeMaterial, SpriteNodeMaterial } from "./objects.js";
import {
  linearToneMapping, reinhardToneMapping, cineonToneMapping, acesFilmicToneMapping,
  agxToneMapping, neutralToneMapping,
} from "./tsl-color.js";
import {
  LinearToneMapping, ReinhardToneMapping, CineonToneMapping, ACESFilmicToneMapping,
  AgXToneMapping, NeutralToneMapping,
} from "./constants.js";

const builtins={
  MeshPhongMaterial:MeshPhongNodeMaterial, MeshStandardMaterial:MeshStandardNodeMaterial,
  MeshPhysicalMaterial:MeshPhysicalNodeMaterial, MeshToonMaterial:MeshToonNodeMaterial,
  MeshBasicMaterial:MeshBasicNodeMaterial, MeshLambertMaterial:MeshLambertNodeMaterial,
  MeshNormalMaterial:MeshNormalNodeMaterial, MeshMatcapMaterial:MeshMatcapNodeMaterial,
  LineBasicMaterial:LineBasicNodeMaterial, LineDashedMaterial:LineDashedNodeMaterial,
  PointsMaterial:PointsNodeMaterial, SpriteMaterial:SpriteNodeMaterial, ShadowMaterial:ShadowNodeMaterial,
};

function transfer(source,result) {
  // Material references, textures and color objects stay live. The converted
  // material keeps its own draw-cache identity and node-specific type.
  for (const key of Object.keys(source)) {
    if (key!=="id" && key!=="type" && key!=="_uuid") result[key]=source[key];
  }
  result.uuid=source.uuid;
  return result;
}

class NodeLibrary {
  constructor() {
    this.materialNodes=new Map();
    this.toneMappingNodes=new Map();
    this._converted=new WeakMap();
    this.addToneMapping(linearToneMapping,LinearToneMapping);
    this.addToneMapping(reinhardToneMapping,ReinhardToneMapping);
    this.addToneMapping(cineonToneMapping,CineonToneMapping);
    this.addToneMapping(acesFilmicToneMapping,ACESFilmicToneMapping);
    this.addToneMapping(agxToneMapping,AgXToneMapping);
    this.addToneMapping(neutralToneMapping,NeutralToneMapping);
  }
  addType(nodeClass,type,library) {
    if (library.has(type)) return;
    if (typeof nodeClass!=="function") throw TypeError("Expected a node constructor or shader function");
    if (typeof type==="function" || typeof type==="object") throw TypeError("Expected a material or tone mapping identifier");
    library.set(type,nodeClass);
  }
  addMaterial(nodeClass,type) { this.addType(nodeClass,type,this.materialNodes); }
  getMaterialNodeClass(type) { return this.materialNodes.get(type) ?? null; }
  addToneMapping(fn,type) { this.addType(fn,type,this.toneMappingNodes); }
  getToneMappingFunction(type) { return this.toneMappingNodes.get(type) ?? null; }
  addLight(nodeClass,lightClass) { lightClass.registerNode(nodeClass); }
  getLightNodeClass(lightClass) { return lightClass.prototype._lightNode ?? null; }
  fromMaterial(material) {
    if (material.isNodeMaterial) return material;
    const Class=this.getMaterialNodeClass(material.type);
    return Class ? transfer(material,new Class()) : null;
  }
  _forDraw(material) {
    if (!material || material.isNodeMaterial) return material;
    if (material.isLineMaterial && material._lineSurface) return material._lineSurface();
    const Class=this.getMaterialNodeClass(material.type);
    // Built-ins already have native templates, including onBeforeCompile.
    if (!Class || builtins[material.type]===Class) return material;
    let entry=this._converted.get(material);
    if (entry?.Class!==Class) {
      entry?.release();
      const node=new Class();
      const release=()=>{
        this._converted.delete(material);
        material.removeEventListener("dispose",release);
        node.dispose();
      };
      material.addEventListener("dispose",release);
      this._converted.set(material,entry={Class,node,release});
    }
    return transfer(material,entry.node);
  }
}
export class BasicNodeLibrary extends NodeLibrary {}
export class StandardNodeLibrary extends NodeLibrary {
  constructor() {
    super();
    for (const [type,Class] of Object.entries(builtins)) this.addMaterial(Class,type);
  }
}

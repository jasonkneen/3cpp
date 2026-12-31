// Material dictionaries use the same deserializers as ObjectLoader.
import { Loader, FileLoader } from "./loaders.js";
import {
  Material,
  MeshBasicMaterial,
  NodeMaterial, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial,
  MeshLambertNodeMaterial, MeshPhongNodeMaterial, MeshMatcapNodeMaterial, MeshNormalNodeMaterial,
  MeshToonNodeMaterial, PointsNodeMaterial, LineBasicNodeMaterial, ShadowNodeMaterial,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  MeshToonMaterial,
  ShadowMaterial, MeshNormalMaterial, MeshMatcapMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  LineBasicMaterial,
  PointsMaterial,
} from "./core.js";
import { Line2NodeMaterial, LineMaterial } from "./line-material.js";
import { VolumeNodeMaterial } from "./volume-material.js";
import { MeshSSSNodeMaterial } from "./sss-material.js";
import { LineDashedNodeMaterial, SpriteNodeMaterial, LineDashedMaterial, SpriteMaterial } from "./objects.js";
import { MeshDepthMaterial, MeshDistanceMaterial, RawShaderMaterial, ShaderMaterial } from "./resources.js";

const customMaterials = {};

const materialLib = {
  NodeMaterial, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial,
  MeshLambertNodeMaterial, MeshPhongNodeMaterial, MeshMatcapNodeMaterial, MeshNormalNodeMaterial,
  MeshToonNodeMaterial, PointsNodeMaterial, LineBasicNodeMaterial, ShadowNodeMaterial,
  LineDashedNodeMaterial, SpriteNodeMaterial, MeshSSSNodeMaterial, VolumeNodeMaterial,
  SpriteMaterial, LineMaterial, Line2NodeMaterial,
  MeshDepthMaterial, MeshDistanceMaterial, RawShaderMaterial,
  ShaderMaterial,
  PointsMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MeshPhongMaterial,
  MeshToonMaterial,
  ShadowMaterial, MeshNormalMaterial, MeshMatcapMaterial,
  MeshLambertMaterial,
  MeshBasicMaterial,
  LineDashedMaterial,
  LineBasicMaterial,
  Material,
};

export class MaterialLoader extends Loader {
  constructor(manager) {
    super(manager);
    this.textures = {};
  }
  load(url, onLoad, onProgress, onError) {
    const scope = this;
    const loader = new FileLoader(scope.manager);
    loader.setPriority(scope.priority);
    loader.setCache(scope.cache);
    loader.setPath(scope.path);
    loader.setRequestHeader(scope.requestHeader);
    loader.setWithCredentials(scope.withCredentials);
    loader.load(
      url,
      function (text) {
        try {
          onLoad(scope.parse(JSON.parse(text)));
        } catch (e) {
          if (onError) onError(e);
          else console.error(e);
          scope.manager.itemError(url);
        }
      },
      onProgress,
      onError,
    );
  }
  parse(json) {
    const material = this.createMaterialFromType(json.type);
    material.fromJSON(json, this.textures);
    return material;
  }
  setTextures(value) {
    this.textures = value;
    return this;
  }
  createMaterialFromType(type) {
    return MaterialLoader.createMaterialFromType(type);
  }
  static createMaterialFromType(type) {
    const lib = { ...materialLib, ...customMaterials };
    const MaterialType = Object.hasOwn(lib,type) ? lib[type] : undefined;
    if (MaterialType === undefined) {
      console.warn(
        `MaterialLoader: Unknown material type "${type}". Use .registerMaterial() before starting the deserialization process.`,
      );
      return new Material();
    }
    return new MaterialType();
  }
  static registerMaterial(type, materialClass) {
    customMaterials[type] = materialClass;
  }
}

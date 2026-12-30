// MaterialLoader from three 0.188's src/loaders/MaterialLoader.js. The
// material-type dictionary only lists classes this repo already exports;
// RawShaderMaterial, ShadowMaterial, MeshNormalMaterial,
// MeshDistanceMaterial and MeshMatcapMaterial (materials' work, not yet
// landed as of this commit) fall back to the same "unknown type" warning
// three itself gives an unregistered type, until they're added below --
// see the MaterialLoader caveat in tools/port-notes.mjs.
import { Loader, FileLoader } from "./loaders.js";
import {
  Material,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  MeshToonMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  LineBasicMaterial,
  PointsMaterial,
} from "./core.js";
import { LineDashedMaterial, SpriteMaterial } from "./objects.js";
import { MeshDepthMaterial, ShaderMaterial } from "./resources.js";

const customMaterials = {};

const materialLib = {
  SpriteMaterial,
  MeshDepthMaterial,
  ShaderMaterial,
  PointsMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MeshPhongMaterial,
  MeshToonMaterial,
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
    const MaterialType = lib[type];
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

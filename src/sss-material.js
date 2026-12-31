import { MeshPhysicalNodeMaterial } from "./core.js";
import { float } from "./tsl-core.js";

export class MeshSSSNodeMaterial extends MeshPhysicalNodeMaterial {
  type = "MeshSSSNodeMaterial";
  constructor(opts) {
    super(opts);
    this.thicknessColorNode ??= null;
    this.thicknessDistortionNode ??= float(.1);
    this.thicknessAmbientNode ??= float(0);
    this.thicknessAttenuationNode ??= float(.1);
    this.thicknessPowerNode ??= float(2);
    this.thicknessScaleNode ??= float(10);
  }
  get useSSS() { return this.thicknessColorNode!==null; }
}

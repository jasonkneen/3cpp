import { Node, positionView } from "./tsl-core.js";
import { clipTests, clipWrites } from "./clipping.js";

// Schedule the writes after the vertex projection and the opacity change
// after the last color assignment. Both stages use the same plane upload.
export class ClippingNode extends Node {
  static DEFAULT="default";
  static ALPHA_TO_COVERAGE="alphaToCoverage";
  static HARDWARE="hardware";
  static get type() { return "ClippingNode"; }
  constructor(scope=ClippingNode.DEFAULT) {
    super("void",[],builder=>builder.build(this.setup(builder)),true);
    this.scope=scope;
  }
  isCacheable() { return false; }
  setup(builder) {
    const {intersectionPlanes:intersection=[],unionPlanes:union=[]}=builder.clippingContext ?? {};
    this.position=positionView;
    this.hardwareClipping=builder.hardwareClipping;
    if (this.scope===ClippingNode.HARDWARE) return this.setupHardwareClipping(union,builder);
    if (this.scope===ClippingNode.ALPHA_TO_COVERAGE) return this.setupAlphaToCoverage(intersection,union);
    return this.setupDefault(intersection,union);
  }
  setupDefault(intersection,union) {
    return fragmentClip(intersection,union,this.hardwareClipping,false);
  }
  setupAlphaToCoverage(intersection,union) {
    return fragmentClip(intersection,union,this.hardwareClipping,true);
  }
  setupHardwareClipping(union,builder) {
    const count=union.length;
    if (count && count<=8 && builder.isAvailable("clipDistance")) builder.enableHardwareClipping(count);
    return new Node("void",[],s=>{
      if (s.hardwareClipping && count)
        (s.link.clipProgram ??= {}).writes=clipWrites(count,s.getClipDistance());
      return "";
    },true);
  }
}

function fragmentClip(intersection,union,hardware,alpha) {
  const tests=clipTests(union.length,intersection.length,hardware,alpha);
  return new Node("void",[],s=>{
    if (s.materialClipping) {
      (s.link.clipProgram ??= {}).tests=tests;
    } else if (!s.vertex && !s.compute) {
      // Explicit nodes are statements. Keep them inside the calling branch
      // and expose the changed alpha to subsequent reads of diffuseColor.
      const finish=alpha ? "diffuseColor.a*=cppOpacity;if(diffuseColor.a<=0.)discard;" : "";
      s.lines.push("{"+tests.test+finish+"}");
    }
    return "";
  },true);
}

export const clipping=()=>new ClippingNode();
export const clippingAlpha=()=>new ClippingNode(ClippingNode.ALPHA_TO_COVERAGE);
export const hardwareClipping=()=>new ClippingNode(ClippingNode.HARDWARE);

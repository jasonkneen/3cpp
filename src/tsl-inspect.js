import { Events } from "./geometry.js";
import { Node, addMethodChaining, nodeObject } from "./tsl-core.js";

// Extension points used by devtools. The renderer owns the frame, including
// its nested render/compute scopes, so resolve it on each access.
export class InspectorBase extends Events {
  constructor() {
    super();
    this._renderer=null;
    this.currentFrame=null;
    this.isRunning=false;
    this.enabled=true;
  }
  get nodeFrame() { return this._renderer?.nodeFrame ?? null; }
  setRenderer(renderer) { this._renderer=renderer; return this; }
  getRenderer() { return this._renderer; }
  begin() { this.isRunning=true; }
  finish() { this.isRunning=false; }
  inspect() {}
  computeAsync() {}
  beginCompute() {}
  finishCompute() {}
  beginRender() {}
  finishRender() {}
  copyTextureToTexture() {}
  copyFramebufferToTexture() {}
  dispose() {
    if (this.isRunning) this.finish();
    super.dispose();
  }
}

export class InspectorNode extends Node {
  static get type() { return "InspectorNode"; }
  constructor(node,name="",callback=null) {
    super(node.nodeType,[node],s=>s.build(node),true);
    Object.assign(this,{node,name,callback,updateType:"frame",isInspectorNode:true});
  }
  getName() { return this.name || this.node.name; }
  generateNodeType(builder) { return this.node.getNodeType(builder); }
  update(frame) { frame.renderer.inspector.inspect(this); }
}
export function inspect(value,name="",callback=null) {
  const node=nodeObject(value);
  node._inspectorNode=new InspectorNode(node,name,callback);
  return node;
}
addMethodChaining("toInspector",inspect);

export class BuiltinNode extends Node {
  constructor(name) {
    super("float",[],s=>this.generate(s),true);
    this.name=name;
    this.isBuiltinNode=true;
  }
  isCacheable() { return false; }
  generate() { return this.name; }
}
export const builtin=name=>new BuiltinNode(name);

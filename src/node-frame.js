// A shared animation tick may contain several draws, compute dispatches and
// nested passes. References keyed by frame survive all of them. Render-scoped
// callbacks get a fresh id per pass, even for two views of the same scene.
export class NodeFrame {
  constructor() {
    this.time = this.deltaTime = this.frameId = this.renderId = 0;
    this.renderer = this.material = this.camera = this.object = this.scene = this.compute = null;
    this.updateMap = new WeakMap();
    this.updateBeforeMap = new WeakMap();
    this.updateAfterMap = new WeakMap();
  }
  update(now = performance.now()) {
    this.frameId++;
    this.deltaTime = Math.max(0,now - (this.lastTime ?? now))/1000;
    this.time += this.deltaTime;
    this.lastTime = now;
  }
  _call(node,scope,map,method) {
    if (scope === "none" || !scope) return;
    // Separate property nodes may point to the same renderer or material.
    const key = node.isReferenceNode ? node : node.updateReference(this) ?? node;
    if (scope === "object") {
      node[method](this);
      return;
    }
    const id = scope === "frame" ? "frameId" : "renderId";
    let state = map.get(key);
    if (!state) map.set(key,state={frameId:0,renderId:0});
    if (state[id] === this[id]) return;
    // Mark an in-progress call before invoking user code. A frame callback
    // that renders a texture must not re-enter itself through that scene.
    const previous = state[id];
    state[id] = this[id];
    try {
      if (node[method](this) === false) state[id] = previous;
    } catch (error) {
      state[id] = previous;
      throw error;
    }
  }
  updateBeforeNode(node) { this._call(node,node.getUpdateBeforeType(this),this.updateBeforeMap,"updateBefore"); }
  updateNode(node) { this._call(node,node.getUpdateType(this),this.updateMap,"update"); }
  updateAfterNode(node) { this._call(node,node.getUpdateAfterType(this),this.updateAfterMap,"updateAfter"); }
  before(nodes) {
    for (const node of nodes) this.updateBeforeNode(node);
    for (const node of nodes) this.updateNode(node);
  }
  after(nodes) {
    for (const node of nodes) this.updateAfterNode(node);
  }
}

let nextCache = 0;
export class NodeCache {
  constructor(parent=null) {
    this.id = nextCache++;
    this.nodesData = new WeakMap();
    this.parent = parent;
  }
  getData(node) {
    const value = this.nodesData.get(node);
    return value === undefined && this.parent ? this.parent.getData(node) : value;
  }
  setData(node,data) { this.nodesData.set(node,data); }
}
export class NodeAttribute {
  constructor(name,type,node=null) { Object.assign(this,{name,type,node,isNodeAttribute:true}); }
}
export class NodeUniform {
  constructor(name,type,node) { Object.assign(this,{name,type,node,isNodeUniform:true}); }
  get value() { return this.node.value; }
  set value(value) { this.node.value=value; }
  get id() { return this.node.id; }
  get groupNode() { return this.node.groupNode; }
}
export class NodeCode {
  constructor(name,type,code="") { Object.assign(this,{name,type,code}); }
}
export class NodeVar {
  constructor(name,type,readOnly=false,count=null,local=false) {
    Object.assign(this,{name,type,readOnly,count,local,isNodeVar:true});
  }
}
export class NodeVarying extends NodeVar {
  constructor(name,type,interpolationType=null,interpolationSampling=null) {
    super(name,type);
    Object.assign(this,{interpolationType,interpolationSampling,isNodeVarying:true,needsInterpolation:false});
  }
}

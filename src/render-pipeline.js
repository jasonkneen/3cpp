import {
  Mesh, NodeMaterial, OrthographicCamera, BufferGeometry, Float32BufferAttribute,
} from "./core.js";
import { vec4 } from "./tsl.js";

// A single oversized triangle avoids diagonal seams from interpolated UVs.
export class QuadMesh extends Mesh {
  isQuadMesh = true;
  constructor(material = null) {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position",new Float32BufferAttribute([-1,3,0,-1,-1,0,3,-1,0],3));
    geometry.setAttribute("uv",new Float32BufferAttribute([0,-1,0,1,2,1],2));
    super(geometry,material);
    this.camera = new OrthographicCamera(-1,1,1,-1,0,1);
    this.frustumCulled = false;
  }
  render(renderer) { renderer.render(this,this.camera); }
  async renderAsync(renderer) { await renderer.init?.(); this.render(renderer); }
  dispose() { this.geometry.dispose(); }
}

function quadFor(node) {
  return new QuadMesh(new NodeMaterial({
    fragmentNode:node, depthTest:false, depthWrite:false, fog:false,
  }));
}

export class RenderPipeline {
  constructor(renderer,outputNode = vec4(0,0,1,1)) {
    this.renderer = renderer;
    this.outputNode = outputNode;
    this.outputColorTransform = true;
    this.needsUpdate = true;
    this._quad = quadFor(outputNode);
    this._quad._renderPipeline = this;
  }
  render() {
    const {renderer,outputNode,_quad:quad} = this;
    const material = quad.material;
    if (this.needsUpdate || material.fragmentNode !== outputNode ||
        material.outputColorTransform !== this.outputColorTransform) {
      material.fragmentNode = outputNode;
      material.outputColorTransform = this.outputColorTransform;
      material.needsUpdate = true;
      this.needsUpdate = false;
    }
    const prev = renderer.getMRT();
    try {
      renderer.setMRT(null);
      quad.render(renderer);
    } finally { renderer.setMRT(prev); }
  }
  async renderAsync() { await this.renderer.init?.(); this.render(); }
  dispose() {
    this._quad.material.dispose();
    this._quad.dispose();
  }
}
export class PostProcessing extends RenderPipeline {}

// Restore state in reverse order even when the inner shader fails to build.
export function drawNodePass(renderer,pass) {
  const target = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
  const mrt = renderer.getMRT(), autoClear = renderer.autoClear;
  const layerMask = pass.camera?.layers.mask;
  try {
    renderer.autoClear = true;
    renderer.setMRT(pass.mrt ?? null);
    renderer.setRenderTarget(pass.renderTarget);
    if (pass.isRTTNode) {
      pass.quadMesh ??= quadFor(pass.node);
      if (pass.quadMesh.material.fragmentNode !== pass.node) {
        pass.quadMesh.material.fragmentNode = pass.node;
        pass.quadMesh.material.needsUpdate = true;
      }
      pass.quadMesh.render(renderer);
    } else {
      if (pass.layers) pass.camera.layers.mask = pass.layers.mask;
      renderer.render(pass.scene, pass.camera);
    }
  } finally {
    if (pass.camera) pass.camera.layers.mask = layerMask;
    renderer.autoClear = autoClear;
    renderer.setMRT(mrt);
    renderer.setRenderTarget(target,face,mip);
  }
}

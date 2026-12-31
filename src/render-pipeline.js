import {
  Mesh, NodeMaterial, OrthographicCamera, BufferGeometry, Float32BufferAttribute,
} from "./core.js";
import {
  vec2, vec4, output, positionGeometry, uniform, texture, cubeTexture, equirectUV, viewportUV,
  cameraProjectionMatrixInverse, cameraWorldMatrix, backgroundRotation, backgroundIntensity,
} from "./tsl.js";
import { UVMapping } from "./render-target.js";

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
  isRenderPipeline = true;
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
  async renderAsync(...args) { await this.renderer.init?.(); return this.render(...args); }
  dispose() {
    this._quad.material.dispose();
    this._quad.dispose();
  }
}
export class PostProcessing extends RenderPipeline {}

// Direct pipelines splice the graph into each draw. Only the initiating
// output view uses the graph. Shadow maps, RTTs and reflection views have
// their own linear outputs, even when they render the same scene.
let nextPipelineVersion=1;
export class DirectRenderPipeline extends RenderPipeline {
  isDirectRenderPipeline=true;
  constructor(renderer,outputNode=output) { super(renderer,outputNode); }
  render(scene,camera) {
    const {renderer}=this;
    if (this.needsUpdate || this._output!==this.outputNode ||
        this._transform!==this.outputColorTransform || this._context!==renderer.contextNode) {
      this._version=nextPipelineVersion++;
      this._output=this.outputNode;
      this._transform=this.outputColorTransform;
      this._context=renderer.contextNode;
      this.needsUpdate=false;
    }
    const previous=renderer._directPipeline;
    const depth=renderer._nodeDepth+1+(camera.isArrayCamera ? 1 : 0);
    const events=new Set();
    renderer._directPipeline={pipeline:this,scene,depth,events};
    try {
      renderer.render(scene,camera);
    } finally {
      renderer._directPipeline=previous;
      for (const event of events)
        if (event.eventType==="afterRenderPipeline") event.callback();
    }
  }
}

// A solid clear cannot evaluate a graph. Use the same full-viewport
// triangle for procedural backgrounds and for a direct pipeline's clear.
export function backgroundMesh(renderer,scene,direct) {
  const source=scene.backgroundNode ?? (direct ? scene.background : null);
  if (!source) return null;
  const blend=renderer.xr.getEnvironmentBlendMode();
  if (source.isColor && (blend==="additive" || blend==="alpha-blend")) return null;
  const meshes=renderer._backgroundMeshes ??= new WeakMap();
  let mesh=meshes.get(source);
  if (!mesh) {
    const clip=vec4(viewportUV.mul(vec2(2,-2)).add(vec2(-1,1)),1,1);
    const view=cameraProjectionMatrixInverse.mul(clip);
    const ray=backgroundRotation.mul(cameraWorldMatrix.mul(vec4(view.xyz,0))).xyz.normalize();
    const color=source.isNode ? source : source.isColor ? uniform(source) :
      source.isCubeTexture ? cubeTexture(source,ray) :
      texture(source,source.mapping===UVMapping ? viewportUV.flipY() : equirectUV(ray));
    const node=vec4(color).mul(backgroundIntensity).context({
      getUV:sample=>sample.value?.isCubeTexture ? ray : viewportUV.flipY(),
    });
    mesh=quadFor(node);
    mesh.material.vertexNode=vec4(positionGeometry.xy,1,1);
    mesh.material.allowOverride=false;
    meshes.set(source,mesh);
  }
  return mesh;
}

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

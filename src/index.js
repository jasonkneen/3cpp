import { wasm } from "./native.js";
import { makeRenderer } from "./renderer.js";
import { connect } from "./webgl.js";
import { connectGPU, nativeGPU } from "#webgpu";
export * from "./core.js";
export * as TSL from "./tsl-runtime.js";
export { ReflectorNode } from "./tsl-reflector.js";
export * from "./storage-attributes.js";
export { CanvasTarget } from "./canvas-target.js";
export { ReadbackBuffer } from "./readback.js";
export { PMREMNode, CubeMapNode } from "./tsl-environment.js";
export * from "./node-frame.js";
export { StandardDrawingPipeline } from "./drawing-pipeline.js";
export { BasicNodeLibrary, StandardNodeLibrary } from "./node-library.js";
export { VolumeNodeMaterial } from "./volume-material.js";
export { MeshSSSNodeMaterial } from "./sss-material.js";
export { NodeMaterialInstance } from "./node-material-instance.js";
export { NodeMaterialObserver } from "./tsl-observer.js";
export { RendererUtils } from "./renderer-utils.js";
export * from "./storage-texture.js";
export {
  CodeNode, ExpressionNode, FunctionCallNode, FunctionNode, FunctionOverloadingNode, ParameterNode,
  ColorSpaceNode, RendererReferenceNode, RenderOutputNode, ToneMappingNode,
  RotateNode, BitcastNode, BitcountNode, Packed4x8IntegerNode, PackFloatNode, UnpackFloatNode,
  TempNode, ConvertNode, JoinNode, SplitNode, SetNode, FlipNode, ConditionalNode, OperatorNode, MathNode,
  BlendMode, NodeAccess, NodeType, NodeShaderStage, NodeUpdateType, NodeUtils, NodeError, StackTrace,
  defaultBuildStages, defaultShaderStages, shaderStages, vectorComponents,
  RTTNode, PassNode, ToonOutlinePassNode, OutputStructNode, MRTNode,
  BumpMapNode, MaterialNode, NormalMapNode, Object3DNode, ModelNode,
  MaxMipLevelNode, SampleNode, ScreenNode, ViewportDepthNode,
  FrontFacingNode, PointUVNode, VertexColorNode, IndexNode, RangeNode, VelocityNode,
  ViewportTextureNode, ViewportSharedTextureNode, ViewportDepthTextureNode,
  InspectorBase, InspectorNode, BuiltinNode, ClippingNode,
  EventNode, ContextNode, OverrideContextNode, BypassNode, DebugNode, IsolateNode, SubBuildNode,
  ArrayNode, BufferNode, MemberNode, StructNode, StructTypeNode,
  AtomicFunctionNode, BarrierNode, WorkgroupInfoNode, SubgroupFunctionNode,
  ComputeNode, ComputeBuiltinNode, StorageBufferNode, StorageArrayElementNode,
  StorageTextureNode, StorageTexture3DNode,
  Node, NodeBuilder, ArrayElementNode, AssignNode, AttributeNode, BufferAttributeNode,
  ConstNode, CubeTextureNode, InputNode, MaterialReferenceNode, PropertyNode, ReferenceNode,
  ReferenceAttributeNode, ReferenceBaseNode, ReferenceElementNode,
  LoopNode, StackNode, Texture3DNode, TextureNode, TextureSizeNode, UniformArrayNode,
  UniformGroupNode, UniformNode, UserDataNode, VarNode, VaryingNode,
} from "./tsl.js";
export { GLSLNodeParser, NodeFunctionInput } from "./shader-function.js";
export const WebGLRenderer = makeRenderer(nativeGPU ? connectGPU : connect);
export { GLSLNodeBuilder, WGSLNodeBuilder } from "./node-builders.js";
export { Backend, WebGLCapabilities, WebGLBackend, WebGPUBackend, Renderer, WebGPURenderer } from "./backend.js";
export * from "./constants.js";
export * from "./math-extra.js";
export * from "./spatial.js";
export * from "./animation.js";
export * from "./objects.js";
export * from "./tsl-light-sources.js";
export { PointShadowNode } from "./tsl-point-shadow.js";
export { ShadowNode, ShadowBaseNode } from "./tsl-shadow.js";
export { EnvironmentNode, BasicEnvironmentNode } from "./tsl-light-environment.js";
export { PhysicalLightingModel } from "./tsl-physical-light.js";
export { LightsNode, LightingContextNode, Lighting, LightingModel, PhongLightingModel } from "./tsl-light-graph.js";
export { RectAreaLightNode, RectAreaLightTexturesLib, RectAreaLightUniformsLib } from "./rect-area.js";
export { LightProbe, RectAreaLight, IESSpotLight, ProjectorLight } from "./lights.js";
export * from "./resources.js";
export { Controls } from "./controls.js";
export { OrbitControls } from "./orbit.js";
export { MapControls } from "./map-controls.js";
export { TrackballControls } from "./trackball-controls.js";
export { FlyControls } from "./fly-controls.js";
export { FirstPersonControls } from "./first-person-controls.js";
export { PointerLockControls } from "./pointer-lock-controls.js";
export { DragControls } from "./drag-controls.js";
export { GLTFLoader } from "./gltf.js";
export { DRACOLoader, DRACO_GLTF_CONFIG } from "./draco.js";
export * from "./textures.js";
export * from "./compressed.js";
export { WebXRController } from "./xr.js";
export { HTMLTexture } from "./html-texture.js";
export { HDRLoader, RGBELoader } from "./hdr.js";
export { EXRLoader } from "./exr.js";
export { STLLoader } from "./stl.js";
export { STLExporter } from "./stl-exporter.js";
// Named exports take precedence over core.js's own (older, narrower)
// ImageLoader/TextureLoader/LoadingManager/DefaultLoadingManager from its
// `export *` above, with no edit to core.js itself.
export {
  Cache,
  Loader,
  LoadingManager,
  DefaultLoadingManager,
  FileLoader,
  ImageLoader,
  ImageBitmapLoader,
  TextureLoader,
  AnimationLoader,
} from "./loaders.js";
import { mergeWith } from "./weld.js";
export const mergeVertices = (geometry, tolerance = 1e-4) =>
  mergeWith(wasm, geometry, Math.max(Number.EPSILON, tolerance));
export * from "./passes.js";
export { RenderPipeline, DirectRenderPipeline, PostProcessing, QuadMesh } from "./render-pipeline.js";
export class DataUtils {
  static toHalfFloat(value) { return wasm._toHalf(value); }
  static fromHalfFloat(value) { return wasm._fromHalf(value); }
}
export * from "./utils.js";
export * from "./uniforms.js";
export * from "./skeleton.js";
export * from "./lines.js";
export * from "./environment.js";
export * from "./effects.js";
export { SSAOPass, SAOPass } from "./ambient-occlusion.js";
export * from "./legacy.js";
export { toCreasedNormals } from "./buffer-geometry-utils.js";
export * from "./transform.js";
export * from "./helpers.js";
export * from "./cameras.js";
export * from "./audio.js";
export { BezierInterpolant } from "./bezier-interpolant.js";
export { NodeLoader, NodeMaterialLoader } from "./node-loader.js";
export { ObjectLoader, NodeObjectLoader, BufferGeometryLoader } from "./object-loader.js";
export { MaterialLoader } from "./material-loader.js";
export * from "./extra-textures.js";
export { CSM, CSMShadowNode } from "./csm.js";
export * from "./extra-geometry.js";
export { ImprovedNoise } from "./improved-noise.js";
export { radixSort } from "./sort-utils.js";
export { WebGLUtils } from "./webgl-utils.js";

// Hand-kept notes the support table and checker cannot derive from 3cpp's own
// exports. Keep this file small: every entry here is something a human had to
// decide (an addon path to map, or a caveat about a real export). Everything
// that CAN be read from the built bundle (export names, class names) is read
// from dist/3cpp.js and dist/3cpp-tsl.js instead, by tools/port-support-table.mjs.
//
// addonMap: three addon import path -> the 3cpp export it becomes. The path is
// matched after stripping a "three/addons/" or "three/examples/jsm/" prefix and
// the ".js" suffix.
export const addonMap = {
  "lines/Line2":"Line2",
  "lines/LineGeometry":"LineGeometry",
  "lines/LineMaterial":"LineMaterial",
  "lines/LineSegments2":"LineSegments2",
  "lines/LineSegmentsGeometry":"LineSegmentsGeometry",
  "lines/Wireframe":"Wireframe",
  "lines/WireframeGeometry2":"WireframeGeometry2",
  "lines/webgpu/Line2":"Line2",
  "lines/webgpu/LineSegments2":"LineSegments2",
  "lines/webgpu/Wireframe":"Wireframe",
  "lights/RectAreaLightTexturesLib": "RectAreaLightTexturesLib",
  "lights/RectAreaLightUniformsLib": "RectAreaLightUniformsLib",
  "controls/OrbitControls": "OrbitControls",
  "controls/MapControls": "MapControls",
  "controls/TrackballControls": "TrackballControls",
  "controls/FlyControls": "FlyControls",
  "controls/FirstPersonControls": "FirstPersonControls",
  "controls/PointerLockControls": "PointerLockControls",
  "controls/DragControls": "DragControls",
  "controls/TransformControls": "TransformControls",
  "utils/SkeletonUtils": "clone",
  "utils/SortUtils": "radixSort",
  "math/ImprovedNoise": "ImprovedNoise",
  "utils/BufferGeometryUtils": [
    "mergeGeometries",
    "mergeVertices",
    "toCreasedNormals",
  ],
  "loaders/DDSLoader": "DDSLoader",
  "loaders/KTXLoader": "KTXLoader",
  "loaders/GLTFLoader": "GLTFLoader",
  "loaders/DRACOLoader": "DRACOLoader",
  "loaders/HDRLoader": "HDRLoader",
  "loaders/RGBELoader": "RGBELoader",
  "loaders/EXRLoader": "EXRLoader",
  "loaders/STLLoader": "STLLoader",
  "exporters/STLExporter": "STLExporter",
  "postprocessing/EffectComposer": "EffectComposer",
  "postprocessing/Pass": ["Pass", "FullScreenQuad"],
  "csm/CSM": "CSM",
  "csm/CSMShadowNode": "CSMShadowNode",
  "tsl/display/FXAANode": ["FXAANode", "fxaa"],
  "postprocessing/FXAAPass": "FXAAPass",
  "geometries/ConvexGeometry": "ConvexGeometry",
  "geometries/ParametricGeometry": "ParametricGeometry",
  "geometries/RoundedBoxGeometry": "RoundedBoxGeometry",
  "geometries/DecalGeometry": "DecalGeometry",
  "postprocessing/RenderPass": "RenderPass",
  "postprocessing/ShaderPass": "ShaderPass",
  "postprocessing/MaskPass": ["MaskPass", "ClearMaskPass"],
  "postprocessing/ClearPass": "ClearPass",
  "shaders/CopyShader": "CopyShader",
  "postprocessing/OutputPass": "OutputPass",
  "postprocessing/UnrealBloomPass": "UnrealBloomPass",
  "postprocessing/SMAAPass": "SMAAPass",
  "postprocessing/BokehPass": "BokehPass",
  "shaders/FXAAShader": "FXAAShader",
  "environments/RoomEnvironment": "RoomEnvironment",
};

// Multiple addons can export the same name with different constructors.
const addonAliases={
  "lines/webgpu/Line2":{Line2:"WebGPULine2"},
  "lines/webgpu/LineSegments2":{LineSegments2:"WebGPULineSegments2"},
  "lines/webgpu/Wireframe":{Wireframe:"WebGPUWireframe"},
};
export const addonSource=(path,name)=>addonAliases[path]?.[name] ?? name;

export function addonBindings(path) {
  const exported=addonMap[path];
  const names=Array.isArray(exported) ? exported : [exported];
  const result=names.map(name=>{
    const source=addonSource(path,name);
    return source===name ? name : source+" as "+name;
  });
  if (defaultAddonExports[path])
    result.push(addonSource(path,defaultAddonExports[path])+" as default");
  return result.join(", ");
}

// Some addons also publish a default class alongside their named helpers.
export const defaultAddonExports = {
  "csm/CSMShadowNode": "CSMShadowNode",
  "tsl/display/FXAANode": "FXAANode",
};

// vendorLibs: three/addons paths that are three.js's own re-export of a
// completely independent third-party library with no three.js API surface at
// all. tools/port-libs.mjs builds these from the real npm package (not a
// 3cpp reimplementation - there's nothing three.js-specific here to
// implement), and ships their license alongside. Used by
// tools/port-support-table.mjs to list them as supported, with a caveat
// naming the real package - or, if `note` is set, as partial: the vendored
// file itself is correct, but something that's meant to consume it isn't
// wired up to actually use it yet.
export const vendorLibs = {
  "libs/fflate.module": { package: "fflate", version: "0.8.4" },
  "libs/meshopt_clusterizer.module": { package: "meshoptimizer", version: "1.3.0" },
  "libs/meshopt_simplifier.module": { package: "meshoptimizer", version: "1.3.0" },
  "libs/stats.module": { package: "stats.js", version: "0.17.0" },
  "libs/lil-gui.module.min": { package: "lil-gui", version: "0.21.0" },
  "libs/tween.module": { package: "@tweenjs/tween.js", version: "25.0.0" },
  "libs/meshopt_decoder.module": {
    package: "meshoptimizer",
    version: "1.3.0",
  },
};

// knownMissingAddons: paths people commonly import that have no 3cpp export at
// all yet. Listed explicitly so the checker and the generated shim can name the
// addon instead of giving a bare "not found", and so the generated shim throws
// instead of silently falling through to node_modules/three.
export const knownMissingAddons = [
  "controls/ArcballControls",
  "loaders/FBXLoader",
  "loaders/OBJLoader",
  "loaders/MTLLoader",
  "loaders/KTX2Loader",
  "loaders/SVGLoader",
  "loaders/TTFLoader",
  "loaders/FontLoader",
  "exporters/GLTFExporter",
  "renderers/CSS2DRenderer",
  "renderers/CSS3DRenderer",
  "postprocessing/SSAOPass",
  "postprocessing/SAOPass",
  "postprocessing/OutlinePass",
  "postprocessing/AfterimagePass",
  "geometries/TextGeometry",
  "helpers/VertexNormalsHelper",
  "math/MeshSurfaceSampler",
  "misc/GPUComputationRenderer",
  "webxr/VRButton",
  "webxr/ARButton",
  "webxr/XRControllerModelFactory",
];

// Caveats attached to a real export name or feature, shown by both the support
// table and the checker when a project uses that name.
export const caveats = {
  ShaderMaterial:
    "cannot declare uniform or varying names the built-in shader block already uses (tint, sun, fog, lights); onBeforeCompile hooks are limited to a fixed set of chunks",
  MeshPhongMaterial:
    "lighting response is approximate, not the real Blinn-Phong model",
  EXRLoader:
    "only NO_COMPRESSION (uncompressed) EXR files decode; RLE/ZIP/ZIPS/PIZ/PXR24/B44/B44A/DWAA/DWAB throw a clear error naming the compression instead",
  InstancedMesh:
    "drawn in one call except for transmissive materials or partially mirrored instances; set needsUpdate after changing instanceMatrix/instanceColor",
  WebGPURenderer:
    "must call await renderer.init() before the first render, which downloads a second engine file; not interchangeable with WebGLRenderer mid-session",
  XR: "WebXR sessions are not implemented",
  // Only OrbitControls (tests/controls.mjs) and DragControls
  // (tests/controls2.mjs, exact: an orthographic camera makes the dragged
  // position unambiguous) are checked against the precise numbers three's
  // own class would produce. These four are now driven with real pointer/
  // keyboard events too (tests/controls2.mjs), but only checked for
  // correct direction and magnitude, not diffed against three's own class
  // line for line: partly checked, not fully verified.
  FirstPersonControls:
    "partly checked: driven with real pointer/keyboard events (tests/controls2.mjs), checked for correct direction only, not diffed against three's own class",
  FlyControls:
    "partly checked: driven with real pointer/keyboard events (tests/controls2.mjs), checked for correct direction only, not diffed against three's own class",
  MapControls:
    "partly checked: driven with a real pointer drag (tests/controls2.mjs), checked for correct direction only, not diffed against three's own class",
  PointerLockControls:
    "partly checked: driven with a real mousemove event (tests/controls2.mjs), checked for correct direction only, not diffed against three's own class",
  TrackballControls:
    "partly checked: driven with a real pointer drag (tests/controls2.mjs), checked for correct direction and preserved distance, not diffed against three's own class",
};

// partialClasses: real, exported classes whose rendering support is
// incomplete, so the table must say "partial", not "supported", even though
// the export itself exists. Unlike constants-unhonoured.json (for
// constants), this is this file's own hand-kept list for exported classes.
export const partialClasses = {
  ArrayCamera:
    "the class exists, but the renderer does not yet draw its multiple viewports",
  STLLoader:
    "an ASCII file with more than one 'solid ... endsolid' block loads every facet from all of them into one ungrouped geometry, instead of real three's one BufferGeometry group (and userData.groupNames entry) per solid; a single-solid file (the overwhelming majority) is unaffected. Binary STL's optional 'Magics' per-facet vertex color extension is not read",
  GLTFLoader:
    "a .gltf with one external .bin and images, or buffers/images as data: URIs, both load now, as does a texture's sampler (wrapS/wrapT/filters, translated from glTF's raw GL enums); more than one buffer is still rejected. Materials read baseColorTexture, metallicRoughnessTexture, normalTexture, occlusionTexture, emissiveTexture and the old specular/glossiness maps, each with the right colour space. TEXCOORD_0 through 3 all load as geometry attributes (uv/uv1/uv2/uv3); a textureInfo's own texCoord and KHR_texture_transform (offset/scale/rotation, and its own texCoord override) are both set on the Texture exactly as three does, including the cache key so two slots sharing one texture index with different transforms or UV sets never share a Texture object - not yet drawn, since the fragment shader always samples uv regardless of Texture.channel or .matrix; told to shaders. All seven primitive modes load now: POINTS becomes a Points object, LINE_LOOP a LineLoop, LINE_STRIP a Line, and TRIANGLE_STRIP/TRIANGLE_FAN are converted to an ordinary triangle list the way three's own toTrianglesDrawMode does. KHR_lights_punctual loads directional/point/spot lights onto their node, matching three's colour space, range-as-distance and inner/outer cone to angle/penumbra conversion. Morph targets load into BufferGeometry.morphAttributes (always relative, as glTF's always are), node/mesh default weights into morphTargetInfluences once Mesh.updateMorphTargets() lands, and an animated weights channel splits into one .morphTargetInfluences[name-or-index] track per target, same as three. DRACOLoader ignores setDecoderPath/DRACO_GLTF_CONFIG (both exported for import compatibility) since its decoder is already bundled, not fetched from a path a real page would set. Still missing extensions: KHR_materials_clearcoat/transmission/volume/ior/sheen/specular/iridescence/anisotropy/dispersion/emissive_strength, KHR_texture_basisu, EXT_texture_avif, EXT_meshopt_compression, EXT_mesh_gpu_instancing, EXT_materials_bump. DRACOLoader still has no load()/parse() for standalone .drc files (only glTF's own KHR_draco_mesh_compression). Not checked against real three for: cameras, asset, parser getDependency(ies)/associations, userData, names, or errors on broken files",
};

// onBeforeCompileChunks: the vertex/fragment chunk names onBeforeCompile hooks
// may rewrite. Anything else found in a hook body is "partial" at best.
export const onBeforeCompileChunks = [
  "begin_vertex",
  "project_vertex",
  "uv_vertex",
  "color_vertex",
  "normal_vertex",
  "roughnessmap_fragment",
  "metalnessmap_fragment",
  "emissivemap_fragment",
];

// Reserved identifiers a ShaderMaterial/RawShaderMaterial must not declare,
// because the built-in shader block already uses them.
export const reservedShaderNames = ["tint", "sun", "fog", "lights"];

// Behavior gaps the checker can't see from export names alone: the export
// exists, but a specific input silently misbehaves. Each entry's `status`
// gates what the checker reports; flip it to "fixed" once the owning agent
// lands the fix (checked by tests/port-check.mjs, which fails if a gap here
// is still "missing" with no corresponding finding, or vice versa).
export const behaviorGaps = {
  cssColorString: {
    status: "fixed", // confirmed directly: new Color("white"/"red"/"cornflowerblue"/"rebeccapurple") all give correct rgb now
    description:
      "a CSS named color string (e.g. 'white', 'red') passed to Color or a light/material color silently produces NaN/black; only #rgb/#rrggbb and 0xRRGGBB are honoured",
  },
};

// Constructors and properties whose string-literal color argument is worth
// checking against the cssColorString behavior gap.
export const colorAcceptingConstructors = [
  "Color",
  "AmbientLight",
  "DirectionalLight",
  "PointLight",
  "SpotLight",
  "HemisphereLight",
  "RectAreaLight",
  "GridHelper",
];
export const colorAcceptingProperties = [
  "color",
  "emissive",
  "specular",
  "groundColor",
];

// position/scale/rotation/quaternion are backed by native memory for speed:
// x/y/z/w live on a shared prototype, not as own properties, so object
// spread ({...obj.position}) or Object.keys()/values()/entries() on them
// silently sees nothing where a plain vector would show x/y/z. JSON.stringify
// works (there's a toJSON hook for that specifically) - only these reflective
// idioms are affected. Soft flag, not a missing export.
export const transformVectorProperties = [
  "position",
  "scale",
  "rotation",
  "quaternion",
];

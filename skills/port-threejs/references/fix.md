# Fixing the known differences

**Compressed geometry.** Pass a `DRACOLoader` to `GLTFLoader.setDRACOLoader()`
for `KHR_draco_mesh_compression`. Use `DRACOLoader.load()` or `parse()` for a
standalone `.drc` mesh or point cloud. Browser builds fetch the matching
`draco_decoder_gltf.wasm` from the 3cpp build. If decoding fails, check its URL,
HTTP status and cached version. A legacy `setDecoderPath()` call does not select
a different decoder. Dispose of the loader when all outstanding loads finish.

**Custom shaders.** `ShaderMaterial` and `RawShaderMaterial` accept uniforms
named `tint`, `sun`, `fog` and `lights`. Declare them normally. The shader adapter
separates the user uniforms from internal fields.

**`onBeforeCompile` hooks.** The checker flags these for review because it cannot
verify string substitutions. Confirm each anchor is present in the material's
vertex or fragment source. For instance colors, check the `color_pars_vertex`,
`color_vertex`, `color_pars_fragment` and `color_fragment` chunks. Set
`instanceColor.needsUpdate` after changing colors. Compare a rendered frame
before and after the hook.

**`MeshPhongMaterial` looking slightly different.** 3cpp's Phong lighting is an
approximation, not the exact Blinn-Phong model three.js uses. If the difference matters
visually, switching the material to `MeshStandardMaterial` usually gets closer, at the
cost of being a visible project change (note it in the port's own diff, don't do it
silently).

**Missing specular highlights or reflections from more than one directional light plus
seven other lights.** 3cpp supports up to eight additional point/spot/hemisphere lights
on top of ambient. A scene with more active lights than that needs to reduce the count or
bake some of them.

**Morph targets.** Check the mesh's `morphTargetInfluences`, the geometry's
`morphTargetsRelative` setting and the animation tracks. 3cpp evaluates both
relative and absolute morph targets on the GPU.

**Data textures.** For animation data, preserve the original format, data type
and filtering. Release pixels in `onUpdate` only after the upload completes.
The renderer can reuse the resident texture while it remains alive. A new
renderer or a restored graphics context will need the source data again.
When replacing the pixels, set `needsUpdate` to upload them.

**Anything else the checker marked "missing" or "unknown".** Those are real gaps, not
things to patch around in the project. Report them (with the project and how many places
it's used) rather than silently vendoring the real three.js addon back in — that would
violate the point of the port.

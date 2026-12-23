# Fixing the known differences

These are the specific patterns the checker reports as "partial", with what to change in
the *project* — 3cpp itself is not something this skill edits.

**`ShaderMaterial`/`RawShaderMaterial` using a reserved uniform or varying name**
(`tint`, `sun`, `fog`, `lights`). Rename that uniform in the material and the shader
source that references it. The checker reports the exact file and line of the colliding
`uniforms` entry.

**`onBeforeCompile` hooks.** 3cpp only rewrites a fixed set of chunks: `begin_vertex`,
`project_vertex`, `uv_vertex`, `color_vertex`, `normal_vertex`, `roughnessmap_fragment`,
`metalnessmap_fragment`, `emissivemap_fragment`. A hook patching `shader.vertexShader`
or `shader.fragmentShader` outside those chunk names, or depending on a `#define` 3cpp
doesn't set, will not take effect. Move the logic into one of those chunks if possible;
otherwise it is a genuine gap to report upstream, not something to work around in the
project.

**`MeshPhongMaterial` looking slightly different.** 3cpp's Phong lighting is an
approximation, not the exact Blinn-Phong model three.js uses. If the difference matters
visually, switching the material to `MeshStandardMaterial` usually gets closer, at the
cost of being a visible project change (note it in the port's own diff, don't do it
silently).

**Missing specular highlights or reflections from more than one directional light plus
seven other lights.** 3cpp supports up to eight additional point/spot/hemisphere lights
on top of ambient. A scene with more active lights than that needs to reduce the count or
bake some of them.

**Morph targets silently doing nothing.** Not implemented. A character or geometry
relying on morph-target animation will hold its base shape. There is no project-side
fix; report it to the project owner as a known gap for this port, not as a bug to chase.

**A texture or render target coming out slightly different in color.** Check the texture
format: 3cpp supports RGBA8 `DataTexture` and 2D-canvas-decodable browser images with
linear/nearest filtering and clamp/repeat wrapping. An unusual format (float textures,
compressed/KTX2, 3D textures beyond what's listed in the support table) needs converting
to a plain RGBA8 image before it will render the same.

**Anything else the checker marked "missing" or "unknown".** Those are real gaps, not
things to patch around in the project. Report them (with the project and how many places
it's used) rather than silently vendoring the real three.js addon back in — that would
violate the point of the port.

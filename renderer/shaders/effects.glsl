// Replace this file with -DCPP3_UI_SHADER=/absolute/path/to/effects.glsl.
// Inputs and outputs use straight RGBA. UV (0, 0) is the top left of the box.
// Keep the entry point. Positive effect IDs can share one batched draw call.
vec4 cpp3Effect(int id, vec2 uv, vec2 size, float seconds,
                vec4 fromColor, vec4 toColor, vec4 params, vec4 extra) {
    vec2 p = (uv - 0.5) * size / max(1.0, min(size.x, size.y));
    float phase = (length(p) * params.x - seconds * params.y) * tau;
    float wave = 0.5 + 0.5 * cos(phase);
    return mix(fromColor, toColor, wave);
}

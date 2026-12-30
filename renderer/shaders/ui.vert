#version 450
layout(std140, set=0, binding=0) uniform View {
    vec4 size;
    vec4 clip;
    vec4 options;
} view;

layout(location=0) in vec4 bounds;
layout(location=1) in vec4 fill;
layout(location=2) in vec4 last;
layout(location=3) in vec4 border;
layout(location=4) in vec4 accent;
layout(location=5) in vec4 style;
layout(location=6) in vec4 data;
layout(location=7) in vec4 extra;

layout(location=0) flat out vec4 box;
layout(location=1) flat out vec4 color;
layout(location=2) flat out vec4 endColor;
layout(location=3) flat out vec4 edge;
layout(location=4) flat out vec4 ink;
layout(location=5) flat out vec4 brush;
layout(location=6) flat out vec4 a;
layout(location=7) flat out vec4 b;

void main() {
    box = bounds;
    color = fill;
    endColor = last;
    edge = border;
    ink = accent;
    brush = style;
    a = data;
    b = extra;
    int kind = int(style.x);
    vec2 lo = bounds.xy, hi = lo + bounds.zw;
    float pad = 1.0 / view.size.z;
    if (kind == 1) {
        // Oriented bounding quad. Long diagonal connections shade only the stroke.
        vec2 v = bounds.zw - bounds.xy;
        vec2 dir = length(v) > 0.00001 ? normalize(v) : vec2(1.0, 0.0);
        vec2 normal = vec2(-dir.y, dir.x);
        float r = style.z * 0.5 + pad;
        vec2 p = (gl_VertexIndex & 1) == 0 ? bounds.xy - dir*r : bounds.zw + dir*r;
        p += (gl_VertexIndex < 2 ? -r : r) * normal;
        gl_Position = vec4(p / view.size.xy * vec2(2,-2) + vec2(-1,1), 0, 1);
        return;
    }
    if (kind == 7) {
        float t = fract(view.size.w * data.z);
        if (t < data.x || t >= data.y) {
            gl_Position = vec4(-2, -2, 0, 1);
            return;
        }
        vec2 center = mix(lo, bounds.zw, (t - data.x) / (data.y - data.x));
        lo = center - style.y;
        hi = center + style.y;
        box = vec4(lo, hi - lo);
        pad += 0.5 * style.z;
    }
    if (kind == 8 && style.w > 0.5) {
        lo = vec2(0);
        hi = view.size.xy;
    }
    if (kind == 2) pad += style.z;
    vec2 p = vec2((gl_VertexIndex & 1) == 0 ? lo.x - pad : hi.x + pad,
                  gl_VertexIndex < 2 ? lo.y - pad : hi.y + pad);
    gl_Position = vec4(p / view.size.xy * vec2(2,-2) + vec2(-1,1), 0, 1);
}

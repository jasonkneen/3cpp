#version 450
layout(std140, set=0, binding=0) uniform View {
    vec4 size;
    vec4 clip;
    vec4 options;
} view;
layout(set=0, binding=1) uniform texture2D scene;
layout(set=0, binding=2) uniform sampler linearSampler;

layout(location=0) flat in vec4 box;
layout(location=1) flat in vec4 color;
layout(location=2) flat in vec4 endColor;
layout(location=3) flat in vec4 edge;
layout(location=4) flat in vec4 ink;
layout(location=5) flat in vec4 brush;
layout(location=6) flat in vec4 a;
layout(location=7) flat in vec4 b;
layout(location=0) out vec4 result;

const float tau = 6.28318530718;
float sat(float x) { return clamp(x, 0.0, 1.0); }
float coverage(float d) { return sat(0.5 - d * view.size.z); }
vec4 premul(vec4 c) { return vec4(c.rgb * c.a, c.a); }
vec4 over(vec4 bg, vec4 fg, float alpha) {
    return bg * (1.0 - fg.a * alpha) + premul(fg) * alpha;
}
float rounded(vec2 v, vec2 halfSize, float radius) {
    float r = clamp(radius, 0.0, min(halfSize.x, halfSize.y));
    vec2 q = abs(v) - halfSize + r;
    return length(max(q, vec2(0))) + min(max(q.x, q.y), 0.0) - r;
}
#include "effects.glsl"
#include "wallpaper.glsl"

// Animated ribbons for the glass demo. The color field is evaluated in
// logical coordinates before a separate lens pass samples it.
vec4 ribbons(vec2 uv) {
    float phase = view.size.w * tau / 9.0;
    vec4 c = premul(a);
    for (int i = 0; i < 5; ++i) {
        float n = float(i);
        float y = 0.26 + 0.12*n + 0.22*sin(uv.x*5.0 + phase + n*0.68)
                + 0.085*cos(uv.x*8.0 - phase + n*0.56);
        float d = uv.y - y;
        float glow = sat(1.0-abs(d)/0.23);
        float line = sat(0.5 - (abs(d)*box.w - 0.7) * view.size.z);
        c = over(c, mix(color, endColor, n*0.25), 0.39*glow*glow + 0.47*line);
    }
    return c;
}
vec4 pattern(vec2 p, bool beams) {
    vec4 c = premul(color);
    float phase = brush.w;
    float span = length(box.zw);
    if (!beams) {
        vec2 cell = floor(p / 16.0 + 0.5);
        float wave = 0.5 + 0.5 * cos(length(cell) * 0.82 - phase * 2.0);
        float crest = wave * wave * wave;
        float dotMask = coverage(length(p - cell * 16.0) - (1.05 + 1.55 * crest));
        if (all(lessThanEqual(abs(cell), floor(box.zw / 32.0))))
            c = over(c, endColor, (0.14 + 0.40 * crest) * dotMask);
    } else {
        float angle = radians(24.0 + 5.0 * sin(phase));
        float x = dot(p, vec2(cos(angle), sin(angle))) / span;
        for (int i = -4; i <= 4; ++i) {
            float n = float(i);
            float center = 0.126*n + 0.046*sin(phase + n*1.7);
            float width = 0.062 + 0.032*cos(phase - n);
            float u = 0.5 + (x - center) * 0.5 / width;
            float t = 0.12 * sat(u / 0.37) + 0.20 * sat((u - 0.37) / 0.07)
                    - 0.32 * sat((u - 0.44) / 0.56);
            c = over(c, (i & 1) == 0 ? ink : endColor, t);
        }
    }
    float t = length(p) / (span * 0.43);
    return over(c, color, 1.0 - 0.28 * sat(t/0.45) - 0.72 * sat((t-0.45)/0.55));
}
vec4 persona(vec2 p) {
    float time = view.size.w;
    float breath = sin(a.x*tau);
    float level = sat(0.55 + 0.26*sin(time*tau*1.9) + 0.2*sin(time*tau*3.1+1.0)
                      + 0.12*sin(time*tau*5.3+2.0));
    float voice = b.z*level;
    float r = min(box.z, box.w)*0.42*(1.0 + a.y*breath + 0.05*voice);
    vec2 q = p/r;
    float d = length(q);
    float angle = time * 0.12 * tau;
    vec2 shift = vec2(cos(angle), sin(angle))*0.03;
    float rim0 = coverage(abs(length(q-shift)-1.07)*r - 0.5);
    float rim1 = coverage(abs(length(q+shift)-1.07)*r - 0.5);
    vec4 rim = over(over(vec4(0), color, 0.22*b.w*rim0), color, 0.22*b.w*rim1);
    vec3 rgb = mix(vec3(6,6,9), vec3(12,12,16), sat(d/0.68));
    rgb = mix(rgb, vec3(34,34,41), sat((d-0.68)/0.22));
    rgb = mix(rgb, vec3(44,44,52) + floor(60.0*b.w), sat((d-0.9)/0.1))/255.0;
    vec2 center = mix(vec2(0.24+0.04*breath,0.22), vec2(0.05,0.08), b.z);
    float distanceToLight = length(q-center)/(a.w*(1.0+0.35*voice));
    float glow = a.z*(1.0-b.z*0.45*(1.0-level));
    float light = glow * (1.0 - 0.28*sat(distanceToLight/0.35) - 0.72*sat((distanceToLight-0.35)/0.65));
    rgb = mix(rgb, vec3(1), light);
    if (b.x > 0.01) {
        for (int j = 0; j < 2; ++j) {
            float f = fract(time*0.45 + float(j)*0.5);
            float band = sat(1.0-abs(d-(1.02-0.82*f))/0.18);
            rgb = mix(rgb, vec3(1), 0.36*b.x*sin(f*tau*0.5)*band);
        }
    }
    if (b.y > 0.01) {
        float theta = time*0.55*tau + radians(35.0);
        float x = (dot(q, vec2(cos(theta), sin(theta))) - 0.2)/0.78;
        float band = 0.68*sat(x/0.55)-0.38*sat((x-0.55)/0.25)-0.30*sat((x-0.8)/0.2);
        rgb = mix(rgb, vec3(1), b.y*band);
    }
    float upper = length((q - vec2(0,-0.86))/vec2(0.72,0.26));
    float lower = length((q - vec2(0,0.94))/vec2(0.6,0.16));
    rgb = mix(rgb, vec3(1), (0.5*sat(1.0-upper) + 0.36*sat(1.0-lower))*b.w);
    return mix(rim, vec4(rgb,1), coverage((d-1.0)*r));
}
vec4 glass(vec2 uv, vec2 local, float dist) {
    float depth = max(0.0, -dist);
    vec2 bend = local / max(box.zw*0.5, vec2(1)) * (a.y * exp(-depth/10.0));
    vec2 center = uv - bend / view.size.xy;
    vec2 stepSize = a.x / view.size.xy;
    if (a.x <= 0.0)
        return over(textureLod(sampler2D(scene,linearSampler), center, 0.0), color, 1.0);
    // Stratify a Gaussian disk by area. Rotating its spiral per pixel avoids
    // the repeated contours of a coarse rectangular kernel on fine strokes.
    vec2 pixel = floor(uv * view.size.xy * view.size.z);
    float turn = tau * fract(52.982 * fract(dot(pixel, vec2(0.06711, 0.00584))));
    vec2 dir = vec2(cos(turn), sin(turn));
    vec4 c = vec4(0);
    for (int i = 0; i < 32; ++i) {
        float radius = sqrt(-2.0 * log(1.0 - (float(i) + 0.5) * (0.985/32.0)));
        c += textureLod(sampler2D(scene,linearSampler), center + stepSize*radius*dir, 0.0);
        dir = mat2(-0.7373689, 0.6754903, -0.6754903, -0.7373689) * dir;
    }
    return over(c / 32.0, color, 1.0);
}
void main() {
    vec2 pos = gl_FragCoord.xy / view.size.z;
    vec2 halfSize = box.zw * 0.5;
    vec2 p = pos - box.xy - halfSize;
    int kind = int(brush.x);
    if ((kind <= 2 || kind == 10 || kind == 11) && b.z > 0.0 && b.w > 0.0 &&
        (any(lessThan(pos, b.xy)) || any(greaterThanEqual(pos, b.xy + b.zw)))) {
        result = vec4(0);
        return;
    }
    float mask =
        coverage(rounded(pos-view.clip.xy-view.clip.zw*0.5,view.clip.zw*0.5,view.options.x));
    vec4 c;
    if (kind == 1) {
        vec2 ab = box.zw-box.xy;
        float t = sat(dot(pos-box.xy,ab)/max(0.000001,dot(ab,ab)));
        c = premul(mix(color,endColor,t))*coverage(length(pos-box.xy-t*ab)-brush.z*0.5);
    } else if (kind == 3) {
        vec2 cell = abs(mod(pos-a.yz+a.x*0.5, a.x)-a.x*0.5);
        float d = a.w > 0.5 ? length(cell)-0.9 : min(cell.x,cell.y)-0.5;
        c = premul(color)*coverage(d);
    } else if (kind == 12) {
        vec2 uv = (pos - box.xy) / max(box.zw, vec2(0.001));
        c = wallpaper(uv) * coverage(rounded(pos-box.xy-box.zw*0.5, box.zw*0.5, brush.y));
    } else if (kind == 10) {
        vec2 uv = (pos - box.xy) / max(box.zw, vec2(0.0001));
        if (brush.z > 0.5) {
            vec3 local = vec3(pos - box.xy, 1.0);
            uv = vec2(dot(ink.xyz,local),dot(edge.xyz,local));
        }
        if (any(lessThan(uv, vec2(0))) || any(greaterThanEqual(uv, vec2(1)))) {
            result = vec4(0);
            return;
        }
        vec2 texel = 0.5 / vec2(textureSize(sampler2D(scene, linearSampler), 0));
        vec2 center = a.xy + 0.5 * a.zw;
        vec2 extent = max(0.5 * a.zw - texel, vec2(0.0));
        vec2 st = clamp(a.xy + uv * a.zw, center - extent, center + extent);
        c = textureLod(sampler2D(scene, linearSampler), st, 0.0) * brush.w;
        if (brush.y > 0.5) c = premul(color) * c.a;
    } else if (kind == 6) {
        c = persona(p);
    } else {
        float d = rounded(p, halfSize, brush.y);
        if (kind == 11) {
            vec2 radius = max(halfSize, vec2(0.0001));
            float t = length(p / radius);
            d = (t - 1.0) * t / max(length(p / (radius * radius)), 0.0001);
            if (t < 0.001) d = -min(radius.x, radius.y);
        }
        if (kind == 8 && brush.w > 0.5) {
            vec2 uv = pos / view.size.xy;
            vec4 original = textureLod(sampler2D(scene,linearSampler), uv, 0.0);
            float weight = coverage(d) * mask;
            result = original;
            if (weight > 0.0) {
                vec4 lens = over(glass(uv, p, d), edge, coverage(-d-brush.z));
                result = mix(original, lens, weight);
            }
            return;
        }
        if (kind == 2) {
            float t = sat(1.0-max(0.0,d)/brush.z);
            c = premul(color)*t*t;
        } else {
            c = premul(mix(color,endColor,sat(0.5 + p.y/max(box.w,0.001))));
            if (kind == 4 || kind == 5) c = pattern(p, kind == 5);
            if (kind == 7) { c = premul(color); d -= brush.z*0.5; }
            if (kind == 8) c = glass(pos/view.size.xy, p, d);
            if (kind == 9) {
                vec2 uv = (pos - box.xy) / max(box.zw, vec2(0.001));
                if (brush.w == 0.0) c = ribbons(uv);
                else c = premul(cpp3Effect(int(brush.w), uv, box.zw, view.size.w, color, endColor, a, b));
            }
            if (brush.z > 0.0) c = over(c, edge, coverage(-d-brush.z));
            c *= coverage(d);
        }
    }
    result = c * mask;
}

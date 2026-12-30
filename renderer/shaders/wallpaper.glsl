// Built-in backgrounds. One draw for a complete, continuously timed surface.
// No scene texture, per-frame uploads, random state or frame-to-frame feedback.
// The palette is supplied in target space. The fourth color is the paper.
float paperNoise(vec2 pixel) {
    return fract(52.982 * fract(dot(pixel, vec2(0.06711056, 0.00583715)))) - 0.5;
}
float falloff(float d) { return 1.0 / (1.0 + d*d); }

vec3 skySilk(vec2 p, float t, vec3 paper, vec3 first, vec3 second, vec3 third, float dark) {
    vec3 rgb = paper;
    float x = p.x + 0.08*sin(t + p.y*3.1);
    float y = p.y + 0.10*cos(t - 2.5*p.x);
    // Broad pools of colored light, with folded, thin luminous edges.
    rgb = mix(rgb, first, 0.43*falloff(3.0*length(vec2(x+0.48,y-0.42))));
    rgb = mix(rgb, second, 0.40*falloff(3.7*length(vec2(x-0.38,y+0.39))));
    for (int i=0; i<3; ++i) {
        float h = float(i);
        float flipSide = i==1 ? -1.0 : 1.0;
        vec2 q = vec2(x, y)*flipSide;
        float drift = t + 2.4*h;
        float bend = 0.11*sin(q.x*6.0 + drift) + 0.055*sin(q.x*10.5 - t + h);
        float d = q.y + 0.39 + q.x*0.39 + bend - 0.11*h;
        float width = 0.085 + 0.042*sin(q.x*4.0 + drift);
        float u = d/width;
        float gate = 0.55 + 0.43*cos(3.3*q.x - drift);
        float sheen = 0.5 + 0.5*sin(q.x*5.4 + u*0.3 + drift);
        vec3 lo = i==0 ? first : (i==1 ? third : second);
        vec3 hi = i==0 ? second : (i==1 ? first : third);
        vec3 tone = mix(lo, hi, sheen);
        float veil = falloff(u*0.70) * (0.18 + 0.72*smoothstep(-0.1,0.32,u));
        float strands = 0.86 + 0.14*sin(64.0*d + 8.0*sin(31.0*d+q.x*4.0) + drift);
        rgb = mix(rgb, tone, gate*veil*strands);
        float seam = falloff(u*7.0)*0.5 + falloff(u*25.0)*0.23;
        rgb = mix(rgb, mix(hi,vec3(1.0),0.32+dark*0.27),gate*seam);
    }
    return rgb;
}

// Refract a moving, multicolored light field through vertical curved glass.
// The surface slope displaces the field and yields two distinct rim highlights.
vec3 liquidGlass(vec2 p, float t, vec3 paper, vec3 first, vec3 second, vec3 third, float dark) {
    float wave = 0.055*sin(4.2*p.y+t) + 0.028*cos(6.4*p.x-t*2.0);
    float ridge = fract((p.x + wave*0.18)*17.0 + 0.5)*2.0 - 1.0;
    float slope = ridge*inversesqrt(1.08-ridge*ridge);
    vec2 q = p + vec2(slope*0.023 + wave,0.026*slope*cos(t+p.y*7.0));
    float ripple = q.y - 0.19*sin(5.2*q.x+t) - 0.056*sin(q.y*8.0-t*2.0);
    float a1 = falloff(5.6*(ripple+0.32-0.27*q.x));
    float a2 = falloff(7.0*(ripple-0.34+0.22*q.x));
    vec3 rgb = mix(paper,mix(first,second,sat(0.5+q.x)),a1);
    rgb = mix(rgb,mix(third,first,sat(0.55-q.x)),a2);
    float shine = falloff((ridge+0.70)*14.0) * 0.55 + falloff((ridge-0.92)*39.0)*0.37;
    float flicker = 0.5+0.5*sin(t*2.0 + q.x*4.5 - q.y*7.0);
    rgb = mix(rgb, paper*0.58, 0.24*smoothstep(0.28,0.96,ridge));
    return mix(rgb,vec3(1.0),shine*(0.26+0.60*flicker)*(0.55+dark*0.45));
}

vec3 contourMap(vec2 p, float t, float px, vec3 paper, vec3 first, vec3 second, vec3 third) {
    vec2 q = p*4.25 + 0.48*vec2(sin(3.2*p.y+t),cos(4.2*p.x-t));
    float a1 = sin(q.x+0.75*sin(q.y+0.7*cos(t)));
    float a2 = cos(q.y*1.25-0.52*cos(q.x+t));
    float curve = 0.48*a1+0.36*a2+0.12*sin(2.3*q.x-1.7*q.y+sin(t));
    vec3 tint = mix(first,second,sat(0.48+curve*0.78));
    float level = 13.0*curve;
    float stripe = abs(fract(level+0.5)-0.5);
    float major = 1.0-step(0.5,mod(floor(level+0.5),5.0));
    // Measure the screen-space gradient analytically to preserve fine lines
    // on high-density displays without derivatives in divergent control flow.
    float grad = length(vec2(0.48*cos(q.x+0.75*sin(q.y+0.7*cos(t))),0.45*sin(q.y*1.25-0.52*cos(q.x+t))));
    float w = max(0.012,px*(9.0 + 47.0*grad));
    float line = 1.0-smoothstep(0.12*w,(1.35+major*0.66)*w,stripe);
    vec3 under = mix(paper,tint,0.08+0.11*curve*curve);
    return mix(under,mix(tint,third,major*0.40),line*(0.58+major*0.34));
}

vec3 screenInk(vec2 p, float t, float px, vec3 paper, vec3 first, vec3 second, vec3 third) {
    vec2 q = mat2(0.93969,0.34202,-0.34202,0.93969)*p;
    float pitch = max(px*8.0,0.011);
    vec2 pos = (floor(q/pitch)+0.5)*pitch;
    float v = 0.23*sin(5.8*pos.x+t) + 0.12*cos(7.5*pos.y-t) + 0.07*sin((pos.x+pos.y)*11.0+t);
    float mask = falloff(6.2*(pos.y+v+0.26)) + 0.80*falloff(5.6*(pos.y+v-0.47));
    float radius = 0.54*sat(mask);
    float aa = min(0.13,0.56*px/pitch);
    float dotMask = 1.0-smoothstep(radius-aa,radius+aa,length((q-pos)/pitch));
    vec3 tone = mix(first,second,smoothstep(-0.48,0.33,pos.x+0.42*pos.y));
    return mix(mix(paper,third,mask*0.11),tone,dotMask*0.87);
}

vec4 wallpaper(vec2 uv) {
    vec2 extent = max(vec2(1.0),box.zw);
    float shorter = min(extent.x,extent.y);
    float scale = max(0.2,a.y);
    vec2 p = (uv-0.5) * mix(vec2(1.0),extent/shorter,0.54) / scale;
    float px = 1.0/(shorter*scale);
    float t = view.size.w*tau/36.0;
    vec3 paper = color.rgb;
    vec3 first = endColor.rgb, second = edge.rgb, third = ink.rgb;
    float dark = 1.0-smoothstep(0.25,0.67,dot(paper,vec3(0.21,0.72,0.07)));
    vec3 effect;
    int styleId = int(brush.w);
    if (styleId==1) effect = skySilk(p,t,paper,first,second,third,dark);
    else if (styleId==2) effect = liquidGlass(p,t,paper,first,second,third,dark);
    else if (styleId==3) effect = contourMap(p,t,px,paper,first,second,third);
    else effect = screenInk(p,t,px,paper,first,second,third);
    // Fade the pattern under the reading area, while preserving color at edges.
    vec2 safe = abs(uv-0.5);
    float wide = smoothstep(520.0,1060.0,extent.x);
    vec2 fringe = smoothstep(vec2(0.35,mix(0.31,0.234,wide)),vec2(0.502,0.468),safe);
    float outer = max(fringe.x,fringe.y) * mix(0.52,1.0,wide);
    float strength = sat(a.x) * mix(1.0,outer,sat(a.z));
    float grain = paperNoise(floor(gl_FragCoord.xy))*a.w/255.0;
    vec3 rgb = mix(paper,effect+vec3(grain),strength);
    return premul(vec4(clamp(rgb,vec3(0.0),vec3(1.0)),color.a));
}

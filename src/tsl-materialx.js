import {
  Node, nodeObject, uv, vec2, vec3, vec4, int, float, time, frameId, mix, smoothstep,
  add, sub, mul, div, pow, atan2, sRGBTransferEOTF,
} from "./tsl-core.js";

// MaterialX graph operations. Keep constants and live node inputs on the
// same path so changing a uniform never requires a shader recompile.
export const mx_add = (a,b=0)=>add(a,b);
export const mx_subtract = (a,b=0)=>sub(a,b);
export const mx_multiply = (a,b=1)=>mul(a,b);
export const mx_divide = (a,b=1)=>div(a,b);
export const mx_modulo = (a,b=1)=>sub(a,mul(b,div(a,b).floor()));
export const mx_power = (a,b=1)=>pow(a,b);
export const mx_safepower = (a,b=1)=>float(a).sign().mul(float(a).abs().pow(b));
export const mx_atan2 = (y=0,x=1)=>atan2(y,x);
export const mx_invert = (v,amount=1)=>sub(amount,v);
export const mx_contrast = (v,gain=1,pivot=.5)=>float(v).sub(pivot).mul(gain).add(pivot);
export const mx_timer = ()=>time;
export const mx_frame = ()=>frameId;
export const mx_ifgreater = (a,b,x,y)=>nodeObject(a).greaterThan(b).select(x,y);
export const mx_ifgreatereq = (a,b,x,y)=>nodeObject(a).greaterThanEqual(b).select(x,y);
export const mx_ifequal = (a,b,x,y)=>nodeObject(a).equal(b).select(x,y);
export function mx_separate(input,channel=null) {
  const v = nodeObject(input);
  if (typeof channel==="number") return v.element(channel);
  const field = String(channel).toLowerCase().replace(/^out/,"");
  return /^[rgbaxyzw]$/.test(field) ? v[field] : v;
}
export function mx_smoothstep(v,low=0,high=1) {
  const width = sub(high,low);
  const t = sub(v,low).div(width.abs().max(1e-6)).clamp();
  const fade = t.mul(t).mul(t.mul(-2).add(3));
  return width.lessThanEqual(0).select(nodeObject(v).step(high),fade);
}
export function mx_aastep(threshold,value) {
  const x = float(value), center = float(threshold);
  const edge = vec2(x.dFdx(),x.dFdy()).length().mul(Math.SQRT1_2);
  return smoothstep(center.sub(edge),center.add(edge),x);
}
export const mx_ramplr = (a,b,q=uv())=>mix(a,b,q.x.clamp());
export const mx_ramptb = (a,b,q=uv())=>mix(a,b,q.y.clamp());
export const mx_splitlr = (a,b,c,q=uv())=>mix(a,b,mx_aastep(c,q.x));
export const mx_splittb = (a,b,c,q=uv())=>mix(a,b,mx_aastep(c,q.y));
export const mx_ramp4 = (tl,tr,bl,br,q=uv())=>mx_ramptb(mx_ramplr(bl,br,q),mx_ramplr(tl,tr,q),q);
export const mx_transform_uv = (scale=1,offset=0,q=uv())=>q.mul(scale).add(offset);
export function mx_rotate2d(v,angle=0) {
  const q = vec2(v), a = float(angle).mul(Math.PI/180);
  return q.mul(a.cos()).add(q.yx.mul(vec2(1,-1)).mul(a.sin()));
}
export function mx_rotate3d(v,angle=0,direction=vec3(0,1,0)) {
  const q = vec3(v), axis = vec3(direction).normalize(), a = float(angle).mul(Math.PI/180);
  const along = axis.mul(axis.dot(q));
  return along.add(q.sub(along).mul(a.cos())).add(q.cross(axis).mul(a.sin()));
}
export function mx_place2d(q,pivot=vec2(0),scale=vec2(1),angle=0,offset=vec2(0),order=0) {
  const p = sub(q,pivot);
  const srt = mx_rotate2d(p.div(scale),angle).sub(offset);
  const trs = mx_rotate2d(p.sub(offset),angle).div(scale);
  return (typeof order==="number" ? (order ? trs : srt) :
    float(order).greaterThanEqual(.5).select(trs,srt)).add(pivot);
}
export function mx_heighttonormal(input,scale=1,q=uv()) {
  const p = vec3(q,float(input).mul(scale).div(16));
  const n = p.dFdx().cross(p.dFdy());
  const out = n.dot(n).lessThan(1e-12).select(vec3(0,0,1),n.z.lessThan(0).select(n.negate(),n));
  return out.normalize().mul(.5).add(.5);
}
export const mx_srgb_texture_to_lin_rec709 = c => sRGBTransferEOTF(vec3(c));
export function mx_hsvtorgb(hsv) {
  const h = vec3(hsv);
  const hue = vec3(0,2/3,1/3).add(h.x).fract().mul(6).sub(3).abs().sub(1).clamp();
  return mix(vec3(1),hue,h.y).mul(h.z);
}
export function mx_rgbtohsv(v) {
  const c = vec3(v), high = c.r.max(c.g).max(c.b), low = c.r.min(c.g).min(c.b);
  const span = high.sub(low), d = span.max(1e-12);
  const hue = high.equal(c.r).select(c.g.sub(c.b).div(d),
    high.equal(c.g).select(c.b.sub(c.r).div(d).add(2),c.r.sub(c.g).div(d).add(4)));
  return vec3(hue.div(6).fract(),span.div(high.max(1e-12)),high);
}

function noise(name,type,...inputs) {
  return new Node(type,inputs,s=>{
    s.functions.add("noise");
    return name+"("+inputs.map(n=>s.build(n)).join(",")+")";
  });
}
const point = value => nodeObject(value ?? uv()).convert("vec2|vec3");
const field = (t,p) => noise("mx_perlin_noise_"+t,t,p);
export const mx_noise_float = (p,a=1,b=0)=>field("float",point(p)).mul(a).add(b);
export const mx_noise_vec3 = (p,a=1,b=0)=>field("vec3",point(p)).mul(a).add(b);
export function mx_noise_vec4(p,a=1,b=0) {
  const q = point(p), shift = q.nodeType==="vec2" ? vec2(19,73) : vec3(19,73,29);
  return vec4(field("vec3",q),field("float",q.add(shift))).mul(a).add(b);
}
export const mx_cell_noise_float = p=>noise("mx_cell_noise_float","float",point(p));
export const mx_cell_noise_vec3 = p=>noise("mx_cell_noise_vec3","vec3",point(p));
const fractal = (type,twoD=false) => (p=uv(),octaves=3,scale=2,decay=.5,amplitude=1)=>{
  const at = twoD ? vec2(p) : vec3(p);
  const params = [int(octaves),float(scale),float(decay)];
  const f = q=>noise(twoD ? "mx_fractal_noise_2d" : "mx_fractal_noise_float","float",q,...params);
  const rgb = ()=>noise("mx_fractal_noise_vec3","vec3",at,...params);
  const other = ()=>f(at.add(vec3(19,193,17)));
  const value = type==="float" ? f(at) : type==="vec2" ? vec2(f(at),other()) :
    type==="vec3" ? rgb() : vec4(rgb(),other());
  return value.mul(amplitude);
};
export const mx_fractal_noise_float_2d = fractal("float",true);
export const mx_fractal_noise_float = fractal("float");
export const mx_fractal_noise_vec2 = fractal("vec2");
export const mx_fractal_noise_vec3 = fractal("vec3");
export const mx_fractal_noise_vec4 = fractal("vec4");

function worley(p,jitter,metric,mode) {
  const q = point(p);
  return noise("mx_worley"+q.nodeType.at(-1),"vec3",q,float(jitter),int(metric),int(mode));
}
export const mx_worley_noise_vec2 = (p,j=1)=>worley(p,j,1,0).xy;
export const mx_worley_noise_vec3 = (p,j=1,m=1)=>worley(p,j,m,0);
export const mx_worley_noise_vec3_style = (p,j=1,style=0,m=0)=>worley(p,j,m,style);
export const mx_worley_noise_float_2d = (p=uv(),j=1,style=0)=>worley(vec2(p),j,0,int(style).mul(2)).x;
export const mx_worley_noise_float_3d = (p=uv(),j=1,style=0)=>worley(vec3(p),j,0,int(style).mul(2)).x;
export const mx_worley_noise_float = mx_worley_noise_float_3d;

function unified(twoD) {
  return (kind,p=uv(),frequency=1,offset=0,jitter=1,min=0,max=1,limit=false,octaves=1,scale=2,decay=.5,style=0)=>{
    const q = (twoD ? vec2(p) : vec3(p)).mul(frequency).add(offset);
    const degrees = float(jitter).sub(1).mul(90000);
    const at = twoD ? mx_rotate2d(q,degrees) : mx_rotate3d(q,degrees,vec3(.1,1,0));
    const cell = twoD ? mx_worley_noise_float_2d : mx_worley_noise_float_3d;
    const modes = [
      ()=>mx_noise_float(at,.5,.5),
      ()=>mx_cell_noise_float(at),
      ()=>cell(q,jitter,style),
      ()=>mx_fractal_noise_float(twoD ? vec3(q,degrees) : at,octaves,scale,decay),
    ];
    // Specialize constant selections to avoid evaluating all four kernels.
    const field = typeof kind==="number" ? (modes[kind] ?? modes[0])() :
      modes.reduce((a,fn,i)=>int(kind).equal(i).select(fn(),a),float(0));
    const ranged = mix(min,max,field);
    return typeof limit==="boolean" ? (limit ? ranged.clamp(min,max) : ranged) :
      float(limit).equal(1).select(ranged.clamp(min,max),ranged);
  };
}
export const mx_unifiednoise2d = unified(true);
export const mx_unifiednoise3d = unified(false);

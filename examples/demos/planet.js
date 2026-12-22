import * as T from "three";
import { stage, random, noise } from "../stage.js";

const { scene, camera, run } = stage({
  fov: 34,
  position: [-1.6, 0.9, 6.6],
  target: [0, 0, 0],
  exposure: 1.05,
  bloom: [0.5, 0.65, 1.1],
  orbit: { minDistance: 2.9, maxDistance: 14 },
});
scene.background = new T.Color(0x010206);
const toSun = new T.Vector3(-0.86, 0.3, 0.42).normalize();
const time = { value: 0 };
const varyings = `
varying vec3 vLocal;varying vec3 vWorldNormal;varying vec3 vWorld;`;
const vertexShader = `${varyings}
void main(){
 vLocal=position;
 vWorldNormal=normalize(mat3(modelMatrix)*normal);
 vec4 world=modelMatrix*vec4(position,1.);
 vWorld=world.xyz;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
const shader = (fragmentShader, more) =>
  new T.ShaderMaterial({
    vertexShader,
    fragmentShader: `${varyings}
uniform vec3 toSun;uniform float time;${noise}
${fragmentShader}`,
    uniforms: { toSun: { value: toSun }, time },
    ...more,
  });

const globe = new T.Mesh(
  new T.SphereGeometry(1.5, 160, 100),
  shader(`
float cloud(vec3 p,int octaves){
 vec3 q=p*2.3;float a=time*.006+.35*sin(p.y*5.);
 q.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*q.xz;
 q+=.9*vec3(fbm(q*1.1+3.,3),fbm(q*1.1+19.,3),0.);
 return smoothstep(.5,.78,fbm(q*vec3(1.,1.45,1.),octaves)*1.10);
}
void main(){
 vec3 p=normalize(vLocal),N=normalize(vWorldNormal),V=normalize(cameraPosition-vWorld);
 // Continents are noise in a warped space. The slope reuses that warp.
 vec3 q=p*1.45+vec3(3.1,.7,5.2);
 q+=.55*vec3(fbm(q*1.3,3),fbm(q*1.3+7.,3),fbm(q*1.3+13.,3));
 float e=.005,h=fbm(q,7)-.565;
 vec3 slope=vec3(fbm(q+vec3(e,0,0),7),fbm(q+vec3(0,e,0),7),fbm(q+vec3(0,0,e),7))-.565-h;
 slope-=dot(slope,p)*p;
 float ground=smoothstep(-.004,.006,h);
 float lat=abs(p.y)+.12*(fbm(p*6.,4)-.5);
 vec3 lowland=mix(vec3(.035,.085,.025),vec3(.30,.20,.095),smoothstep(.38,.62,fbm(p*3.6+11.,5)+.25*(.35-lat)));
 vec3 earth=mix(lowland,vec3(.17,.135,.10),smoothstep(.05,.14,h));
 earth=mix(earth,vec3(.85,.89,.95),smoothstep(.76,.84,lat+h*.6)+smoothstep(.16,.21,h));
 vec3 sea=mix(vec3(.004,.022,.065),vec3(.015,.11,.15),smoothstep(-.09,0.,h));
 vec3 albedo=mix(sea,earth,ground);
 vec3 bumped=normalize(N-ground*slope*(9./e)*.017);
 float day=dot(N,toSun),lit=max(0.,dot(bumped,toSun))*smoothstep(-.06,.12,day);
 float cover=cloud(p,7),shade=1.-.55*cloud(normalize(p+toSun*.012),4);
 vec3 H=normalize(V+toSun);
 float glint=(1.-ground)*(1.-cover)*(pow(max(0.,dot(N,H)),260.)*3.2+pow(max(0.,dot(N,H)),28.)*.16);
 vec3 dusk=mix(vec3(1.,.36,.12),vec3(1.,.95,.88),smoothstep(-.02,.32,day));
 vec3 rgb=albedo*lit*shade*dusk*3.1+glint*dusk*smoothstep(0.,.2,day);
 rgb=mix(rgb,vec3(.92,.95,1.)*dusk*(max(0.,day)*2.5+.006),cover*.93);
 // Towns gather on low ground and show after dark.
 float town=smoothstep(.56,.78,noise3(p*70.)*.45+noise3(p*210.)*.55)*smoothstep(.5,.66,fbm(p*7.+31.,4))*ground*(1.-smoothstep(.07,.12,h))*smoothstep(.72,.6,lat);
 rgb+=vec3(1.,.56,.2)*town*3.2*(1.-cover*.8)*smoothstep(.02,-.16,day);
 float rim=pow(1.-max(0.,dot(N,V)),3.2);
 rgb+=vec3(.16,.42,1.)*rim*smoothstep(-.2,.45,day)*1.25;
 gl_FragColor=vec4(rgb,1.);
}`),
);
const air = new T.Mesh(
  new T.SphereGeometry(1.62, 128, 80),
  shader(
    `
void main(){
 vec3 V=normalize(vWorld-cameraPosition);
 // How close this sight line passes to the centre, from ground to space.
 float miss=length(cameraPosition-dot(cameraPosition,V)*V);
 float glow=pow(clamp((1.62-miss)/.12,0.,1.),2.6);
 float day=dot(normalize(vWorld),toSun);
 vec3 tint=mix(vec3(.8,.26,.10),vec3(.2,.5,1.),smoothstep(-.18,.16,day));
 gl_FragColor=vec4(tint*glow*smoothstep(-.32,.35,day)*1.7,1.);
}`,
    { side: T.BackSide, transparent: true, depthWrite: false, blending: T.AdditiveBlending },
  ),
);
const world = new T.Group();
world.rotation.z = 0.36;
world.add(globe);
scene.add(world, air);

const moon = new T.Mesh(
  new T.SphereGeometry(0.2, 64, 40),
  shader(`
void main(){
 vec3 p=normalize(vLocal);
 float n=fbm(p*5.,7),e=.01;
 vec3 slope=vec3(fbm((p+vec3(e,0,0))*9.,6),fbm((p+vec3(0,e,0))*9.,6),fbm((p+vec3(0,0,e))*9.,6))-fbm(p*9.,6);
 float lit=max(0.,dot(normalize(vWorldNormal-slope*2.4),toSun));
 gl_FragColor=vec4(mix(vec3(.09,.085,.08),vec3(.21,.20,.185),smoothstep(.38,.6,n))*lit*2.4,1.);
}`),
);
scene.add(moon);

// Three brightness classes; most stars are faint.
const rand = random(41);
for (const [count, size, level] of [[5200, 1.2, 0.55], [1100, 1.8, 1.1], [110, 2.8, 3]]) {
  const xyz = [], rgb = [];
  for (let i = 0; i < count; i++) {
    const z = rand() * 2 - 1, a = rand() * 2 * Math.PI, r = Math.sqrt(1 - z * z), heat = rand();
    xyz.push(90 * r * Math.cos(a), 90 * z, 90 * r * Math.sin(a));
    const b = level * (0.4 + 0.6 * rand());
    rgb.push(b * (0.72 + 0.28 * heat), b * 0.86, b * (1.05 - 0.35 * heat));
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(rgb, 3));
  scene.add(new T.Points(g, new T.PointsMaterial({
    size: size * Math.min(devicePixelRatio, 2), sizeAttenuation: false, vertexColors: true,
  })));
}

run((t) => {
  time.value = t;
  globe.rotation.y = 0.6 + t * 0.022;
  const a = 0.35 + t * 0.03;
  moon.position.set(3.1 * Math.cos(a), 0.75, -3.1 * Math.sin(a));
  moon.rotation.y = t * 0.05;
});

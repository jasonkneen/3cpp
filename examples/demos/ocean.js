import * as T from "three";
import { stage, noise } from "../stage.js";

const { scene, camera, run } = stage({
  fov: 46,
  far: 6000,
  position: [0, 5.2, 24],
  target: [0, 3.2, 0],
  exposure: 0.85,
  bloom: [0.4, 0.7, 1.2],
  orbit: { minDistance: 13, maxDistance: 60, minPolarAngle: 1.05, maxPolarAngle: 1.5 },
});
const toSun = new T.Vector3(0.16, 0.085, -1).normalize();
const time = { value: 0 };
const skyColour = `
uniform vec3 toSun;
vec3 skyColour(vec3 d){
 float y=max(d.y,0.),s=max(0.,dot(d,toSun));
 vec3 c=mix(vec3(1.05,.42,.17),vec3(.30,.27,.44),smoothstep(0.,.20,y));
 c=mix(c,vec3(.035,.07,.20),smoothstep(.12,.72,y));
 c*=.42+.58*pow(.5+.5*dot(normalize(d.xz+1.e-5),normalize(toSun.xz)),1.4);
 c+=vec3(1.,.42,.13)*pow(s,9.)*.55+vec3(1.,.62,.28)*pow(s,120.)*1.1;
 return c;
}`;
const sky = new T.Mesh(
  new T.SphereGeometry(4000, 48, 32),
  new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms: { toSun: { value: toSun }, time },
    vertexShader: "varying vec3 vRay;void main(){vRay=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader: `varying vec3 vRay;uniform float time;${noise}${skyColour}
void main(){
 vec3 d=normalize(vRay),c=skyColour(d);
 if(d.y>.004){
  // Two flat cloud decks, thinned toward the horizon.
  vec2 p=d.xz/(d.y+.09);
  float deck=fbm(vec3(p*vec2(.55,1.5)+vec2(time*.006,0.),time*.004),7);
  float body=smoothstep(.47,.74,deck)*smoothstep(.0,.16,d.y);
  float edge=smoothstep(.47,.56,deck)-smoothstep(.56,.76,deck);
  float s=max(0.,dot(d,toSun));
  vec3 cloud=mix(vec3(.13,.10,.17),vec3(1.25,.46,.22),edge*.75+.25*pow(s,3.));
  c=mix(c,cloud+vec3(1.4,.7,.3)*edge*pow(s,8.),body*.85);
 }
 c+=vec3(1.,.74,.42)*smoothstep(.99955,.99972,dot(d,toSun))*22.;
 gl_FragColor=vec4(c,1.);
}`,
  }),
);
scene.add(sky);

// The same swell moves the surface, shades it and rocks the boat.
const waves = [[0.9, 0.42, 26, 0.5], [0.55, -0.83, 17, 0.3], [-0.35, 0.93, 11, 0.17], [0.98, -0.2, 7.3, 0.1], [0.2, 0.98, 4.6, 0.05]];
const swell = `
const vec4 W[5]=vec4[5](${waves.map((w) => `vec4(${w.map((x) => x.toFixed(3))})`)});
vec3 swell(vec2 p,float t,out vec3 n){
 vec3 o=vec3(0.),dx=vec3(1.,0.,0.),dz=vec3(0.,0.,1.);
 for(int i=0;i<5;i++){
  vec2 d=normalize(W[i].xy);float k=6.2831853/W[i].z,a=W[i].w,f=k*dot(d,p)-sqrt(9.81*k)*t*.75;
  float c=cos(f),s=sin(f);
  o+=vec3(d.x*a*c,a*s,d.y*a*c);
  dx+=vec3(-d.x*d.x*k*a*s,d.x*k*a*c,-d.x*d.y*k*a*s);
  dz+=vec3(-d.x*d.y*k*a*s,d.y*k*a*c,-d.y*d.y*k*a*s);
 }
 n=normalize(cross(dz,dx));return o;
}`;
// Rings that widen with distance put the triangles where they are seen.
const rings = 300, spokes = 360, xyz = [], index = [];
for (let i = 0; i <= rings; i++)
  for (let j = 0; j < spokes; j++) {
    const r = 0.4 + 2600 * (i / rings) ** 4.2 + 46 * (i / rings), a = (j / spokes) * 2 * Math.PI;
    xyz.push(r * Math.cos(a), 0, r * Math.sin(a));
    if (i < rings) {
      const p = i * spokes + j, q = i * spokes + ((j + 1) % spokes);
      index.push(p, q, p + spokes, q, q + spokes, p + spokes);
    }
  }
const surface = new T.BufferGeometry();
surface.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
surface.setIndex(index);
const water = new T.Mesh(
  surface,
  new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { toSun: { value: toSun }, time },
    vertexShader: `uniform float time;varying vec3 vWorld;varying vec2 vRest;${swell}
void main(){
 vec3 p=(modelMatrix*vec4(position,1.)).xyz,n;vRest=p.xz;
 p+=swell(p.xz,time,n)*exp(-length(p.xz-cameraPosition.xz)*.004);
 vWorld=p;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`,
    fragmentShader: `uniform float time;varying vec3 vWorld;varying vec2 vRest;${noise}${skyColour}${swell}
float ripple(vec2 p){return fbm(vec3(p*.9+vec2(time*.35,time*.2),time*.28),4)+.5*fbm(vec3(p*2.7-vec2(time*.5,0.),time*.5),3);}
void main(){
 vec3 n;vec3 o=swell(vRest,time,n);
 vec3 toEye=cameraPosition-vWorld;float dist=length(toEye);vec3 V=toEye/dist;
 float e=.05+dist*.0015,r=ripple(vRest);
 vec2 g=vec2(ripple(vRest+vec2(e,0.))-r,ripple(vRest+vec2(0.,e))-r)/e;
 n=mix(vec3(0.,1.,0.),n,exp(-dist*.004));
 n=normalize(n-vec3(g.x,0.,g.y)*.17/(1.+dist*.012));
 float f=.02+.98*pow(1.-max(0.,dot(n,V)),5.);
 vec3 R=reflect(-V,n);R.y=abs(R.y)+.01;R=normalize(R);
 vec3 deep=vec3(.006,.030,.045)+vec3(.02,.10,.09)*smoothstep(-.5,1.1,o.y)*(.4+.6*max(0.,dot(-V.xz,toSun.xz)));
 vec3 c=mix(deep,skyColour(R)*.92,f);
 c+=vec3(1.,.55,.22)*pow(max(0.,dot(R,toSun)),420.)*9.;
 float foam=smoothstep(.62,1.05,o.y+.35*fbm(vec3(vRest*1.3,time*.25),5))*smoothstep(.45,.62,fbm(vec3(vRest*3.1,time*.3),4));
 c=mix(c,vec3(.75,.55,.48),foam*.55*exp(-dist*.012));
 c=mix(c,skyColour(normalize(vec3(-V.x,.012,-V.z))),1.-exp(-dist*dist*.0000012));
 gl_FragColor=vec4(c,1.);
}`,
  }),
);
water.frustumCulled = false;
scene.add(water);

// A small sloop, close-hauled and backlit.
const boat = new T.Group();
const glow = new T.DirectionalLight(0xff9a55, 5);
glow.position.copy(toSun);
// Sky light from behind the camera keeps the near side readable.
const fill = new T.DirectionalLight(0xffc7a0, 1.5);
fill.position.set(-0.5, 0.45, 1);
scene.add(boat, glow, fill, new T.HemisphereLight(0x8f95c8, 0x2a3a48, 2.2));
const standard = (color, roughness, more) =>
  new T.MeshStandardMaterial({ color, roughness, side: T.DoubleSide, ...more });
function part(g, m, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(g, m);
  mesh.position.set(x, y, z);
  boat.add(mesh);
  return mesh;
}
// Hull sections swept from transom to bow, each closing at the deck line.
const N = 48, M = 20, RIM = 0.72;
const beamAt = (u) => 1.16 * Math.sin(Math.PI * Math.min(1, 0.27 + 0.73 * u)) ** 0.75;
const alongAt = (u, depth) => u * 7 - 3.4 - 1.1 * depth * u ** 3 + 0.25 * depth * (1 - u);
const hull = [], hullIndex = [];
for (let i = 0; i <= N; i++)
  for (let j = 0; j <= M; j++) {
    const u = i / N, a = ((j / M) * 2 - 1) * (Math.PI / 2), depth = Math.cos(a) ** 0.8;
    hull.push(alongAt(u, depth), RIM + 0.3 * u ** 3 - (0.75 + 0.45 * Math.sin(Math.PI * u)) * depth, beamAt(u) * Math.sin(a));
    if (i < N && j < M) {
      const p = i * (M + 1) + j;
      hullIndex.push(p, p + 1, p + M + 1, p + 1, p + M + 2, p + M + 1);
    }
  }
// The transom fans out from the middle of the first section.
const stern = hull.length / 3;
hull.push(-3.3, RIM - 0.2, 0);
for (let j = 0; j < M; j++) hullIndex.push(stern, j + 1, j);
const shell = new T.BufferGeometry();
shell.setAttribute("position", new T.Float32BufferAttribute(hull, 3));
shell.setIndex(hullIndex);
shell.computeVertexNormals();
part(shell, standard(0xa32018, 0.3));
const deck = [], deckIndex = [], rail = [[], []];
for (let i = 0; i <= N; i++) {
  const u = i / N, y = RIM + 0.3 * u ** 3;
  for (const side of [-1, 1]) {
    deck.push(alongAt(u, 0), y - 0.03, side * beamAt(u));
    rail[(side + 1) / 2].push(new T.Vector3(alongAt(u, 0), y + 0.02, side * beamAt(u)));
  }
  if (i < N) deckIndex.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
}
const planks = new T.BufferGeometry();
planks.setAttribute("position", new T.Float32BufferAttribute(deck, 3));
planks.setIndex(deckIndex);
planks.computeVertexNormals();
part(planks, standard(0xb98750, 0.55));
for (const line of rail)
  part(new T.TubeGeometry(new T.CatmullRomCurve3(line), 80, 0.045, 8), standard(0xf3e6cf, 0.4));
part(new T.RoundedBoxGeometry(2.1, 0.55, 1.15, 3, 0.16), standard(0xe9dfcc, 0.5), -0.2, 0.86, 0);
part(new T.CylinderGeometry(0.045, 0.07, 9, 12), standard(0xd9b27c, 0.45), 0.7, 5, 0);
part(new T.CylinderGeometry(0.04, 0.04, 3.7, 10), standard(0xd9b27c, 0.45), -1.15, 1.75, 0).rotation.z = Math.PI / 2;
// Sails: a triangle of cloth with some belly in it.
function sail(tack, clew, head, belly) {
  const g = new T.BufferGeometry(), p = [], ix = [], n = 18;
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= n; j++) {
      const v = i / n, u = (j / n) * (1 - v), w = 1 - u - v;
      const bulge = belly * Math.sin(Math.PI * Math.min(1, j / n)) * Math.sin(Math.PI * Math.min(1, v * 0.85 + 0.15));
      p.push(tack[0] * w + clew[0] * u + head[0] * v, tack[1] * w + clew[1] * u + head[1] * v, bulge);
      if (i < n && j < n) { const a = i * (n + 1) + j; ix.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); }
    }
  g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
  g.setIndex(ix);
  g.computeVertexNormals();
  return part(g, standard(0xf6ead6, 0.9, { emissive: 0xffc58a, emissiveIntensity: 0.34 }));
}
sail([0.62, 1.9], [-2.95, 1.85], [0.66, 9.2], 0.62);
sail([3.45, 1.1], [0.35, 1.6], [0.78, 8.1], 0.5);

// The boat's height and lean come from the waves under it.
function heightAt(x, z, t) {
  let h = 0;
  for (const [dx, dz, length, a] of waves) {
    const l = Math.hypot(dx, dz), k = (2 * Math.PI) / length;
    h += a * Math.sin(k * ((dx * x + dz * z) / l) - Math.sqrt(9.81 * k) * t * 0.75);
  }
  return h;
}
run((t) => {
  time.value = t;
  sky.position.copy(camera.position);
  water.position.set(camera.position.x, 0, camera.position.z);
  const heading = 0.42, c = Math.cos(heading), s = -Math.sin(heading);
  const bow = heightAt(2.6 * c, 2.6 * s, t), stern = heightAt(-2.6 * c, -2.6 * s, t);
  const port = heightAt(-s, c, t), starboard = heightAt(s, -c, t);
  boat.position.y = 0.05 + (bow + stern + port + starboard) / 4;
  boat.rotation.set(0.17 + 0.35 * Math.atan2(starboard - port, 2), heading, 0.8 * Math.atan2(bow - stern, 5.2));
});

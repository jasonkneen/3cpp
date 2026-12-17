import * as T from "three";
// The ship stays in a local tangent frame. Transport that frame over the
// sphere, so altitude and steering stay well conditioned even at the poles.
export const radius = 5200;
const east = new T.Vector3(1, 0, 0),
  zenith = new T.Vector3(0, 1, 0),
  south = new T.Vector3(0, 0, 1);
export const globe = {
  east: { value: east },
  zenith: { value: zenith },
  south: { value: south },
};
export function home() {
  east.set(1, 0, 0);
  zenith.set(0, 1, 0);
  south.set(0, 0, 1);
}
export function advance(yaw, metres) {
  const axis = east
    .clone()
    .multiplyScalar(-Math.cos(yaw))
    .addScaledVector(south, Math.sin(yaw));
  const angle = metres / radius;
  zenith.applyAxisAngle(axis, angle).normalize();
  south.applyAxisAngle(axis, angle).normalize();
  east.crossVectors(zenith, south).normalize();
  south.crossVectors(east, zenith).normalize();
}
// The same analytical relief runs in the vertex shader below and in the
// height probes used for the tyres, boots and landing gear.
function relief(x, y, z) {
  const { sin, cos, hypot } = Math;
  const distance = hypot(x, y, z + 35);
  const ridge = Math.max(0, Math.min(1, (distance - 83) / 36));
  const broad =
    sin(0.003 * x + 0.002 * y) * cos(0.004 * z - 0.002 * y) +
    0.42 * sin(0.009 * z + 0.011 * x + 0.004 * y);
  return (
    0.085 * sin(x * 1.25 + z * 0.87) * cos(z * 0.68) +
    0.08 * sin(z * 1.54 + x * 0.31) +
    0.56 * sin(x * 0.12) * sin(z * 0.09) +
    0.22 * cos(x * 0.19 + z * 0.15) +
    ridge *
      (18 +
        5 * sin(x * 0.065 + z * 0.04) +
        4 * cos(z * 0.08 - x * 0.035) +
        1.1 * sin(z * 0.19 + x * 0.1) +
        0.35 * sin(x * 0.33 + z * 0.24)) *
      (1 - Math.min(1, Math.max(0, (distance - 160) / 100))) +
    Math.min(1, Math.max(0, (distance - 120) / 390)) *
      (85 * broad + 12 * sin(x * 0.045 + y * 0.02) * sin(z * 0.037))
  );
}
export function height(x, z) {
  const y = Math.sqrt(Math.max(0, radius * radius - x * x - z * z));
  return (
    y -
    radius +
    relief(
      east.x * x + zenith.x * y + south.x * z,
      east.y * x + zenith.y * y + south.y * z - radius,
      east.z * x + zenith.z * y + south.z * z,
    )
  );
}
export const terrainVertex = `
uniform vec3 east;
uniform vec3 zenith;
uniform vec3 south;
varying vec3 point;
varying vec3 world;
const float R=${radius}.;
float relief(vec3 v,float detail){
 float x=v.x,y=v.y,z=v.z;
 float d=length(v+vec3(0.,0.,35.));
 float ridge=clamp((d-83.)/36.,0.,1.);
 float broad=sin(.003*x+.002*y)*cos(.004*z-.002*y)+.42*sin(.009*z+.011*x+.004*y);
 return detail*(.085*sin(x*1.25+z*.87)*cos(z*.68)+.08*sin(z*1.54+x*.31))+.56*sin(x*.12)*sin(z*.09)+.22*cos(x*.19+z*.15)
 +ridge*(18.+5.*sin(x*.065+z*.04)+4.*cos(z*.08-x*.035)+1.1*sin(z*.19+x*.1)+.35*sin(x*.33+z*.24))*(1.-clamp((d-160.)/100.,0.,1.))
 +clamp((d-120.)/390.,0.,1.)*(85.*broad+12.*sin(x*.045+y*.02)*sin(z*.037));
}
void main(){
 vec3 base=position;
 if(position.y>0.)base.y=sqrt(max(0.,R*R-dot(base.xz,base.xz)))-R;
 vec3 radial=base+vec3(0.,R,0.);
 world=mat3(east,zenith,south)*radial-vec3(0.,R,0.);
 float lift=relief(world,1.-smoothstep(120.,180.,length(base)));
 vec3 axis=mix(vec3(0.,1.,0.),radial/R,smoothstep(160.,350.,length(base)));
 point=base+axis*lift;
 if(position.y>0.)point.y+=position.y-1.;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(point,1.);
}`;
// Metre-spaced square around the observer. Rings share the square's exact
// perimeter vertices, then widen geometrically and converge at the antipode.
export function terrainGrid() {
  const verts = [],
    indices = [],
    n = 240,
    k = n + 1;
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const a = j * k + i;
      verts.push(i - n / 2, 1, j - n / 2);
      if (i * j) indices.push(a - k - 1, a - 1, a, a - k - 1, a, a - k);
    }
  let edge = [];
  for (let i = 0; i < n; i++) edge.push(i);
  for (let i = 0; i < n; i++) edge.push(n + i * k);
  for (let i = 0; i < n; i++) edge.push(n * k + n - i);
  for (let i = 0; i < n; i++) edge.push((n - i) * k);
  const initial = edge.slice();
  // Start at roughly 1.3 m spacing to avoid stretching ridge triangles.
  for (let j = 1; j <= 174; j++) {
    const next = [],
      t = Math.expm1((6.1 * j) / 174) / Math.expm1(6.1);
    for (const a of initial) {
      const x = verts[a * 3],
        z = verts[a * 3 + 2],
        r = Math.hypot(x, z);
      const start = Math.asin(r / radius),
        angle = start + t * (Math.PI - start);
      const s = (radius * Math.sin(angle)) / r;
      next.push(verts.length / 3);
      verts.push(x * s, radius * (Math.cos(angle) - 1), z * s);
    }
    for (let i = 0; i < edge.length; i++) {
      const h = (i + 1) % edge.length;
      indices.push(edge[i], edge[h], next[h], edge[i], next[h], next[i]);
    }
    edge = next;
  }
  return { verts, indices };
}

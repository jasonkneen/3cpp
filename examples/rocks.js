import * as T from "three";
import { globe, radius, terrainVertex } from "./planet.js";

// Sample a fixed 3D lattice intersecting the planet's surface. A cell's
// id, shape and position never depend on the ship or the current tile.
function scatter(center) {
  const grid = 4,
    span = 36;
  const axes = ["x", "y", "z"].sort(
    (a, b) => Math.abs(center[a]) - Math.abs(center[b]),
  );
  const [u, v, w] = axes,
    cx = Math.round(center[u] / grid),
    cy = Math.round(center[v] / grid);
  const verts = [],
    indices = [];
  const p = new T.Vector3(),
    normal = new T.Vector3(),
    across = new T.Vector3(),
    along = new T.Vector3();
  for (let a = cx - span; a <= cx + span; a++)
    for (let b = cy - span; b <= cy + span; b++) {
      const c = Math.round(
        Math.sign(center[w]) * Math.sqrt((radius / grid) ** 2 - a * a - b * b),
      );
      for (let h = c - 2; h <= c + 2; h++) {
        p[u] = a;
        p[v] = b;
        p[w] = h;
        let seed =
          Math.imul(p.x, 73856093) ^
          Math.imul(p.y, 19349663) ^
          Math.imul(p.z, 83492791);
        const random = () =>
          ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
        p.set(
          (p.x + random() - 0.5) * grid,
          (p.y + random() - 0.5) * grid,
          (p.z + random() - 0.5) * grid,
        );
        if (Math.abs(p.length() - radius) > 2.5) continue;
        normal.copy(p).normalize();
        p.copy(normal).multiplyScalar(radius);
        if (
          Math.abs(p.y - radius) < 1 &&
          (Math.hypot(p.x, p.z) < 8 || Math.hypot(p.x + 10, p.z + 14) < 9)
        )
          continue;
        across.set(0, 0, 1);
        if (Math.abs(normal.z) > 0.95) across.set(1, 0, 0);
        across.crossVectors(normal, across).normalize();
        along.crossVectors(normal, across);
        const size = 0.08 + random() ** 5 * 0.84,
          k = verts.length / 3;
        const vertex = (x, y, z) =>
          verts.push(
            ...p
              .clone()
              .addScaledVector(across, x)
              .addScaledVector(along, z)
              .addScaledVector(normal, y)
              .toArray(),
          );
        vertex(0, size * 0.74, 0);
        for (let j = 0; j < 6; j++) {
          const angle = (j * Math.PI) / 3,
            s = size * (0.64 + random() * 0.54);
          vertex(s * Math.cos(angle), -size * 0.26, s * Math.sin(angle) * 0.7);
          indices.push(k, k + 1 + j, k + 1 + ((j + 1) % 6));
        }
      }
    }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
  geometry.setIndex(indices);
  return geometry;
}
export function addRocks(scene, camera) {
  const anchor = new T.Vector3();
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { ...globe, eye: { value: camera.position } },
    vertexShader:
      terrainVertex.split("void main()")[0] +
      `
 void main(){
 vec3 radial=normalize(position)*R;
 world=radial-vec3(0.,R,0.);
 point=transpose(mat3(east,zenith,south))*radial-vec3(0.,R,0.);
 float size=1.-smoothstep(72.,110.,length(point.xz));
 point.y+=relief(world,1.)+(length(position)-R)*size-(1.-size);
 gl_Position=projectionMatrix*modelViewMatrix*vec4(point,1.);
 }`,
    fragmentShader: `varying vec3 point;uniform vec3 eye;
 void main(){
 float d=distance(eye,point);
 if(length(point.xz)>109.)discard;
 vec3 n=normalize(cross(dFdx(point),dFdy(point)));
 float l=max(0.,dot(n,normalize(vec3(-1.,.72,-.4))));
 vec3 rock=mix(vec3(.32,.154,.134),vec3(.73,.405,.29),l);
 gl_FragColor=vec4(mix(rock,vec3(1.,.735,.59),smoothstep(12.,184.,d)*.93),1.);
 }`,
  });
  const mesh = new T.Mesh(new T.BufferGeometry(), material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return () => {
    mesh.visible = camera.position.y < 240;
    if (!mesh.visible) return;
    const center = globe.zenith.value.clone().multiplyScalar(radius);
    if (anchor.distanceTo(center) > 26) {
      anchor.copy(center);
      mesh.geometry.dispose();
      mesh.geometry = scatter(center);
    }
  };
}

import {
  noise,
  skyFragment,
  terrainFragment,
} from "../../space/src/planet/vale/shaders.js";
import { shipShadow } from "./shadows.js";
import { addRocks } from "./rocks.js";
import * as T from "three";
const { sin, cos, hypot } = Math;
import { height, terrainGrid, terrainVertex, globe } from "./planet.js";
// Interpolate the same diagonal split as the indexed terrain mesh.
export function groundHeight(x, z) {
  const i = Math.floor(x),
    j = Math.floor(z),
    u = x - i,
    v = z - j;
  return (
    (1 - Math.max(u, v)) * height(i, j) +
    Math.min(u, v) * height(i + 1, j + 1) +
    (u > v ? (u - v) * height(i + 1, j) : (v - u) * height(i, j + 1))
  );
}
export function surfaceQuery(p, o, options) {
  const e = options?.normalEps === undefined ? 2 : 0.15;
  const { x, y, z } = p,
    h = groundHeight(x, z);
  o.normal
    .set(
      groundHeight(x - e, z) - groundHeight(x + e, z),
      2 * e,
      groundHeight(x, z - e) - groundHeight(x, z + e),
    )
    .normalize();
  o.direction.copy(o.normal);
  o.surfacePosition.set(x, h, z);
  o.altitude = y - h;
  return o;
}
function paint(geometry, uniforms, fragment, vertex) {
  return new T.Mesh(
    geometry,
    new T.ShaderMaterial({
      side: T.DoubleSide,
      uniforms,
      vertexShader:
        vertex ??
        `varying vec3 point;
void main(){point=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: "varying vec3 point;\n" + noise + fragment,
    }),
  );
}
export function addVale(scene, camera, view, ship, renderer, key, system) {
  const prefix = system ? "#define SYSTEM\n" : "";
  const lighting = system ? { starDirection: { value: system.sun } } : {};
  const shadow = shipShadow(renderer, ship, key);
  const car = new T.Vector3(),
    walker = new T.Vector3();
  const sky = paint(
    new T.SphereGeometry(51000, 64, 48),
    { eye: { value: camera.position }, ...globe, ...lighting },
    prefix + skyFragment,
  );
  sky.material.depthWrite = false;
  sky.renderOrder = system ? 100 : -100;
  scene.add(sky);
  sky.frustumCulled = false;
  const { verts, indices } = terrainGrid();
  const updateRocks = addRocks(scene, camera);
  const ground = new T.BufferGeometry();
  ground.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
  ground.setIndex(indices);
  const clock = { value: 0 };
  let distant;
  if (system) {
    const low = terrainGrid(32, 72);
    distant = new T.BufferGeometry();
    distant.setAttribute(
      "position",
      new T.Float32BufferAttribute(low.verts, 3),
    );
    distant.setIndex(low.indices);
  }
  const planets = (system?.shifts ?? [null]).map((shift, i) => {
    const terrain = paint(
      ground,
      {
        ...globe,
        ...lighting,
        clock,
        ...(system ? { shift: { value: shift }, biome: { value: i } } : {}),
        shipPos: { value: ship.position },
        eye: { value: camera.position },
        car: { value: car },
        walker: { value: walker },
        heading: { value: view.roverForward },
      },
      prefix + "#define VALE_CONTACT_SHADOWS\n" + terrainFragment,
      prefix + terrainVertex,
    );
    terrain.frustumCulled = false;
    terrain.material.map = shadow.texture;
    scene.add(terrain);
    return terrain;
  });
  const markers = (system ? [] : view.surveySites).map((site) => {
    const group = new T.Group();
    group.position.copy(site.position);
    const mat = new T.MeshBasicMaterial({ color: 0x67ffed });
    for (let j = -1; j < 2; j++) {
      const shard = new T.Mesh(new T.OctahedronGeometry(0.52), mat);
      shard.scale.y = j ? 1.8 : 3;
      shard.position.set(j * 0.63, j ? 0.6 : 1.2, 0);
      shard.rotation.z = -j * 0.47;
      group.add(shard);
    }
    scene.add(group);
    return group;
  });
  return (flying = false, landing = false) => {
    clock.value = performance.now() * 0.001;
    if (system) {
      system.sync();
      key.position.copy(system.sun).multiplyScalar(9);
      planets.forEach((mesh, i) => {
        mesh.geometry = i === system.current ? ground : distant;
        mesh.renderOrder = i === system.current ? 0 : 1;
      });
    }
    sky.position.copy(camera.position);
    updateRocks(system && (!flying || landing));
    shadow.update(camera);
    if (flying) car.setScalar(1e5);
    else car.copy(view.roverPosition);
    if (flying || view.mode !== "eva") walker.setScalar(1e5);
    else walker.copy(view.evaPosition);
    markers.forEach((m, i) => {
      m.visible = !flying && !view.surveySites[i].collected;
      m.position.copy(view.surveySites[i].position);
    });
  };
}

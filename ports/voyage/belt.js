import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
} from "../../src/core.js";
// Specialize only the two pinned asteroid programs. Keep the game's original
// noise, lighting, distance fade and exposure for the far field.
export function billboard(spec) {
  const vs = spec.vs
    .replace("void main() {", "out vec2 disk; void main() {")
    .replace(
      /positionLocal = position;[\s\S]*?v_positionViewDirection = \( - v_positionView \);/,
      `
 mat4 instance=mat4(nodeAttribute0,nodeAttribute1,nodeAttribute2,nodeAttribute3);
 mat4 view=cameraViewMatrix*nodeUniform14*instance;
 float radius=length(view[0].xyz)*0.90;
 disk=position.xy;
 v_positionView=view[3].xyz+vec3(disk*radius,0.);
 v_positionViewDirection=-v_positionView;
 nodeVarying6=transpose(mat3(view))*vec3(disk,0.)/radius;
 v_normalViewGeometry=normal;
 `,
    );
  const fs = spec.fs
    .replace(
      "void main() {",
      `in vec2 disk; void main() {
 float rr=dot(disk,disk);
 if(rr>1.0)discard;`,
    )
    .replace(
      "normalize( v_normalViewGeometry )",
      "normalize( vec3(disk,sqrt(max(0.,1.-rr))) )",
    );
  if (!vs.includes("disk=position.xy") || !fs.includes("sqrt(max(0.,1.-rr))"))
    throw Error("Belt shaders changed");
  return { ...spec, vs, fs };
}
function batch(obj, far) {
  const g = new BufferGeometry(),
    capacity = obj.instanceMatrix.count;
  if (far) {
    g.setAttribute(
      "position",
      new Float32BufferAttribute(
        [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0],
        3,
      ),
    );
    g.setAttribute(
      "normal",
      new Float32BufferAttribute(new Float32Array(18), 3),
    );
  } else {
    g.setAttribute("position", obj.geometry.attributes.position);
    g.setAttribute("normal", obj.geometry.attributes.normal);
    g.setIndex(obj.geometry.index);
  }
  if (obj.geometry.attributes.fade)
    g.setAttribute(
      "fade",
      new InstancedBufferAttribute(new Float32Array(capacity), 1),
    );
  const mat = Object.create(obj.material);
  mat.key += far ? "Disk" : "Near";
  return new InstancedMesh(g, mat, capacity);
}
export function drawBelt(renderer, obj, camera, t) {
  let pair = renderer.resources.get(obj);
  if (!pair) {
    pair = [batch(obj, false), batch(obj, true)];
    renderer.resources.set(obj, pair);
  }
  const [near, far] = pair;
  near.count = far.count = 0;
  const a = obj.instanceMatrix.array,
    v = camera.matrixWorldInverse.elements,
    f = t.height * camera.projectionMatrix.elements[5] * 0.5,
    fade = obj.geometry.attributes.fade;
  for (let i = 0; i < obj.count; i++) {
    const j = i * 16,
      z = -(v[2] * a[j + 12] + v[6] * a[j + 13] + v[10] * a[j + 14] + v[14]);
    const r2 = a[j] ** 2 + a[j + 1] ** 2 + a[j + 2] ** 2;
    const dst = z > 0 && r2 * f * f < 0.81 * z * z ? far : near;
    const k = dst.count++;
    dst.instanceMatrix.array.set(a.subarray(j, j + 16), k * 16);
    if (fade) dst.geometry.attributes.fade.array[k] = fade.array[i];
  }
  const stats = renderer.pipe.stats;
  stats.impostors = (stats.impostors || 0) + far.count;
  stats.fullRocks = (stats.fullRocks || 0) + near.count;
  for (const dst of pair)
    if (dst.count) {
      dst.matrixWorld.copy(obj.matrixWorld);
      dst.instanceMatrix.needsUpdate = true;
      if (fade) dst.geometry.attributes.fade.needsUpdate = true;
      renderer.draw(dst, camera, t);
    }
}

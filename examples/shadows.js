import * as T from "three";

// Rasterise the real silhouette along the sun direction. The terrain shader
// samples it at the surface point, so the shadow drapes over local relief.
export function shipShadow(renderer, ship, light) {
  let initialized = false;
  const previousPose = new T.Quaternion(),
    previousSun = new T.Vector3();
  const nose = ship.getObjectByName("nose-strut");
  let previousFold;
  const target = new T.WebGLRenderTarget(384, 384);
  const camera = new T.OrthographicCamera(-10, 10, 10, -10, 0.1, 70);
  const mask = new T.MeshBasicMaterial({ color: 0xffffff, side: T.DoubleSide });
  const meshes = [];
  ship.traverse((o) => {
    if (o.isMesh && !o.material.transparent) meshes.push([o, o.material]);
  });
  const direction = light.position.clone().normalize();
  const sky = new T.Vector3();
  const seen = new Set();
  ship.traverse((o) => {
    const m = o.material;
    if (!m?.isMeshStandardMaterial || seen.has(m)) return;
    seen.add(m);
    const hook = m.onBeforeCompile;
    m.onBeforeCompile = function (shader, r) {
      hook.call(this, shader, r);
      shader.uniforms.skyAxis = { value: sky };
      shader.fragmentShader =
        "uniform vec3 skyAxis;\n" +
        shader.fragmentShader.replace(
          "if(coating.y>0.){",
          `
 float heightOfReflection=dot(reflect(-V,normal),skyAxis);
 vec3 skyColor=mix(vec3(.76,.35,.18),vec3(.28,.57,.95),smoothstep(-.18,.25,heightOfReflection));
 skyColor+=vec3(1.5,1.35,1.15)*exp(-abs(heightOfReflection)*mix(21.,4.,rough));
 vec3 fresnelEnv=mix(f0,vec3(1.),pow(1.-nv,5.));
 rgb+=skyColor*fresnelEnv*(1.-rough*.72)*.7;
 if(coating.y>0.){`,
        );
    };
  });
  return {
    texture: target.texture,
    update(view) {
      view.updateWorldMatrix(true, false);
      sky.set(0, 1, 0).transformDirection(view.matrixWorldInverse);
      if (ship.position.y > 260 && initialized) return;
      direction.copy(light.position).normalize();
      // The orthographic mask is ship-relative. Translation doesn't
      // invalidate it. Refresh on movement of the silhouette or the sun.
      const fold = nose?.rotation.z;
      if (
        initialized &&
        fold === previousFold &&
        Math.abs(previousPose.dot(ship.quaternion)) > 0.99999995 &&
        previousSun.distanceToSquared(direction) < 0.000001
      )
        return;
      previousFold = fold;
      previousPose.copy(ship.quaternion);
      previousSun.copy(direction);
      initialized = true;
      camera.position.copy(ship.position).addScaledVector(direction, 30);
      camera.lookAt(ship.position);
      const before = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(target);
        for (const [o] of meshes) o.material = mask;
        renderer.render(ship, camera);
      } finally {
        for (const [o, m] of meshes) o.material = m;
        renderer.setRenderTarget(before);
      }
    },
  };
}

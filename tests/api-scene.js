import * as T from "three";
export function exercise(renderer, read) {
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 3;
  const mesh = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.ShaderMaterial({
      uniforms: { shade: { value: new T.Vector3(0.2, 0.8, 0.4) } },
      fragmentShader:
        "uniform vec3 shade; void main(){gl_FragColor=vec4(shade,1.);}",
    }),
  );
  scene.add(mesh);
  function draw(name) {
    renderer.render(scene, camera);
    return read(name);
  }
  if (draw("custom")) return;
  mesh.material = new T.MeshLambertMaterial();
  if (draw("unlit")) return;
  const light = new T.PointLight(0xff0000, 2);
  light.position.z = 1;
  scene.add(light);
  if (draw("red")) return;
  scene.remove(light);
  scene.add(new T.HemisphereLight(0x00ff00, 0x00ff00, 2));
  if (draw("green")) return;
  scene.fog = new T.FogExp2(0x0000ff, 2);
  if (draw("blue")) return;
  scene.clear();
  scene.fog = null;
  scene.add(new T.Sprite(new T.SpriteMaterial({ color: 0xff00ff })));
  if (draw("sprite")) return;
  scene.clear();
  // Only its bone brings this square into view.
  const square = new T.PlaneGeometry().translate(5, 0, 0),
    bone = new T.Bone();
  square.setAttribute(
    "skinIndex",
    new T.BufferAttribute(new Uint16Array(16), 4),
  );
  square.setAttribute(
    "skinWeight",
    new T.BufferAttribute(
      Float32Array.from({ length: 16 }, (_, i) => +(i % 4 === 0)),
      4,
    ),
  );
  const skinned = new T.SkinnedMesh(
    square,
    new T.MeshBasicMaterial({ color: 0xffff00 }),
  );
  skinned.add(bone);
  skinned.bind(new T.Skeleton([bone]));
  bone.position.x = -5;
  scene.add(skinned);
  if (draw("skinned")) return;
  scene.clear();
  const g = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry());
  g.setAttribute(
    "instanceTint",
    new T.InstancedBufferAttribute(new Float32Array([0, 1, 1]), 3),
  );
  const material = new T.ShaderMaterial({
    vertexShader:
      "attribute vec3 instanceTint; varying vec3 paint; void main(){paint=instanceTint;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader:
      "varying vec3 paint;void main(){gl_FragColor=vec4(paint,1.);}",
  });
  scene.add(new T.Mesh(g, material));
  if (draw("instances")) return;
  const instance = scene.children[0];
  instance.position.x = 0.75;
  mesh.renderOrder = 1;
  scene.add(mesh, light);
  draw("restored");
}

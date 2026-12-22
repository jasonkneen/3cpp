// Texture maps on a standard material, for tests/pbr.mjs.
import { reader } from "./framebuffer-scenes.js";
export async function maps(T, backend) {
  const r = new T[backend]();
  await r.init?.();
  const { pixel, error: fault } = reader(r);
  r.setSize(64, 64);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(90, 1, 0.1, 10);
  camera.position.z = 1;
  const texture = (bytes) =>
    new T.DataTexture(new Uint8Array(bytes), bytes.length / 4, 1);
  const normalMap = texture([128, 128, 255, 255]);
  const orm = texture([255, 200, 0, 255]);
  const source = texture([255, 255, 255, 255]);
  const map = source.clone();
  map.repeat.set(2, 1);
  map.wrapS = T.RepeatWrapping;
  const material = new T.MeshStandardMaterial({
    map,
    normalMap,
    metalnessMap: orm,
    roughnessMap: orm,
    aoMap: orm,
    metalness: 1,
    flatShading: true,
  });
  const light = new T.DirectionalLight(0xffffff, 2);
  light.position.set(0, 0, 2);
  scene.add(
    new T.Mesh(new T.PlaneGeometry(2, 2), material),
    light,
    new T.AmbientLight(0xffffff, 0.5),
  );
  const draw = () => {
    r.render(scene, camera);
    return pixel(40, 32);
  };
  const placeholder = await draw();
  source.image = texture([255, 0, 0, 255, 0, 255, 0, 255]).image;
  source.needsUpdate = true;
  const red = await draw(),
    green = await pixel(56, 32);
  normalMap.image.data.set([255, 128, 128, 255]);
  normalMap.needsUpdate = true;
  const unlit = await draw();
  orm.image.data.set([0, 200, 0, 255]);
  orm.needsUpdate = true;
  const occluded = await draw();
  normalMap.image.data.set([128, 128, 255, 255]);
  normalMap.needsUpdate = true;
  orm.image.data.set([255, 200, 255, 255]);
  orm.needsUpdate = true;
  const metal = await draw();
  orm.image.data.set([255, 20, 255, 255]);
  orm.needsUpdate = true;
  const smooth = await draw();
  const error = fault();
  r.dispose();
  return {
    placeholder,
    sourceRepeat: source.repeat.x,
    red,
    green,
    unlit,
    occluded,
    metal,
    smooth,
    error,
  };
}

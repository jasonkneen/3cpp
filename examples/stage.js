// Shared set-up for the demos: renderer, HDR post-processing, resizing and the
// frame loop. Each demo adds its own scene and an update(seconds, delta).
import * as T from "three";

// Ordinary screens are drawn a little larger and scaled down, for clean edges.
// A machine that cannot keep up gets fewer pixels.
let most = 2;
const pixelRatio = () => Math.min(most, Math.max(1.5, devicePixelRatio));

export function stage({
  fov = 40,
  position = [0, 2, 8],
  target = [0, 0, 0],
  near = 0.1,
  far = 200,
  exposure = 1,
  bloom = [0.6, 0.5, 1],
  orbit = {},
  shadows = false,
} = {}) {
  const renderer = new T.WebGLRenderer({ preserveDrawingBuffer: true });
  renderer.setPixelRatio(pixelRatio());
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.shadowMap.enabled = shadows;
  document.body.prepend(renderer.domElement);

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(fov, 1, near, far);
  camera.position.set(...position);
  camera.lookAt(...target);
  let controls = null;
  if (orbit) {
    controls = new T.OrbitControls(camera, renderer.domElement);
    controls.target.set(...target);
    Object.assign(controls, { enableDamping: true, enablePan: false }, orbit);
  }

  // Scenes stay linear and unclamped until OutputPass. FXAA then works on the
  // finished image, because offscreen targets have a single sample.
  const composer = new T.EffectComposer(renderer);
  composer.addPass(new T.RenderPass(scene, camera));
  composer.addPass(
    new T.UnrealBloomPass(new T.Vector2(innerWidth, innerHeight), ...bloom),
  );
  composer.addPass(new T.OutputPass());
  const fxaa = new T.ShaderPass(T.FXAAShader);
  composer.addPass(fxaa);

  function resize() {
    const ratio = pixelRatio();
    renderer.setPixelRatio(ratio);
    renderer.setSize(innerWidth, innerHeight, false);
    composer.setPixelRatio(ratio);
    composer.setSize(innerWidth, innerHeight);
    fxaa.uniforms.resolution.value.set(
      1 / (innerWidth * ratio),
      1 / (innerHeight * ratio),
    );
    camera.aspect = innerWidth / innerHeight;
    // Keep the subject's width in frame on a tall phone screen.
    camera.fov =
      camera.aspect > 1.2
        ? fov
        : (Math.atan(
            (Math.tan((fov * Math.PI) / 360) * 1.2) / Math.max(camera.aspect, 0.55),
          ) *
            360) /
          Math.PI;
    camera.updateProjectionMatrix();
  }
  resize();
  addEventListener("resize", resize);

  function run(update) {
    let last = 0;
    function draw(ms) {
      const seconds = ms / 1000,
        delta = Math.min(0.05, Math.max(0, seconds - last));
      last = seconds;
      controls?.update();
      update(seconds, delta);
      composer.render(delta);
    }
    let since = 0,
      frames = 0;
    renderer.setAnimationLoop((ms) => {
      // Judge a second or so at a time; a longer gap was a hidden tab.
      if (!since || ms - since > 6000) [since, frames] = [ms, 0];
      else if (++frames === 60) {
        if (ms - since > 60 * 22 && most > 1) {
          most = Math.max(1, Math.min(most, pixelRatio()) - 0.25);
          resize();
        }
        [since, frames] = [ms, 0];
      }
      draw(ms);
    });
    globalThis.demo = { renderer, scene, camera, draw };
  }
  return { renderer, scene, camera, controls, run };
}

// Repeatable random numbers, so every visit builds the same scene.
export function random(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

export const noise = `
float hash(vec3 p){p=fract(p*.3183099+vec3(.71,.113,.419));p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise3(vec3 x){
 vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
  mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm(vec3 p,int octaves){
 float sum=0.,gain=.5;
 for(int i=0;i<octaves;i++){sum+=gain*noise3(p);p=p*2.03+vec3(1.7,9.2,3.1);gain*=.5;}
 return sum;
}`;

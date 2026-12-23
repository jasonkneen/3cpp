// Scenes with copies, for tests/instancing.mjs. `grab` returns a renderer's
// canvas as bytes, top row first.
export const SIZE = 160;
// Every scene is built twice, from copies and from meshes.
function scenes(T) {
  const at = (x, y, z, turn = 0, sx = 1, sy = 1, sz = 1) =>
    new T.Matrix4().compose(
      new T.Vector3(x, y, z),
      new T.Quaternion().setFromEuler(new T.Euler(turn, turn * 0.7, turn / 2)),
      new T.Vector3(sx, sy, sz),
    );
  const spots = [
    at(-1.1, 0.5, 0, 0.5, 1, 0.4, 1.3),
    at(0, 0.6, 0.2, 1.1, 0.5, 1.4, 0.7),
    at(1.1, 0.5, -0.1, 2.2, 1.2, 0.6, 0.5),
    at(0.2, 0.4, 1.2, 0.3, 0.6, 0.6, 0.6),
  ];
  const paints = [0xff5533, 0x44cc66, 0x5577ff, 0xffcc33];
  const box = () => new T.BoxGeometry(0.8, 0.8, 0.8);
  const standard = (o) => new T.MeshStandardMaterial({ roughness: 0.5, ...o });
  function copies(together, geometry, material, matrices, colors) {
    if (together) {
      const mesh = new T.InstancedMesh(geometry, material, matrices.length);
      matrices.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        if (colors) mesh.setColorAt(i, new T.Color(colors[i]));
      });
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    }
    const group = new T.Group();
    matrices.forEach((m, i) => {
      const own = material.clone();
      own.onBeforeCompile = material.onBeforeCompile;
      if (colors) own.color.multiply(new T.Color(colors[i]));
      const mesh = new T.Mesh(geometry, own);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(m);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    });
    return group;
  }
  function stage(...objects) {
    const scene = new T.Scene();
    const sun = new T.DirectionalLight(0xffffff, 3);
    sun.position.set(2, 4, 3);
    sun.castShadow = true;
    const lamp = new T.PointLight(0xffeedd, 12);
    lamp.position.set(-2, 2.5, 2);
    lamp.castShadow = true;
    const floor = new T.Mesh(new T.PlaneGeometry(8, 8), standard());
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(new T.AmbientLight(0xffffff, 0.4), sun, lamp, floor, ...objects);
    return scene;
  }
  // Colours each copy by where it stands, as a game's shader hooks would.
  const hook = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAt;")
      .replace(
        "#include <project_vertex>",
        `#ifdef USE_INSTANCING
vAt=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
#else
vAt=(modelMatrix*vec4(transformed,1.)).xyz;
#endif
#include <project_vertex>`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAt;")
      .replace(
        "#include <map_fragment>",
        "#include <map_fragment>\ndiffuseColor.rgb*=.5+.5*sin(vAt*6.);",
      )
      .replace(
        "#include <color_fragment>",
        "diffuseColor.rgb*=.5+.5*sin(vAt*6.);",
      );
  };
  return {
    lit(together) {
      const mesh = copies(together, box(), standard(), spots, paints);
      // A turned, stretched parent also has to reach the normals.
      mesh.rotation.y = 0.6;
      mesh.scale.set(1.1, 0.8, 1);
      return { scene: stage(mesh) };
    },
    // One geometry and one material across copies and a plain mesh. The
    // second set has no colours and must not pick up the first set's.
    shared(together) {
      const g = box(),
        m = standard();
      const front = copies(together, g, m, spots.slice(0, 2), paints),
        back = copies(together, g, m, spots.slice(2));
      const plain = new T.Mesh(g, m);
      plain.position.set(-0.6, 0.4, 1.3);
      plain.scale.setScalar(0.5);
      return { scene: stage(front, back, plain) };
    },
    mirrored(together) {
      const flip = [at(-1.1, 0.5, 0, 0.5, -1), at(1, 0.5, 0, 0.8, 1, 1, -1)];
      return {
        scene: stage(copies(together, box(), standard(), flip, paints)),
      };
    },
    mixed(together) {
      const some = [spots[0], at(1, 0.5, 0, 0.8, -1), spots[3]];
      return {
        scene: stage(copies(together, box(), standard(), some, paints)),
      };
    },
    hooked(together) {
      const m = standard();
      m.onBeforeCompile = hook;
      return { scene: stage(copies(together, box(), m, spots)) };
    },
    clear(together) {
      const m = standard({ transparent: true, opacity: 0.5 });
      return { scene: stage(copies(together, box(), m, spots, paints)) };
    },
    custom(together) {
      const m = new T.ShaderMaterial({
        vertexShader: `varying vec3 vN;void main(){
vec4 at=vec4(position,1.);
#ifdef USE_INSTANCING
at=instanceMatrix*at;
#endif
vN=normal;gl_Position=projectionMatrix*modelViewMatrix*at;}`,
        fragmentShader:
          "varying vec3 vN;void main(){gl_FragColor=vec4(vN*.5+.5,1.);}",
      });
      return { scene: stage(copies(together, box(), m, spots)) };
    },
    // Two quads share each tint and every quad has its own place.
    geometry(together) {
      const places = [-1.2, -0.4, 0.4, 1.2],
        tints = [1, 0.2, 0.2, 0.1, 0.4, 1];
      const vertex = `attribute vec3 place;attribute vec3 paint;varying vec3 vP;
void main(){vP=paint;gl_Position=projectionMatrix*modelViewMatrix*vec4(position+place,1.);}`;
      const m = new T.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader:
          "varying vec3 vP;void main(){gl_FragColor=vec4(vP,1.);}",
      });
      const make = (rows, paint, every) => {
        const g = new T.InstancedBufferGeometry().copy(
          new T.PlaneGeometry(0.6, 0.6),
        );
        g.instanceCount = rows.length;
        g.setAttribute(
          "place",
          new T.InstancedBufferAttribute(
            new Float32Array(rows.flatMap((x) => [x, 1, 0])),
            3,
          ),
        );
        const a = new T.InstancedBufferAttribute(new Float32Array(paint), 3);
        a.meshPerAttribute = every;
        g.setAttribute("paint", a);
        const mesh = new T.Mesh(g, m);
        mesh.frustumCulled = false;
        return mesh;
      };
      return {
        scene: stage(
          ...(together
            ? [make(places, [...tints, ...tints], 2)]
            : places.map((x, i) =>
                make([x], tints.slice(i < 2 ? 0 : 3, i < 2 ? 3 : 6), 1),
              )),
        ),
      };
    },
  };
}

export async function compare(T, backend, grab) {
  const all = scenes(T);
  const camera = new T.PerspectiveCamera(45, 1, 0.1, 50);
  camera.position.set(1, 3, 5);
  camera.lookAt(0, 0.4, 0);
  async function renderer() {
    const r = new T[backend]({ antialias: false });
    await r.init?.();
    r.setSize(SIZE, SIZE);
    r.shadowMap.enabled = true;
    return r;
  }
  const shoot = (r, scene) => {
    r.render(scene, camera);
    return grab(r, SIZE);
  };
  function differ(a, b) {
    let bad = 0;
    for (let i = 0; i < a.length; i += 4)
      bad += [0, 1, 2].some((k) => Math.abs(a[i + k] - b[i + k]) > 3);
    return bad;
  }
  const out = {};
  const [r, apart] = [await renderer(), await renderer()];
  for (const [name, make] of Object.entries(all)) {
    try {
      const { scene } = make(true);
      const got = shoot(r, scene),
        calls = r.info.render.calls,
        want = shoot(apart, make(false).scene);
      scene.children.slice(4).forEach((o) => (o.visible = false));
      out[name] = {
        bad: differ(got, want),
        drawn: differ(want, shoot(r, scene)),
        calls,
      };
    } catch (e) {
      out[name] = { error: String(e.message ?? e).slice(0, 300) };
    }
  }
  apart.dispose();
  // Changes reach the picture, and one call draws any number of copies.
  const mesh = new T.InstancedMesh(
    new T.BoxGeometry(0.5, 0.5, 0.5),
    new T.MeshBasicMaterial(),
    500,
  );
  mesh.frustumCulled = false;
  const m = new T.Matrix4();
  for (let i = 0; i < 500; i++)
    mesh.setMatrixAt(i, m.makeTranslation((i % 25) - 12, 0, -i / 25));
  const scene = new T.Scene();
  scene.add(mesh);
  const life = {};
  const first = shoot(r, scene);
  life.calls = r.info.render.calls;
  life.triangles = r.info.render.triangles;
  for (let i = 0; i < 500; i++)
    mesh.setMatrixAt(i, m.makeTranslation(0, 1.5, 0));
  mesh.instanceMatrix.needsUpdate = true;
  const moved = shoot(r, scene);
  life.moved = differ(first, moved);
  for (let i = 0; i < 500; i++) mesh.setColorAt(i, new T.Color(0xff0000));
  const red = shoot(r, scene);
  life.painted = differ(moved, red);
  mesh.dispose?.();
  life.afterDispose = differ(red, shoot(r, scene));
  mesh.count = 0;
  life.none = shoot(r, scene).reduce(
    (most, v, i) => (i % 4 < 3 ? Math.max(most, v) : most),
    0,
  );
  life.gl = r.getContext?.()?.getError?.() ?? 0;
  r.dispose();
  return { out, life };
}

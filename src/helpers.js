// Debug-draw helpers: plain Object3D subclasses built from existing line and
// mesh primitives. None of this needs the renderer's cooperation.
import {
  Object3D,
  Line,
  LineSegments,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  BufferGeometry,
  Float32BufferAttribute,
  Color,
  Vector3,
} from "./core.js";
import { Box3 } from "./spatial.js";

export class AxesHelper extends LineSegments {
  type = "AxesHelper";
  constructor(size = 1) {
    const position = [
      0,
      0,
      0,
      size,
      0,
      0,
      0,
      0,
      0,
      0,
      size,
      0,
      0,
      0,
      0,
      0,
      0,
      size,
    ];
    const color = [1, 0, 0, 1, 0.6, 0, 0, 1, 0, 0.6, 1, 0, 0, 0, 1, 0, 0.6, 1];
    super(
      new BufferGeometry()
        .setAttribute("position", new Float32BufferAttribute(position, 3))
        .setAttribute("color", new Float32BufferAttribute(color, 3)),
      new LineBasicMaterial({ vertexColors: true, toneMapped: false }),
    );
  }
}

export class PolarGridHelper extends LineSegments {
  constructor(
    radius = 10,
    sectors = 16,
    rings = 8,
    divisions = 64,
    color1 = 0x444444,
    color2 = 0x888888,
  ) {
    const c1 = new Color(color1),
      c2 = new Color(color2),
      position = [],
      color = [];
    for (let i = 0; i <= sectors; i++) {
      const v = (i / sectors) * (Math.PI * 2),
        x = Math.sin(v) * radius,
        z = Math.cos(v) * radius;
      position.push(0, 0, 0, x, 0, z);
      const c = i % 2 ? c1 : c2;
      color.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    for (let i = 0; i <= rings; i++) {
      const c = i % 2 ? c1 : c2,
        r = radius - (radius / rings) * i;
      for (let j = 0; j < divisions; j++) {
        let v = (j / divisions) * (Math.PI * 2);
        const x1 = Math.sin(v) * r,
          z1 = Math.cos(v) * r;
        v = ((j + 1) / divisions) * (Math.PI * 2);
        const x2 = Math.sin(v) * r,
          z2 = Math.cos(v) * r;
        position.push(x1, 0, z1, x2, 0, z2);
        color.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
    }
    super(
      new BufferGeometry()
        .setAttribute("position", new Float32BufferAttribute(position, 3))
        .setAttribute("color", new Float32BufferAttribute(color, 3)),
      new LineBasicMaterial({ vertexColors: true, toneMapped: false }),
    );
    this.type = "PolarGridHelper";
  }
}

export class BoxHelper extends LineSegments {
  type = "BoxHelper";
  constructor(object, color = 0xffff00) {
    super(
      new BufferGeometry().setAttribute(
        "position",
        new Float32BufferAttribute(new Float32Array(72), 3),
      ),
      new LineBasicMaterial({ color }),
    );
    this.object = object;
    if (object) this.update();
  }
  update(object = this.object) {
    if (!object) return;
    const box = new Box3().setFromObject(object),
      min = box.min,
      max = box.max;
    // prettier-ignore
    const p = [
      min.x, min.y, min.z, max.x, min.y, min.z,
      max.x, min.y, min.z, max.x, max.y, min.z,
      max.x, max.y, min.z, min.x, max.y, min.z,
      min.x, max.y, min.z, min.x, min.y, min.z,
      min.x, min.y, max.z, max.x, min.y, max.z,
      max.x, min.y, max.z, max.x, max.y, max.z,
      max.x, max.y, max.z, min.x, max.y, max.z,
      min.x, max.y, max.z, min.x, min.y, max.z,
      min.x, min.y, min.z, min.x, min.y, max.z,
      max.x, min.y, min.z, max.x, min.y, max.z,
      max.x, max.y, min.z, max.x, max.y, max.z,
      min.x, max.y, min.z, min.x, max.y, max.z,
    ];
    this.geometry.attributes.position.array.set(p);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeBoundingSphere();
  }
  setFromObject(object) {
    this.object = object;
    this.update();
    return this;
  }
}

export class PlaneHelper extends Line {
  constructor(plane, size = 1, hex = 0xffff00) {
    const color = hex,
      position = [
        1, -1, 1, -1, 1, 1, -1, -1, 1, 1, 1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1,
        1, 1, 1, 0, 0, 1, 0, 0, 1,
      ];
    super(
      new BufferGeometry().setAttribute(
        "position",
        new Float32BufferAttribute(position, 3),
      ),
      new LineBasicMaterial({ color, toneMapped: false }),
    );
    this.type = "PlaneHelper";
    this.plane = plane;
    this.size = size;
    this.add(
      new Mesh(
        new BufferGeometry().setAttribute(
          "position",
          new Float32BufferAttribute(
            [1, 1, 1, -1, 1, 1, -1, -1, 1, 1, 1, 1, -1, -1, 1, 1, -1, 1],
            3,
          ),
        ),
        new MeshBasicMaterial({
          color,
          opacity: 0.2,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
    );
  }
  updateMatrixWorld(force) {
    let scale = -this.plane.constant;
    if (Math.abs(scale) < 1e-8) scale = 1e-8;
    this.scale.set(0.5 * this.size, 0.5 * this.size, scale);
    this.children[0].material.side = scale < 0 ? 1 : 0;
    this.lookAt(this.plane.normal);
    super.updateMatrixWorld(force);
  }
}

// A frustum wireframe plus the little cone/cross markers three.js draws for
// target, near, far, up and cross-section, kept in sync by `update()`.
export class CameraHelper extends LineSegments {
  constructor(camera) {
    const pointMap = {},
      position = [],
      color = [];
    const vector3 = new Vector3(),
      geometry = new BufferGeometry(),
      material = new LineBasicMaterial({
        vertexColors: true,
        toneMapped: false,
      });
    const addPoint = (id, hexColor) => {
      position.push(0, 0, 0);
      color.push(0, 0, 0);
      const c = new Color(hexColor);
      (pointMap[id] ??= []).push(position.length / 3 - 1, c);
    };
    const addLine = (a, b, hexColor) => {
      addPoint(a, hexColor);
      addPoint(b, hexColor);
    };
    addLine("n1", "n2", 0xffaa00);
    addLine("n2", "n4", 0xffaa00);
    addLine("n4", "n3", 0xffaa00);
    addLine("n3", "n1", 0xffaa00);
    addLine("f1", "f2", 0xffaa00);
    addLine("f2", "f4", 0xffaa00);
    addLine("f4", "f3", 0xffaa00);
    addLine("f3", "f1", 0xffaa00);
    addLine("n1", "f1", 0xffaa00);
    addLine("n2", "f2", 0xffaa00);
    addLine("n3", "f3", 0xffaa00);
    addLine("n4", "f4", 0xffaa00);
    addLine("p", "cn", 0xff0000);
    addLine("cn", "cf", 0xff0000);
    addLine("p", "cn", 0x00ff00);
    addLine("cn", "cf", 0x00ff00);
    addLine("u1", "u2", 0x00aaff);
    addLine("u2", "u3", 0x00aaff);
    addLine("u3", "u1", 0x00aaff);
    geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(color, 3));
    super(geometry, material);
    this.type = "CameraHelper";
    this.camera = camera;
    this.camera.updateProjectionMatrix?.();
    this.matrix = camera.matrixWorld;
    this.matrixAutoUpdate = false;
    this.pointMap = pointMap;
    this.update();
    this._v = vector3;
  }
  setColor(hexColor) {
    const c = new Color(hexColor),
      color = this.geometry.attributes.color;
    for (let i = 0; i < color.count; i++) color.setXYZ(i, c.r, c.g, c.b);
    color.needsUpdate = true;
    return this;
  }
  update() {
    const position = this.geometry.attributes.position,
      camera = this.camera,
      w = 1,
      h = 1;
    const setPoint = (id, x, y, z) => {
      const v = this._v ?? new Vector3();
      v.set(x, y, z).unproject(camera);
      const points = this.pointMap[id];
      if (points)
        for (let i = 0; i < points.length; i += 2)
          position.setXYZ(points[i], v.x, v.y, v.z);
    };
    setPoint("n1", -w, -h, -1);
    setPoint("n2", w, -h, -1);
    setPoint("n3", -w, h, -1);
    setPoint("n4", w, h, -1);
    setPoint("f1", -w, -h, 1);
    setPoint("f2", w, -h, 1);
    setPoint("f3", -w, h, 1);
    setPoint("f4", w, h, 1);
    setPoint("u1", w * 0.7, h * 1.1, -1);
    setPoint("u2", -w * 0.7, h * 1.1, -1);
    setPoint("u3", 0, h * 2, -1);
    setPoint("cf", 0, 0, 1);
    setPoint("cn", 0, 0, -1);
    setPoint("p", 0, 0, -1);
    position.needsUpdate = true;
  }
}

export class DirectionalLightHelper extends Object3D {
  type = "DirectionalLightHelper";
  constructor(light, size = 1, color) {
    super();
    this.light = light;
    this.color = color;
    this.matrix = light.matrixWorld;
    this.matrixAutoUpdate = false;
    const positions = [
      -size,
      size,
      0,
      size,
      size,
      0,
      size,
      -size,
      0,
      -size,
      -size,
      0,
      -size,
      size,
      0,
    ];
    this.lightPlane = new Line(
      new BufferGeometry().setAttribute(
        "position",
        new Float32BufferAttribute(positions, 3),
      ),
      new LineBasicMaterial({ fog: false, toneMapped: false }),
    );
    this.add(this.lightPlane);
    this.targetLine = new Line(
      new BufferGeometry().setAttribute(
        "position",
        new Float32BufferAttribute([0, 0, 0, 0, 0, 1], 3),
      ),
      new LineBasicMaterial({ fog: false, toneMapped: false }),
    );
    this.add(this.targetLine);
    this.update();
  }
  dispose() {
    this.lightPlane.geometry.dispose();
    this.lightPlane.material.dispose();
    this.targetLine.geometry.dispose();
    this.targetLine.material.dispose();
  }
  update() {
    const v1 = new Vector3(),
      v2 = new Vector3(),
      v3 = new Vector3();
    v1.setFromMatrixPosition(this.light.matrixWorld);
    v2.setFromMatrixPosition(this.light.target.matrixWorld);
    v3.subVectors(v2, v1);
    this.lightPlane.lookAt(v2);
    this.targetLine.lookAt(v2);
    if (this.color !== undefined) {
      this.lightPlane.material.color.set(this.color);
      this.targetLine.material.color.set(this.color);
    } else {
      this.lightPlane.material.color.copy(this.light.color);
      this.targetLine.material.color.copy(this.light.color);
    }
  }
}

export class HemisphereLightHelper extends Object3D {
  type = "HemisphereLightHelper";
  constructor(light, size, color) {
    super();
    this.light = light;
    this.color = color;
    this.matrix = light.matrixWorld;
    this.matrixAutoUpdate = false;
    const geometry = octahedron(size);
    geometry.rotateY(Math.PI * 0.5);
    this.material = new MeshBasicMaterial({
      wireframe: true,
      fog: false,
      toneMapped: false,
    });
    if (!this.color) this.material.vertexColors = true;
    const positions = geometry.attributes.position;
    const colors = new Float32Array(positions.count * 3);
    geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
    this.add(new Mesh(geometry, this.material));
    this.update();
  }
  dispose() {
    this.children[0].geometry.dispose();
    this.material.dispose();
  }
  update() {
    const mesh = this.children[0];
    if (this.color !== undefined) this.material.color.set(this.color);
    else {
      const color1 = this.light.color
          .clone()
          .multiplyScalar(this.light.intensity),
        color2 = this.light.groundColor
          .clone()
          .multiplyScalar(this.light.intensity),
        colors = mesh.geometry.attributes.color,
        position = mesh.geometry.attributes.position;
      for (let i = 0; i < position.count; i++) {
        const c = position.getY(i) > 0 ? color1 : color2;
        colors.setXYZ(i, c.r, c.g, c.b);
      }
      colors.needsUpdate = true;
    }
  }
}
// A small octahedron, enough to shade by hemisphere without pulling in the
// full polyhedron pipeline just for a debug marker.
function octahedron(size = 1) {
  const g = new BufferGeometry();
  const p = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1].map(
    (v) => v * size,
  );
  const index = [
    0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5,
  ];
  g.setAttribute("position", new Float32BufferAttribute(p, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export class PointLightHelper extends Mesh {
  type = "PointLightHelper";
  constructor(light, sphereSize = 1, color) {
    super(
      octahedron(sphereSize),
      new MeshBasicMaterial({ wireframe: true, fog: false, toneMapped: false }),
    );
    this.light = light;
    this.color = color;
    this.matrix = light.matrixWorld;
    this.matrixAutoUpdate = false;
    this.update();
  }
  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
  update() {
    if (this.color !== undefined) this.material.color.set(this.color);
    else this.material.color.copy(this.light.color);
  }
}

export class SpotLightHelper extends Object3D {
  type = "SpotLightHelper";
  constructor(light, color) {
    super();
    this.light = light;
    this.color = color;
    this.matrixAutoUpdate = false;
    // The axis, then a line to each side of the cone's far circle.
    const positions = [];
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ])
      positions.push(0, 0, 0, x, y, 1);
    for (let i = 0, j = 1, l = 32; i < l; i++, j++) {
      const p1 = (i / l) * Math.PI * 2,
        p2 = (j / l) * Math.PI * 2;
      positions.push(
        Math.cos(p1),
        Math.sin(p1),
        1,
        Math.cos(p2),
        Math.sin(p2),
        1,
      );
    }
    this.cone = new LineSegments(
      new BufferGeometry().setAttribute(
        "position",
        new Float32BufferAttribute(positions, 3),
      ),
      new LineBasicMaterial({ fog: false, toneMapped: false }),
    );
    this.add(this.cone);
    this.update();
  }
  dispose() {
    this.cone.geometry.dispose();
    this.cone.material.dispose();
  }
  update() {
    const { light, parent } = this;
    light.updateWorldMatrix(true, false);
    light.target.updateWorldMatrix(true, false);
    // Sits where the light is, whatever this helper was added to.
    this.matrix.copy(light.matrixWorld);
    if (parent) {
      parent.updateWorldMatrix(true, false);
      this.matrix.premultiply(parent.matrixWorld.clone().invert());
    }
    this.matrixWorldNeedsUpdate = true;
    // A light that never fades out gets a very long cone.
    const length = light.distance || 1000,
      width = length * Math.tan(light.angle);
    this.cone.scale.set(width, width, length);
    this.cone.lookAt(
      new Vector3().setFromMatrixPosition(light.target.matrixWorld),
    );
    if (this.color !== undefined) this.cone.material.color.set(this.color);
    else this.cone.material.color.copy(this.light.color);
  }
}

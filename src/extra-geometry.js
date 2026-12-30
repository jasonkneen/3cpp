import { BufferGeometry, Float32BufferAttribute } from "./geometry.js";
import { Vector3, Matrix3, Matrix4 } from "./math.js";

function attributes(g, positions, normals, uv) {
  g.setAttribute("position", new Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  if (uv) g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
}

export class ParametricGeometry extends BufferGeometry {
  type = "ParametricGeometry";
  constructor(func = (u,v,p) => p.set(u, v, 0), slices = 8, stacks = 8) {
    super();
    this.parameters = { func, slices, stacks };
    const p = new Vector3(), du = new Vector3(), dv = new Vector3();
    const positions = [], normals = [], uv = [], triangles = [];
    for (let j = 0; j <= stacks; j++) for (let i = 0; i <= slices; i++) {
      const u = i / slices, v = j / stacks;
      func(u, v, p);
      const h = u > .5 ? -1e-5 : 1e-5, k = v > .5 ? -1e-5 : 1e-5;
      func(u + h, v, du);
      func(u, v + k, dv);
      du.sub(p).cross(dv.sub(p)).multiplyScalar(Math.sign(h * k)).normalize();
      positions.push(p.x, p.y, p.z);
      normals.push(du.x, du.y, du.z);
      uv.push(u, v);
      if (i && j) {
        const d = j * (slices + 1) + i, a = d - slices - 2;
        triangles.push(a, a + 1, d - 1, a + 1, d, d - 1);
      }
    }
    this.setIndex(triangles);
    attributes(this, positions, normals, uv);
  }
}

// Growing a convex hull from a tetrahedron. The edges shared by two
// removed faces cancel, leaving the horizon of each new point.
export class ConvexGeometry extends BufferGeometry {
  type = "ConvexGeometry";
  constructor(points = []) {
    super();
    this.parameters = { points };
    const positions = [], normals = [];
    attributes(this, positions, normals);
    if (points.length < 3) return;
    const farthest = score => {
      let best = -1, index = 0;
      points.forEach((p, i) => {
        const s = score(p);
        if (s > best) { best = s; index = i; }
      });
      return index;
    };
    const a = 0, b = farthest(p => p.distanceToSquared(points[a]));
    const axis = points[b].clone().sub(points[a]);
    const epsilon = axis.length() * 1e-9;
    const c = farthest(p => p.clone().sub(points[a]).cross(axis).lengthSq());
    const n = axis.clone().cross(points[c].clone().sub(points[a])).normalize();
    if (!n.lengthSq()) return;
    const d = farthest(p => Math.abs(n.dot(p.clone().sub(points[a]))));
    const center = points[a].clone().add(points[b]).add(points[c]).add(points[d]).multiplyScalar(.25);
    function face(i,j,k) {
      const p = points[i];
      const normal = points[j].clone().sub(p).cross(points[k].clone().sub(p)).normalize();
      if (normal.dot(center.clone().sub(p)) > 0) {
        normal.negate();
        [j,k] = [k,j];
      }
      return { i, j, k, normal, offset: normal.dot(p) };
    }
    let faces = [face(a,b,c), face(a,b,d), face(a,c,d), face(b,c,d)];
    if (Math.abs(n.dot(points[d].clone().sub(points[a]))) <= epsilon) {
      // Coplanar inputs reduce to a 2D convex polygon.
      const u = axis.normalize(), v = n.clone().cross(u);
      const sorted = points.map((p, i) => ({ i, x: u.dot(p), y: v.dot(p) }))
        .sort((p,q) => p.x - q.x || p.y - q.y);
      function half(order) {
        const result = [];
        for (const p of order) {
          while (result.length >= 2) {
            const r = result.at(-2), s = result.at(-1);
            if ((s.x-r.x)*(p.y-r.y) - (s.y-r.y)*(p.x-r.x) > 0) break;
            result.pop();
          }
          result.push(p);
        }
        result.pop();
        return result;
      }
      const ring = half(sorted).concat(half(sorted.reverse()));
      faces = [];
      for (let i=2; i<ring.length; i++)
        faces.push(face(ring[0].i, ring[i-1].i, ring[i].i));
    } else {
      for (let p=0; p<points.length; p++) {
        const edges = new Map();
        const edge = (i,j) => {
          const key = Math.min(i,j) * points.length + Math.max(i,j);
          if (!edges.delete(key)) edges.set(key, [i,j]);
        };
        faces = faces.filter(({i,j,k,normal,offset}) => {
          if (normal.dot(points[p]) - offset <= epsilon) return true;
          edge(i,j); edge(j,k); edge(k,i);
          return false;
        });
        for (const [i,j] of edges.values()) faces.push(face(i,j,p));
      }
    }
    for (const {i,j,k,normal} of faces) for (const index of [i,j,k]) {
      const p = points[index];
      positions.push(p.x,p.y,p.z);
      normals.push(normal.x, normal.y, normal.z);
    }
    attributes(this, positions, normals);
  }
}

// Project mesh triangles into the decal box. Clipping in projector space
// keeps UV interpolation continuous across source triangles and box edges.
export class DecalGeometry extends BufferGeometry {
  type = "DecalGeometry";
  constructor(mesh, position = new Vector3(), orientation, size = new Vector3(1,1,1)) {
    super();
    const projector = new Matrix4();
    if (orientation) projector.makeRotationFromEuler(orientation);
    projector.setPosition(position);
    const inverse = projector.clone().invert();
    const positions = [], normals = [], uv = [];
    if (mesh) {
      const { geometry: g, matrixWorld } = mesh;
      const normalMatrix = new Matrix3().getNormalMatrix(matrixWorld);
      const { position: pos, normal } = g.attributes;
      const vertex = i => {
        const index = g.index ? g.index.getX(i) : i;
        const p = new Vector3().fromBufferAttribute(pos,index).applyMatrix4(matrixWorld).applyMatrix4(inverse);
        const n = normal ? new Vector3().fromBufferAttribute(normal,index).applyNormalMatrix(normalMatrix) : new Vector3();
        return { p,n };
      };
      for (let i=0; i+2<(g.index?.count ?? pos.count); i+=3) {
        let polygon = [vertex(i), vertex(i+1), vertex(i+2)];
        for (const axis of ["x","y","z"]) for (const sign of [-1,1]) {
          if (!polygon.length) break;
          const half = Math.abs(size[axis]) * .5, next = [];
          let a = polygon.at(-1);
          for (const b of polygon) {
            const fa = sign*a.p[axis] - half, fb = sign*b.p[axis] - half;
            if ((fa > 0) !== (fb > 0)) {
              const t = fa/(fa-fb);
              next.push({ p:a.p.clone().lerp(b.p,t), n:a.n.clone().lerp(b.n,t) });
            }
            if (fb <= 0) next.push(b);
            a = b;
          }
          polygon = next;
        }
        for (let j=2; j<polygon.length; ++j)
          for (const {p,n} of [polygon[0],polygon[j-1],polygon[j]]) {
            uv.push(.5 + p.x/size.x, .5 + p.y/size.y);
            const world = p.clone().applyMatrix4(projector);
            positions.push(world.x,world.y,world.z);
            normals.push(n.x,n.y,n.z);
          }
      }
    }
    attributes(this, positions, normals, uv);
    if (mesh && !mesh.geometry.attributes.normal) this.computeVertexNormals();
  }
}

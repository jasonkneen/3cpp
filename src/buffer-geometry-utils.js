// three/addons/utils/BufferGeometryUtils.js: mergeGeometries and
// mergeVertices already exist as top-level 3cpp exports (src/geometry.js,
// src/weld.js via index.js's wasm-backed mergeVertices) - this file only
// adds what's missing (toCreasedNormals) and re-exports all three together
// so both `import * as BufferGeometryUtils` and a named `import { ... }`
// work, matching three's own module shape.
//
// toCreasedNormals groups each face's corners by (quantized) position,
// splits each group into normal "clusters" whose face normals are all
// within creaseAngle of each other, and assigns each vertex the averaged,
// renormalised normal of its own cluster - ported from three's algorithm
// (examples/jsm/utils/BufferGeometryUtils.js), same grouping criterion and
// crease test, but a plain Map for vertex grouping by quantized position
// instead of three's own open-addressed hash table, which is there purely
// as a V8/WASM micro-optimisation, not part of the actual result - a Map
// keyed on the same quantized coordinates groups the exact same vertices.
// Number-heavy per-face/per-vertex loops stay in JS for now rather than a
// first-pass C++ port, to get this right before making it fast; flagged to
// the team in case profiling on a real project says otherwise.
import { BufferAttribute } from "./geometry.js";
import { mergeGeometries } from "./core.js";
import { wasm } from "./native.js";
import { mergeWith } from "./weld.js";

export { mergeGeometries };
// Same wasm-backed implementation as index.js's own top-level mergeVertices
// export (not imported from there, to avoid a cycle back into this file).
export const mergeVertices = (geometry, tolerance = 1e-4) =>
  mergeWith(wasm, geometry, Math.max(Number.EPSILON, tolerance));

export function toCreasedNormals(geometry, creaseAngle = Math.PI / 3, tolerance = 1e-4) {
  tolerance = Math.max(tolerance, Number.EPSILON);
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = g.attributes.position;
  const vertexCount = pos.count;
  const faceCount = vertexCount / 3;
  const creaseDot = Math.cos(creaseAngle);
  const hashMultiplier = (1 + 1e-10) / tolerance;

  const faceNormals = new Float64Array(faceCount * 3);
  for (let f = 0; f < faceCount; f++) {
    const ax = pos.getX(3 * f), ay = pos.getY(3 * f), az = pos.getZ(3 * f);
    const bx = pos.getX(3 * f + 1), by = pos.getY(3 * f + 1), bz = pos.getZ(3 * f + 1);
    const cx = pos.getX(3 * f + 2), cy = pos.getY(3 * f + 2), cz = pos.getZ(3 * f + 2);
    const v1x = cx - bx, v1y = cy - by, v1z = cz - bz;
    const v2x = ax - bx, v2y = ay - by, v2z = az - bz;
    const nx = v1y * v2z - v1z * v2y,
      ny = v1z * v2x - v1x * v2z,
      nz = v1x * v2y - v1y * v2x;
    const invLength = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
    faceNormals[3 * f] = nx * invLength;
    faceNormals[3 * f + 1] = ny * invLength;
    faceNormals[3 * f + 2] = nz * invLength;
  }

  // Group every corner (not just unique positions) by quantized position.
  const groups = new Map();
  const vertexGroup = new Int32Array(vertexCount);
  let uniqueCount = 0;
  for (let i = 0; i < vertexCount; i++) {
    const key =
      Math.round(pos.getX(i) * hashMultiplier) +
      "," +
      Math.round(pos.getY(i) * hashMultiplier) +
      "," +
      Math.round(pos.getZ(i) * hashMultiplier);
    let id = groups.get(key);
    if (id === undefined) {
      id = uniqueCount++;
      groups.set(key, id);
    }
    vertexGroup[i] = id;
  }

  // Which faces touch each unique vertex id.
  const facesByVertex = Array.from({ length: uniqueCount }, () => []);
  for (let f = 0; f < faceCount; f++)
    for (let n = 0; n < 3; n++) facesByVertex[vertexGroup[3 * f + n]].push(f);

  const normalArray = new Float32Array(vertexCount * 3);
  for (let f = 0; f < faceCount; f++) {
    const nx = faceNormals[3 * f], ny = faceNormals[3 * f + 1], nz = faceNormals[3 * f + 2];
    for (let n = 0; n < 3; n++) {
      const i = 3 * f + n;
      let sumX = 0, sumY = 0, sumZ = 0;
      for (const o of facesByVertex[vertexGroup[i]]) {
        const ox = faceNormals[3 * o], oy = faceNormals[3 * o + 1], oz = faceNormals[3 * o + 2];
        if (nx * ox + ny * oy + nz * oz > creaseDot) {
          sumX += ox;
          sumY += oy;
          sumZ += oz;
        }
      }
      const invLength = 1 / (Math.sqrt(sumX * sumX + sumY * sumY + sumZ * sumZ) || 1);
      normalArray[3 * i] = sumX * invLength;
      normalArray[3 * i + 1] = sumY * invLength;
      normalArray[3 * i + 2] = sumZ * invLength;
    }
  }

  g.setAttribute("normal", new BufferAttribute(normalArray, 3, false));
  return g;
}

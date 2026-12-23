// three/addons/exporters/STLExporter.js: walks a scene/mesh/group, merges
// every Mesh's triangles into one binary or ASCII STL. Not performance-
// critical engine work (nothing here runs per frame), so it stays plain JS
// against 3cpp's own Vector3/BufferAttribute API, computing exactly the way
// real three's own exporter does - same per-face cross product, same
// DataView/toString formatting - so output matches byte for byte rather
// than only approximately.
import { Vector3 } from "./math.js";

export class STLExporter {
  parse(scene, options = {}) {
    const binary = options.binary === true;
    const meshes = [];
    let triangles = 0;
    scene.traverse((object) => {
      if (!object.isMesh) return;
      const geometry = object.geometry,
        index = geometry.index,
        position = geometry.getAttribute("position");
      triangles += (index ? index.count : position.count) / 3;
      meshes.push(object);
    });

    let output,
      offset = 80;
    if (binary) {
      const bufferLength = triangles * 2 + triangles * 3 * 4 * 4 + 80 + 4;
      output = new DataView(new ArrayBuffer(bufferLength));
      output.setUint32(offset, triangles, true);
      offset += 4;
    } else {
      output = "solid exported\n";
    }

    const vA = new Vector3(),
      vB = new Vector3(),
      vC = new Vector3(),
      cb = new Vector3(),
      ab = new Vector3(),
      normal = new Vector3();

    const writeVertex = (v) => {
      if (binary) {
        output.setFloat32(offset, v.x, true);
        output.setFloat32(offset + 4, v.y, true);
        output.setFloat32(offset + 8, v.z, true);
        offset += 12;
      } else {
        output += `\t\t\tvertex ${v.x} ${v.y} ${v.z}\n`;
      }
    };
    const writeFace = (a, b, c, position, object) => {
      vA.fromBufferAttribute(position, a);
      vB.fromBufferAttribute(position, b);
      vC.fromBufferAttribute(position, c);
      if (object.isSkinnedMesh) {
        object.applyBoneTransform(a, vA);
        object.applyBoneTransform(b, vB);
        object.applyBoneTransform(c, vC);
      }
      vA.applyMatrix4(object.matrixWorld);
      vB.applyMatrix4(object.matrixWorld);
      vC.applyMatrix4(object.matrixWorld);
      cb.subVectors(vC, vB);
      ab.subVectors(vA, vB);
      cb.cross(ab).normalize();
      normal.copy(cb).normalize();
      if (binary) {
        output.setFloat32(offset, normal.x, true);
        output.setFloat32(offset + 4, normal.y, true);
        output.setFloat32(offset + 8, normal.z, true);
        offset += 12;
      } else {
        output += `\tfacet normal ${normal.x} ${normal.y} ${normal.z}\n\t\touter loop\n`;
      }
      writeVertex(vA);
      writeVertex(vB);
      writeVertex(vC);
      if (binary) {
        output.setUint16(offset, 0, true);
        offset += 2;
      } else {
        output += "\t\tendloop\n\tendfacet\n";
      }
    };

    for (const object of meshes) {
      const geometry = object.geometry,
        index = geometry.index,
        position = geometry.getAttribute("position"),
        count = index ? index.count : position.count;
      for (let j = 0; j < count; j += 3) {
        const a = index ? index.getX(j) : j,
          b = index ? index.getX(j + 1) : j + 1,
          c = index ? index.getX(j + 2) : j + 2;
        writeFace(a, b, c, position, object);
      }
    }
    if (!binary) output += "endsolid exported\n";
    // Binary mode returns the DataView itself, not its .buffer - matching
    // real three's STLExporter exactly (callers pass it straight to `new
    // Blob([output])`, which accepts a DataView the same as an ArrayBuffer).
    return output;
  }
}

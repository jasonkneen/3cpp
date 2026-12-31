// three/addons/loaders/STLLoader.js: binary and ASCII STL (the format CAD
// tools like Solidworks export). Returns a non-indexed BufferGeometry with
// position and normal attributes, matching real three exactly - including
// never recomputing a facet's normal even when the file's own is (0,0,0).
import { Loader, FileLoader } from "./loaders.js";
import {
  BufferGeometry,
  BufferAttribute,
  Float32BufferAttribute,
} from "./geometry.js";
import { native } from "./native.js";
import { Color } from "./math.js";
import { SRGBColorSpace } from "./core.js";

const SOLID = [115, 111, 108, 105, 100]; // "solid", checked byte by byte -
// a regex has no advantage here and the file may not be valid UTF-8 yet.

// A binary STL's own face count tells us its exact expected byte length
// (header + count + faces*50); if that matches, it's binary even when it
// happens to start with "solid" too. Otherwise, binary STL almost never
// starts with those 5 bytes (allowing up to a 5-byte encoding prefix like a
// UTF-8 BOM before them), so their presence means ASCII - same check real
// three's STLLoader makes.
function isBinary(bytes) {
  if (bytes.length < 84) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const faces = view.getUint32(80, true);
  if (84 + faces * 50 === bytes.length) return true;
  for (let offset = 0; offset < 5; offset++) {
    let match = true;
    for (let i = 0; i < 5 && match; i++) match = bytes[offset + i] === SOLID[i];
    if (match) return false;
  }
  return true;
}

function parseBinary(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const faces = view.getUint32(80, true);
  if (faces>Math.floor((bytes.length-84)/50)) throw Error("STLLoader: truncated binary STL file");
  const marker=String.fromCharCode(...bytes.subarray(0,76)).lastIndexOf("COLOR=");
  const colored=marker>=0 && marker<=70;
  let palette,colors;
  if (colored) {
    palette=new Float32Array(35);
    colors=new Float32Array(faces*9);
    const color=new Color();
    for (let i=0;i<32;i++)
      palette[i]=color.setRGB(i/31,i/31,i/31,SRGBColorSpace).r;
    color.setRGB(bytes[marker+6]/255,bytes[marker+7]/255,bytes[marker+8]/255,
      SRGBColorSpace).toArray(palette,32);
  }
  const positions = new Float32Array(faces * 9);
  const normals = new Float32Array(faces * 9);
  const facets = bytes.subarray(84);
  if (
    !native.run(
      "stlDecodeBinary",
      [facets, facets.length, faces, palette, positions, normals, colors],
      3,
    )
  )
    throw new Error("STLLoader: truncated binary STL file");
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  if (colored) {
    geometry.setAttribute("color",new BufferAttribute(colors,3));
    geometry.hasColors=true;
    geometry.alpha=bytes[marker+9]/255;
  }
  return geometry;
}

// ASCII STL is plain text, its own length bounds every scan below (no
// attacker-controlled offset the way the binary facet count is), so this
// stays in JS - same reasoning as HDRLoader's ASCII header (src/hdr.js).
const FLOAT = String.raw`\s+([+-]?\d*\.?\d*(?:[eE][+-]?\d+)?)`;
const FACE_RE = /facet[\s\S]*?endfacet/g;
const NORMAL_RE = new RegExp(String.raw`normal${FLOAT}${FLOAT}${FLOAT}`);
const VERTEX_RE = new RegExp(String.raw`vertex${FLOAT}${FLOAT}${FLOAT}`, "g");

function parseASCII(text) {
  const geometry = new BufferGeometry();
  const positions = [], normals = [], names = [];
  function facets(block) {
    for (const [facet] of block.matchAll(FACE_RE)) {
      const n = NORMAL_RE.exec(facet);
      const nx = n ? parseFloat(n[1]) : 0, ny = n ? parseFloat(n[2]) : 0,
        nz = n ? parseFloat(n[3]) : 0;
      for (const v of facet.matchAll(VERTEX_RE)) {
        positions.push(parseFloat(v[1]),parseFloat(v[2]),parseFloat(v[3]));
        normals.push(nx,ny,nz);
      }
    }
  }
  for (const [block,name] of text.matchAll(/\bsolid\b[ \t]*([^\r\n]*)[\s\S]*?\bendsolid\b/g)) {
    const start=positions.length/3;
    facets(block);
    geometry.addGroup(start,positions.length/3-start,names.length);
    names.push(name);
  }
  if (names.length) geometry.userData.groupNames=names;
  else facets(text);
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  return geometry;
}

export class STLLoader extends Loader {
  load(url, onLoad, onProgress, onError) {
    const loader = new FileLoader(this.manager)
      .setResponseType("arraybuffer")
      .setRequestHeader(this.requestHeader)
      .setPath(this.path)
      .setWithCredentials(this.withCredentials);
    loader.load(
      url,
      (buffer) => {
        try {
          onLoad(this.parse(buffer));
        } catch (e) {
          if (onError) onError(e);
          else console.error(e);
          this.manager.itemError(url);
        }
      },
      onProgress,
      onError,
    );
  }
  parse(data) {
    if (typeof data==="string") return parseASCII(data);
    const bytes=ArrayBuffer.isView(data) ?
      new Uint8Array(data.buffer,data.byteOffset,data.byteLength) : new Uint8Array(data);
    return isBinary(bytes)
      ? parseBinary(bytes)
      : parseASCII(new TextDecoder().decode(bytes));
  }
}

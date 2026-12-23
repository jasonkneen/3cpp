import {
  BufferGeometry,
  Float32BufferAttribute,
  Vector2,
  Mesh,
  DoubleSide,
} from "./core.js";
import { ShaderMaterial } from "./resources.js";

// Expand each segment to a single quad. The second endpoint travels in the
// normal slot, and round caps are clipped at pixel resolution in the shader.
export class LineSegmentsGeometry extends BufferGeometry {
  type = "LineSegmentsGeometry";
  isLineSegmentsGeometry = true;
  fromEdgesGeometry(g) {
    return this.setPositions(g.attributes.position.array);
  }
  setPositions(values) {
    if (values.length % 6) throw RangeError("Incomplete segment");
    const start = [],
      end = [],
      uv = [],
      indices = [];
    for (let i = 0; i < values.length; i += 6) {
      const base = start.length / 3;
      for (let j = 0; j < 4; j++) {
        const a = i + (j > 1 ? 3 : 0),
          b = i + (j > 1 ? 0 : 3);
        start.push(values[a], values[a + 1], values[a + 2]);
        end.push(values[b], values[b + 1], values[b + 2]);
        uv.push(j % 2 ? 1 : -1, j > 1 ? 1 : -1);
      }
      indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
    this.setAttribute("position", new Float32BufferAttribute(start, 3));
    this.setAttribute("normal", new Float32BufferAttribute(end, 3));
    this.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    this.boundingBox = this.boundingSphere = null;
    return this.setIndex(indices);
  }
}
export class LineMaterial extends ShaderMaterial {
  type = "LineMaterial";
  isLineMaterial = true;
  constructor(params = {}) {
    const { linewidth, resolution, ...options } = params;
    super({
      side: DoubleSide,
      ...options,
      uniforms: {
        resolution: { value: params.resolution ?? new Vector2(1, 1) },
        widthPx: { value: params.linewidth ?? 1 },
      },
      vertexShader: `
 uniform vec2 resolution;
 uniform float widthPx;
 varying vec3 segment;
 void main(){
 vec4 a=projectionMatrix*modelViewMatrix*vec4(position,1.);
 vec4 b=projectionMatrix*modelViewMatrix*vec4(normal,1.);
 vec2 axis=(a.xy/a.w-b.xy/b.w)*resolution*.5;
 float len=max(length(axis),1e-6);
 vec2 along=axis/len;
 vec2 across=vec2(-along.y,along.x)*uv.y;
 a.xy+=(along+uv.x*across)*widthPx/resolution*a.w;
 gl_Position=a;
 segment=vec3(uv.x,uv.y*(1.+len/widthPx),len/widthPx)*a.w;
 }`,
      fragmentShader: `
 varying vec3 segment;
 void main(){
 vec3 local=segment*gl_FragCoord.w;
 vec2 delta=vec2(local.x,max(0.,abs(local.y)-local.z));
 if(dot(delta,delta)>1.)discard;
 gl_FragColor=materialColor;
 }`,
    });
  }
  get resolution() {
    return this.uniforms.resolution.value;
  }
  set resolution(v) {
    this.uniforms.resolution.value.copy(v);
  }
  get linewidth() {
    return this.uniforms.widthPx.value;
  }
  set linewidth(v) {
    this.uniforms.widthPx.value = v;
  }
}
export class LineSegments2 extends Mesh {
  type = "LineSegments2";
  isLineSegments2 = true;
  constructor(g = new LineSegmentsGeometry(), m = new LineMaterial()) {
    super(g, m);
  }
  onBeforeRender(r, scene, cam, g, m) {
    const target = r.getRenderTarget();
    if (target) m.resolution.set(target.width, target.height);
    else r.getDrawingBufferSize(m.resolution);
  }
}

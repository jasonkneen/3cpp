import {
  Float32BufferAttribute, InstancedBufferGeometry, InstancedInterleavedBuffer,
  InterleavedBufferAttribute, Matrix4, Mesh, Vector2, Vector3, WireframeGeometry,
} from "./core.js";
import { Box3, Sphere, Vector4 } from "./spatial.js";
import { Line2NodeMaterial, LineMaterial } from "./line-material.js";
export { Line2NodeMaterial, LineMaterial };

function pair(geometry,prefix,array,width) {
  if (array.length%(2*width)) throw RangeError("Incomplete segment");
  const data=new InstancedInterleavedBuffer(
    array instanceof Float32Array ? array : new Float32Array(array),width*2);
  geometry.setAttribute(prefix+"Start",new InterleavedBufferAttribute(data,width,0));
  geometry.setAttribute(prefix+"End",new InterleavedBufferAttribute(data,width,width));
  return data.count;
}

// Three adjacent quads form the body and both caps. Every segment uses
// this one indexed strip and supplies its two endpoints as instance data.
export class LineSegmentsGeometry extends InstancedBufferGeometry {
  type="LineSegmentsGeometry";
  isLineSegmentsGeometry=true;
  constructor() {
    super();
    const positions=[],uv=[],index=[];
    for (let row=0;row<4;row++) {
      for (const x of [-1,1]) {
        positions.push(x,2-row,0);
        uv.push(x,row<2 ? 2-row : 1-row);
      }
      const i=2*row;
      if (row<3) index.push(i,i+2,i+1,i+2,i+3,i+1);
    }
    this.setIndex(index);
    this.setAttribute("position",new Float32BufferAttribute(positions,3));
    this.setAttribute("uv",new Float32BufferAttribute(uv,2));
    this.instanceCount=0;
  }
  setPositions(array) {
    this.instanceCount=pair(this,"instance",array,3);
    this.computeBoundingBox();
    this.computeBoundingSphere();
    return this;
  }
  setColors(array) { pair(this,"instanceColor",array,3); return this; }
  clone() { return new this.constructor().copy(this); }
  translate(x,y,z) { return this.applyMatrix4(new Matrix4().makeTranslation(x,y,z)); }
  applyMatrix4(matrix) {
    const {instanceStart:a,instanceEnd:b}=this.attributes;
    if (a) {
      a.applyMatrix4(matrix);
      b.applyMatrix4(matrix);
      a.needsUpdate=true;
    }
    if (this.boundingBox) this.computeBoundingBox();
    if (this.boundingSphere) this.computeBoundingSphere();
    return this;
  }
  computeBoundingBox() {
    const box=this.boundingBox ??= new Box3();
    const {instanceStart:a,instanceEnd:b}=this.attributes;
    if (!a) box.makeEmpty();
    else box.setFromBufferAttribute(a).union(new Box3().setFromBufferAttribute(b));
  }
  computeBoundingSphere() {
    if (!this.boundingBox) this.computeBoundingBox();
    const sphere=this.boundingSphere ??= new Sphere();
    this.boundingBox.getCenter(sphere.center);
    let radius2=0;
    const point=new Vector3();
    for (const attribute of [this.attributes.instanceStart,this.attributes.instanceEnd]) {
      if (!attribute) continue;
      for (let i=0;i<attribute.count;i++)
        radius2=Math.max(radius2,point.fromBufferAttribute(attribute,i).distanceToSquared(sphere.center));
    }
    sphere.radius=Math.sqrt(radius2);
  }
  fromWireframeGeometry(g) { return this.setPositions(g.attributes.position.array); }
  fromEdgesGeometry(g) { return this.fromWireframeGeometry(g); }
  fromMesh(mesh) { return this.fromWireframeGeometry(new WireframeGeometry(mesh.geometry)); }
  fromLineSegments(line) { return this.fromWireframeGeometry(line.geometry); }
  copy(source) {
    super.copy(source);
    // Keep paired views on the same per-instance buffer after a clone.
    for (const key of ["instance","instanceColor","instanceDistance"]) {
      const a=source.attributes[key+"Start"];
      if (a?.data) pair(this,key,a.data.array.slice(),a.itemSize);
    }
    return this;
  }
}

function consecutive(array) {
  if (array.length%3) throw RangeError("Expected triples");
  const values=new Float32Array(6*Math.max(0,array.length/3-1));
  for (let i=0;i<values.length;i++) values[i]=array[3*Math.floor(i/6)+i%6];
  return values;
}
export class LineGeometry extends LineSegmentsGeometry {
  type="LineGeometry";
  isLineGeometry=true;
  setPositions(array) { return super.setPositions(consecutive(array)); }
  setColors(array) { return super.setColors(consecutive(array)); }
  setFromPoints(points) {
    return this.setPositions(points.flatMap(p=>[p.x,p.y,p.z ?? 0]));
  }
  fromLine(line) { return this.setPositions(line.geometry.attributes.position.array); }
}

function screenDistance(camera,resolution,ray,start,end) {
  const a=start.clone().applyMatrix4(camera.matrixWorldInverse);
  const b=end.clone().applyMatrix4(camera.matrixWorldInverse);
  const near=-camera.near;
  if (a.z>near && b.z>near) return Infinity;
  if (a.z>near) a.lerp(b,(near-a.z)/(b.z-a.z));
  if (b.z>near) b.lerp(a,(near-b.z)/(a.z-b.z));
  a.applyMatrix4(camera.projectionMatrix);
  b.applyMatrix4(camera.projectionMatrix);
  const at=ray.at(1,new Vector3()).project(camera);
  const w=resolution.x*.5,h=resolution.y*.5;
  const dx=(b.x-a.x)*w,dy=(b.y-a.y)*h;
  const x=(at.x-a.x)*w,y=(at.y-a.y)*h;
  const t=Math.min(1,Math.max(0,(dx*x+dy*y)/(dx*dx+dy*dy || 1)));
  if (Math.abs(a.z+(b.z-a.z)*t)>1) return Infinity;
  return (x-t*dx)**2+(y-t*dy)**2;
}

function randomColor() { return {color:Math.random()*0xffffff}; }

export class LineSegments2 extends Mesh {
  type="LineSegments2";
  isLineSegments2=true;
  _resolution=new Vector2(1,1);
  constructor(g=new LineSegmentsGeometry(),m=new LineMaterial(randomColor())) { super(g,m); }
  computeLineDistances() {
    const g=this.geometry,{instanceStart:a,instanceEnd:b}=g.attributes;
    const distances=new Float32Array(2*a.count);
    const p=new Vector3(),q=new Vector3();
    for (let i=0;i<a.count;i++) {
      distances[2*i]=i ? distances[2*i-1] : 0;
      distances[2*i+1]=distances[2*i]+p.fromBufferAttribute(a,i).distanceTo(q.fromBufferAttribute(b,i));
    }
    pair(g,"instanceDistance",distances,1);
    return this;
  }
  onBeforeRender(r,scene,cam,g,m) {
    const view=r.getRenderTarget()?.viewport ?? r.getViewport(new Vector4());
    this._resolution.set(view.z,view.w);
    m.resolution?.copy(this._resolution);
  }
  raycast({ray,camera,near,far,params},out) {
    const {material,geometry}=this;
    if (!material.worldUnits && !camera) throw Error("Screen-space line picking requires a camera");
    const {instanceStart,instanceEnd}=geometry.attributes;
    if (!instanceStart) return;
    const count=Math.min(geometry.instanceCount,instanceStart.count);
    const width=material.linewidth+(params?.Line2?.threshold ?? 0);
    const a=new Vector3(),b=new Vector3(),point=new Vector3(),pointOnLine=new Vector3();
    for (let i=0;i<count;i++) {
      a.fromBufferAttribute(instanceStart,i).applyMatrix4(this.matrixWorld);
      b.fromBufferAttribute(instanceEnd,i).applyMatrix4(this.matrixWorld);
      const world=ray.distanceSqToSegment(a,b,point,pointOnLine);
      const distanceSq=material.worldUnits ? world :
        screenDistance(camera,material.resolution ?? this._resolution,ray,a,b);
      if (distanceSq>=width*width*.25) continue;
      const distance=point.distanceTo(ray.origin);
      if (distance<near || distance>far) continue;
      out.push({object:this,distance,point:point.clone(),pointOnLine:pointOnLine.clone(),
        face:null,faceIndex:i,uv:null,uv1:null});
    }
  }
}
export class Line2 extends LineSegments2 {
  type="Line2";
  isLine2=true;
  constructor(g=new LineGeometry(),m=new LineMaterial(randomColor())) { super(g,m); }
}

export class WireframeGeometry2 extends LineSegmentsGeometry {
  type="WireframeGeometry2";
  isWireframeGeometry2=true;
  constructor(geometry) {
    super();
    if (geometry) this.fromWireframeGeometry(new WireframeGeometry(geometry));
  }
}
export class Wireframe extends Mesh {
  type="Wireframe";
  isWireframe=true;
  constructor(g=new LineSegmentsGeometry(),m=new LineMaterial(randomColor())) { super(g,m); }
  computeLineDistances() { return LineSegments2.prototype.computeLineDistances.call(this); }
  onBeforeRender(r) {
    if (this.material.resolution) {
      const viewport=r.getRenderTarget()?.viewport ?? r.getViewport(new Vector4());
      this.material.resolution.set(viewport.z,viewport.w);
    }
  }
}

export class WebGPULineSegments2 extends LineSegments2 {
  constructor(g=new LineSegmentsGeometry(),m=new Line2NodeMaterial(randomColor())) { super(g,m); }
}
export class WebGPULine2 extends WebGPULineSegments2 {
  type="Line2";
  isLine2=true;
  constructor(g=new LineGeometry(),m) { super(g,m); }
}
export class WebGPUWireframe extends Wireframe {
  constructor(g=new LineSegmentsGeometry(),m=new Line2NodeMaterial(randomColor())) { super(g,m); }
}

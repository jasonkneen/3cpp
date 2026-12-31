import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as A from "../dist/3cpp.js";
import { compareScenes } from "./gpu-reference.mjs";
import { pair } from "./node-document-scenes.js";

function save(T) {
  const scene=new T.Scene(), g=new T.PlaneGeometry();
  const {a,b}=pair(T);
  scene.add(new T.Mesh(g,a),new T.Mesh(g,b));
  const doc=JSON.parse(JSON.stringify(scene));
  assert.equal(doc.textures.length,1);
  assert.equal(doc.images.length,1);
  assert.equal(new Set(doc.nodes.map(n=>n.uuid)).size,doc.nodes.length);
  return doc;
}
function verify(root) {
  const [a,b]=root.children.map(mesh=>mesh.material);
  assert.equal(a.type,"MeshBasicNodeMaterial");
  assert.equal(a.colorNode.method,"mix");
  assert.equal(a.colorNode.aNode.value.b,.75);
  assert.equal(a.colorNode.cNode.aNode,a.opacityNode);
  assert.equal(b.colorNode.aNode.bNode,a.opacityNode);
  assert.equal(b.colorNode.aNode.aNode,a.colorNode.bNode);
  assert.equal(a.colorNode.bNode.node.value.image.data[1],190);
  assert.equal(a.opacityNode.value,.5);
}
const doc=save(A);
doc.nodes.reverse();
const pristine=JSON.stringify(doc);
for (const loader of [new A.NodeObjectLoader(),new A.ObjectLoader()]) {
  verify(loader.parse(doc));
  verify(await loader.parseAsync(doc));
}
assert.equal(JSON.stringify(doc),pristine);
const S=A.TSL;
const k=S.uniform(.75);
const expression=S.select(k.greaterThan(.5),S.vec3(k,.3,.4).yzx,S.vec3(.125));
const data=JSON.parse(JSON.stringify(expression));
const copy=new A.NodeLoader().parse(data);
assert.equal(copy.uuid,expression.uuid);
assert.equal(copy.ifNode.node.nodes[0],copy.condNode.aNode);
assert.equal(copy.elseNode.value.y,.125);
assert.equal(copy.ifNode.components,"yzx");
assert.throws(()=>new A.NodeLoader().parse({...data,nodes:[]}),/Unknown shader input/);
assert.throws(()=>new A.NodeLoader().parse({...data,inputNodes:{ifNode:data.uuid}}),/Cyclic/);
const material=new A.MeshLambertNodeMaterial({colorNode:expression,opacityNode:k});
const parsed=new A.NodeMaterialLoader().parse(material.toJSON());
assert.equal(parsed.type,"MeshLambertNodeMaterial");
assert.equal(parsed.colorNode.condNode.aNode,parsed.opacityNode);
class ScaleNode extends A.Node {
  constructor() { super("float"); }
  serialize(d) { super.serialize(d); d.factor=this.factor; }
  deserialize(d) { super.deserialize(d); this.factor=d.factor; }
}
class Paint extends A.MeshBasicNodeMaterial { type="Paint"; }
const custom=new ScaleNode();
custom.source=k;
custom.factor=2;
const paint=new Paint({opacityNode:custom});
const graph=new A.Mesh(new A.PlaneGeometry(),paint);
const result=new A.NodeObjectLoader().setNodes({ScaleNode}).setNodeMaterials({Paint}).parse(graph.toJSON());
assert.ok(result.material instanceof Paint);
assert.ok(result.material.opacityNode instanceof ScaleNode);
assert.equal(result.material.opacityNode.source.value,.75);
assert.equal(result.material.opacityNode.factor,2);

if (process.env.THREE_BUILD) {
  const G=await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.webgpu.js")));
  assert.equal(G.REVISION,"187");
  verify(new A.NodeObjectLoader().parse(save(G)));
  // r187's NodeLoader assigns to a getter-only Node.uuid, even with its own
  // documents. Expose the missing setter only on the test's node subclasses.
  const classes={};
  for (const {type} of doc.nodes) classes[type]=class extends G[type] {
    get uuid() { return super.uuid; }
    set uuid(value) { this._uuid=value; }
  };
  verify(new G.NodeObjectLoader().setNodes(classes).setNodeMaterials(G).parse(structuredClone(doc)));
}

await compareScenes("node-document",{
  first:[43,157,119],second:[36,121,46],changedA:[29,176,73],changedB:[44,196,62],
  textureA:[214,40,217],textureB:[255,40,227],
},{reference:"WebGPURenderer",print:!!process.env.PRINT_NODE_PIXELS});

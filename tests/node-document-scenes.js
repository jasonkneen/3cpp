import { setup } from "./lighting-scenes.js";

export function pair(T) {
  const S=T.TSL;
  const t=new T.DataTexture(new Uint8Array([20,190,40,255]),1,1);
  t.needsUpdate=true;
  const amount=S.uniform(.5);
  const color=S.uniform(new T.Color(.25,.5,.75));
  const sample=S.texture(t,S.uv()).rgb;
  const a=new T.MeshBasicNodeMaterial({colorNode:S.mix(color,sample,amount.sin()),opacityNode:amount});
  const b=new T.MeshBasicNodeMaterial({colorNode:sample.mul(amount).add(.1)});
  return {a,b,t,amount};
}

export async function measure(T,backend,grab) {
  const {read,finish}=await setup(T,backend,grab);
  let {a,b,amount,t}=pair(T);
  // Compare reconstituted graphs with the original expressions. The
  // reference's loader cannot assign node UUIDs without a test adapter.
  if (T.REVISION!=="187") {
    const doc=new T.Group();
    const g=new T.PlaneGeometry();
    doc.add(new T.Mesh(g,a),new T.Mesh(g,b));
    const saved=JSON.parse(JSON.stringify(doc));
    const restored=await new T.NodeObjectLoader().parseAsync(saved);
    a.dispose(); b.dispose(); t.dispose(); g.dispose();
    [a,b]=restored.children.map(o=>o.material);
    amount=a.opacityNode;
    t=a.colorNode.bNode.node.value;
  }
  read("first",a);
  read("second",b);
  amount.value=.9;
  read("changedA",a,false);
  read("changedB",b,false);
  t.image.data.set([255,16,224,255]);
  t.needsUpdate=true;
  read("textureA",a,false);
  read("textureB",b,false);
  t.dispose();
  a.dispose();
  return finish();
}

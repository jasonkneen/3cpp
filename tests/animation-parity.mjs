import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { onMac } from "./mac.mjs";
import * as A from "../dist/3cpp.js";

function playback(T) {
  const curve = new T.VectorKeyframeTrack(".position",[0,1,2],
    [0,0,0,1,1,1,0,0,0],T.InterpolateBezier);
  curve.settings = {
    inTangents:[0,0,0,0,0,0, .8,1,.8,0,.6,2, 1.9,.5,1.8,1,1.5,-2],
    outTangents:[.2,1,.2,0,.5,2, 1.2,1.5,1.2,1,1.1,.5, 2,0,2,0,2,0],
  };
  const track = new T.NumberKeyframeTrack(".scale[x]",[0,1,2],[1,2,1]);
  const clip = new T.AnimationClip("test",2,[curve,track]);
  const objects = [new T.Object3D(),new T.Object3D(),new T.Object3D()];
  const [a,b,c] = objects;
  const group = new T.AnimationObjectGroup(a,b);
  const mixer = new T.AnimationMixer(group);
  if (mixer.getRoot()!==group) throw Error("Unexpected animation root");
  const bindings = group.subscribe_(".position",T.PropertyBinding.parseTrackName(".position"));
  const action = mixer.clipAction(clip).play();
  if (action.tracks?.[0].sample) throw Error("Expected C++ clip sampling");
  const frames = [];
  const tick = delta=>{
    mixer.update(delta);
    if (group.subscribe_(".position")!==bindings) throw Error("Unstable group subscription");
    frames.push([group.stats.objects.total,group.stats.objects.inUse,group.stats.bindingsPerObject,
      ...objects.flatMap(o=>[...o.position.toArray(),o.scale.x])]);
  };
  tick(.5);
  group.remove(b);
  group.add(c);
  tick(.25);
  group.add(b);
  tick(.25);
  group.remove(a);
  group.uncache(a);
  tick(.1);
  group.uncache(c);
  tick(.6);
  group.add(a);
  tick(.2);
  const direct = curve.createInterpolant();
  const values = [0,.1,.5,.75,1,1.1,1.7,1.9,2].flatMap(t=>[...direct.evaluate(t)]);
  const retimed = curve.clone().scale(2).shift(1);
  const mapped = [...retimed.createInterpolant().evaluate(2)];
  const parsed = T.AnimationClip.parse(T.AnimationClip.toJSON(clip));
  const restored = [...parsed.tracks[0].createInterpolant().evaluate(1.5)];
  group.unsubscribe_(".position");
  return {frames,values,mapped,restored,remaining:group.stats.bindingsPerObject};
}
const normalize = obj=>JSON.parse(JSON.stringify(obj,(_,x)=>typeof x==="number" ? +x.toFixed(5) : x));
const observed = normalize(playback(A));
assert.deepEqual(observed.frames[0].slice(0,5),[2,2,2,.875,.125]);
assert.equal(observed.frames[1][7],.875);
assert.equal(observed.frames[1][11],observed.frames[1][3]);
assert.equal(observed.remaining,1);
assert.deepEqual(observed.mapped,observed.values.slice(6,9));
if (process.env.THREE_BUILD) {
  const T = await import(pathToFileURL(resolve(process.env.THREE_BUILD,"three.module.js")));
  assert.deepEqual(observed,normalize(playback(T)));
  console.log("Batched curves, retiming, serialization and group changes match r"+T.REVISION);
}
if (!process.env.WEB_ONLY) {
  const native = await onMac("animation-parity",`import * as T from "three"; ${playback} report(playback(T));`);
  assert.deepEqual(normalize(native),observed);
}
const malformed = new A.NumberKeyframeTrack(".position[x]",[0,1],[0,1],A.InterpolateBezier);
malformed.settings = {inTangents:[1,2],outTangents:[]};
const mixer = new A.AnimationMixer(new A.Object3D());
assert.throws(()=>mixer.clipAction(new A.AnimationClip("bad",1,[malformed])).play(),RangeError);
const t = new A.NumberKeyframeTrack(".position[y]",[0,1],[0,1],A.InterpolateBezier);
assert.equal(t.createInterpolant().evaluate(.5)[0],.5);
assert.equal(t.setInterpolation(A.InterpolateLinear).getInterpolation(),A.InterpolateLinear);

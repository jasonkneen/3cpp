// Poll only completed batches. Drawing never waits for an earlier frame and
// an overloaded GPU can keep the previous answer without growing the queue.
export class OcclusionQueries {
  contexts=new WeakMap();
  pending=[];
  serial=0;
  constructor(backend) { this.backend=backend; }
  context(surface,camera) {
    let views=this.contexts.get(surface);
    if (!views) this.contexts.set(surface,views=new WeakMap());
    let view=views.get(camera);
    if (!view) {
      view={camera,renderTarget:surface.isRenderTarget ? surface : null};
      view.data=this.backend.getOcclusionData?.(view) ?? {};
      views.set(camera,view);
    }
    return view;
  }
  poll() {
    while (this.pending.length) {
      const frame=this.pending[0];
      for (const batch of frame.batches) {
        if (batch.ready) continue;
        if (!this.backend.pollOcclusion(batch.key,batch.values)) return;
        batch.ready=true;
      }
      const occluded=new WeakSet(), visible=new WeakSet();
      for (const {objects,values} of frame.batches) {
        for (let i=0;i<objects.length;i++) {
          const object=objects[i];
          // Multiple material groups, instances and both sides count as
          // one object. Any surviving sample makes that object visible.
          if (values[i]) {
            visible.add(object);
            occluded.delete(object);
          } else if (!visible.has(object)) occluded.add(object);
        }
      }
      frame.data.occluded=occluded;
      this.pending.shift();
    }
  }
  start(context,count) {
    this.poll();
    if (!count || this.pending.length>=8) return null;
    const frame={data:context.data,batches:[]};
    const capacity=Math.min(count,4096), backend=this.backend;
    let batch,open=false;
    const end=()=>{
      if (open) backend.endOcclusion();
      open=false;
    };
    return {
      begin:object=>{
        if (!batch || batch.objects.length===capacity) {
          batch={key:++this.serial,objects:[]};
          frame.batches.push(batch);
        }
        backend.beginOcclusion(batch.key,batch.objects.length,capacity);
        open=true;
        batch.objects.push(object);
      },
      end,
      finish:()=>{
        end();
        this.last=context;
        if (!frame.batches.length) return;
        for (const b of frame.batches) {
          b.values=new Uint32Array(b.objects.length);
          backend.resolveOcclusion(b.key,b.objects.length);
        }
        this.pending.push(frame);
      },
    };
  }
  async resolve(context) {
    const last=this.pending.findLast(frame=>!context || context.data===frame.data);
    while (last && this.pending.includes(last)) {
      this.poll();
      if (this.pending.includes(last)) await new Promise(done=>setTimeout(done,0));
    }
  }
  dispose() {
    this.pending.length=0;
    this.last=null;
  }
}

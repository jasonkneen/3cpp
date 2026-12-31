import { createDracoDecoder } from "./draco-runtime.js";

// The worker receives the already compiled WASM module exactly once. Keep
// the tiny entry point and decoder self-contained for bundlers that move
// 3cpp.js. There are no worker imports, external scripts or decoder globals.
function workerMain(create) {
  let decode;
  self.onmessage=event=>{
    const data=event.data;
    try {
      if (!decode) decode=create(data.module);
      const model=decode(data.bytes,data.fields);
      const buffers=model.attributes.map(a=>a.array.buffer);
      if (model.index) buffers.push(model.index.buffer);
      self.postMessage({model},buffers);
    } catch (error) {
      self.postMessage({error:String(error.message || error)});
    }
  };
}

export class DracoPool {
  constructor(module,limit) {
    this.module=module;
    this.limit=limit;
    this.workers=[];
    this.queue=[];
    this.local=null;
  }
  setLimit(limit) {
    this.limit=limit;
    this.pump();
  }
  decode(bytes,fields) {
    return new Promise((resolve,reject)=>{
      this.queue.push({bytes,fields,resolve,reject});
      this.pump();
    });
  }
  spawn() {
    if (!this.url) {
      const code="("+workerMain.toString()+")("+createDracoDecoder.toString()+");";
      this.url=URL.createObjectURL(new Blob([code],{type:"text/javascript"}));
    }
    const worker=new Worker(this.url,{name:"3cpp Draco"});
    const slot={worker,job:null,ready:false};
    this.workers.push(slot);
    worker.onmessage=event=>{
      const job=slot.job;
      if (!job) return;
      slot.ready=true;
      slot.job=null;
      if (event.data.error) job.reject(Error(event.data.error));
      else job.resolve(event.data.model);
      this.pump();
    };
    worker.onerror=event=>{
      event.preventDefault();
      // A restrictive page may reject Blob workers at construction or
      // asynchronously. Run the same WASM locally if startup is blocked.
      if (slot.job) this.useLocal();
    };
    return slot;
  }
  pump() {
    while (this.workers.length>this.limit) {
      const i=this.workers.findIndex(slot=>!slot.job);
      if (i<0) return;
      this.workers.splice(i,1)[0].worker.terminate();
    }
    while (this.queue.length) {
      if (this.local) {
        const job=this.queue.shift();
        try { job.resolve(this.local(job.bytes,job.fields)); }
        catch (e) { job.reject(e); }
        continue;
      }
      try {
        let slot=this.workers.find(s=>!s.job);
        if (!slot) {
          if (this.workers.length>=this.limit) return;
          slot=this.spawn();
        }
        const job=slot.job=this.queue.shift();
        // Transfer only a private copy of this slice. Other primitives,
        // animations or texture views may still reference the same GLB.
        const bytes=job.bytes.slice();
        slot.worker.postMessage({bytes,fields:job.fields,
          module:slot.ready ? undefined : this.module},[bytes.buffer]);
      } catch {
        this.useLocal();
      }
    }
  }
  release() {
    for (const slot of this.workers) {
      slot.worker.onmessage=slot.worker.onerror=null;
      slot.worker.terminate();
      if (slot.job) this.queue.push(slot.job);
    }
    this.workers.length=0;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url=null;
  }
  useLocal() {
    this.release();
    try {
      this.local=createDracoDecoder(this.module);
    } catch (error) {
      for (const job of this.queue.splice(0)) job.reject(error);
      return;
    }
    this.pump();
  }
  dispose() {
    this.release();
    for (const job of this.queue.splice(0)) job.reject(Error("Draco loader disposed"));
  }
}

// The C++ backends timestamp submitted passes. EXT_disjoint_timer_query
// exposes the same measurement on WebGL2, but only one interval may be
// active. Pause the outer interval during a nested draw and sum its parts.
function glTimers(gl,ext) {
  const parts=[], active=[], live=new Set();
  let disposed=false;
  const begin=()=>{
    const query=gl.createQuery();
    live.add(query);
    parts.push({query,index:active.at(-1)});
    gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
  };
  const end=()=>gl.endQuery(ext.TIME_ELAPSED_EXT);
  const drop=q=>{if (live.delete(q)) gl.deleteQuery(q);};
  return {
    start(index) {
      if (active.length) end();
      active.push(index);
      begin();
    },
    stop() {
      end();
      active.pop();
      if (active.length) begin();
    },
    async read(count) {
      const all=parts.splice(0), times=new Float64Array(count);
      gl.flush();
      try {
        while (!disposed && !gl.isContextLost() && all.length &&
               !gl.getQueryParameter(all.at(-1).query,gl.QUERY_RESULT_AVAILABLE))
          await new Promise(done=>setTimeout(done,1));
        if (disposed || gl.isContextLost() || gl.getParameter(ext.GPU_DISJOINT_EXT)) return null;
        for (const {query,index} of all)
          times[index]+=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
        return times;
      } finally { for (const {query} of all) drop(query); }
    },
    dispose() {
      disposed=true;
      if (active.length) end();
      for (const q of live) drop(q);
    },
  };
}

// Public backend passes are encoded by the caller. Resolve their timestamp
// pairs in one submission, preserving the ordering of the C++ engine samples.
async function readPairs(device,querySet,count) {
  if (!count) return [];
  const size=16*count;
  const resolve=device.createBuffer({size,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC});
  const result=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  try {
    const encoder=device.createCommandEncoder();
    encoder.resolveQuerySet(querySet,0,count*2,resolve,0);
    encoder.copyBufferToBuffer(resolve,0,result,0,size);
    device.queue.submit([encoder.finish()]);
    await result.mapAsync(GPUMapMode.READ);
    const data=new BigUint64Array(result.getMappedRange());
    return Float64Array.from({length:count},(_,i)=>Math.max(0,Number(data[i*2+1]-data[i*2])/1e6));
  } finally {
    result.destroy();
    resolve.destroy();
  }
}

export class TimestampQueryPool {
  pairs=0;
  frames=[];
  timestamps=new Map();
  recorded=[];
  depth=0;
  lastValue=0;
  constructor(backend,type) {
    this.type=type;
    this.device=backend.device;
    const kind=+(type==="compute");
    this.driver=backend.isWebGLBackend ? glTimers(backend.gl,backend.disjoint) : {
      start:index=>backend.startTimestamp(kind,index),
      stop:()=>backend.stopTimestamp(kind),
      read:count=>backend.readTimestamps(kind,count),
    };
  }
  getTimestampFrames() { return this.frames; }
  getTimestamp(uid) { return this.timestamps.get(uid) ?? 0; }
  hasTimestampQuery(uid) { return this.timestamps.has(uid); }
  begin(uid,frame) {
    if (this.disposed || this.recorded.length>=1024) return null;
    this.driver.start(this.recorded.length-this.pairs);
    this.recorded.push({uid,frame});
    this.depth++;
    return this;
  }
  write(uid,frame,descriptor) {
    descriptor.timestampWrites=undefined;
    if (this.disposed || this.recorded.length>=1024) return;
    this.querySet ??= this.device.createQuerySet({type:"timestamp",count:2048});
    const base=2*this.pairs++;
    descriptor.timestampWrites={querySet:this.querySet,beginningOfPassWriteIndex:base,endOfPassWriteIndex:base+1};
    this.recorded.push({uid,frame,external:true});
  }
  end() {
    this.depth--;
    if (!this.disposed) this.driver.stop();
  }
  async resolveQueriesAsync() {
    if (this.pending) await this.pending;
    if (this.disposed || this.depth || !this.recorded.length) return this.lastValue;
    const batch=this.recorded.splice(0);
    const pairs=this.pairs;
    this.pairs=0;
    const internal=batch.length-pairs;
    this.pending=Promise.all([
      internal ? this.driver.read(internal) : [],
      readPairs(this.device,this.querySet,pairs),
    ]).then(([values,raw])=>{
      if (!values || this.disposed) return;
      const totals=new Map();
      this.timestamps.clear();
      let i=0,j=0;
      for (const {uid,frame,external} of batch) {
        const duration=external ? raw[j++] : values[i++];
        this.timestamps.set(uid,(this.timestamps.get(uid) ?? 0)+duration);
        totals.set(frame,(totals.get(frame) ?? 0)+duration);
      }
      this.frames=Array.from(totals.keys());
      this.lastValue=totals.get(this.frames.at(-1));
    }).finally(()=>{this.pending=null;});
    await this.pending;
    return this.lastValue;
  }
  dispose() {
    this.disposed=true;
    this.querySet?.destroy();
    this.driver.dispose?.();
    this.timestamps.clear();
    this.recorded.length=this.frames.length=0;
  }
}

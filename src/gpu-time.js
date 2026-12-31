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

export class TimestampQueryPool {
  frames=[];
  timestamps=new Map();
  recorded=[];
  depth=0;
  lastValue=0;
  constructor(backend,type) {
    this.type=type;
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
    this.driver.start(this.recorded.length);
    this.recorded.push({uid,frame});
    this.depth++;
    return this;
  }
  end() {
    this.depth--;
    if (!this.disposed) this.driver.stop();
  }
  async resolveQueriesAsync() {
    if (this.pending) await this.pending;
    if (this.disposed || this.depth || !this.recorded.length) return this.lastValue;
    const batch=this.recorded.splice(0);
    this.pending=this.driver.read(batch.length).then(values=>{
      if (!values || this.disposed) return;
      const totals=new Map();
      this.timestamps.clear();
      for (const [i,{uid,frame}] of batch.entries()) {
        this.timestamps.set(uid,values[i]);
        totals.set(frame,(totals.get(frame) ?? 0)+values[i]);
      }
      this.frames=Array.from(totals.keys());
      this.lastValue=totals.get(this.frames.at(-1));
    }).finally(()=>{this.pending=null;});
    await this.pending;
    return this.lastValue;
  }
  dispose() {
    this.disposed=true;
    this.driver.dispose?.();
    this.timestamps.clear();
    this.recorded.length=this.frames.length=0;
  }
}

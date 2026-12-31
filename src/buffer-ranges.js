// BufferAttribute offsets and lengths are measured in components. Validate
// every edit before issuing any command, then merge overlapping writes.
export function bufferRanges(ranges,length) {
  const sorted=[];
  for (const {start,count} of ranges) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count) ||
        start<0 || count<0 || start+count>length) throw RangeError("Invalid buffer update range");
    if (count) sorted.push([start,start+count]);
  }
  sorted.sort((a,b)=>a[0]-b[0]);
  const merged=[];
  for (const next of sorted) {
    const last=merged.at(-1);
    if (last && next[0]<=last[1]) last[1]=Math.max(last[1],next[1]);
    else merged.push(next);
  }
  return merged;
}

// Ranges are measured in components. Expand to touched texels, then split
// at row and layer boundaries. Full contiguous rows need only one GPU copy.
export function textureRegions(t,channels,depth) {
  const {data,width,height} = t.image;
  const plane = width*height;
  const spans = [];
  for (const {start,count} of t.updateRanges ?? []) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count) ||
        start<0 || count<0 || start+count>data.length)
      throw RangeError("Invalid texture update range");
    if (count) spans.push([Math.floor(start/channels),Math.ceil((start+count)/channels)]);
  }
  for (const layer of t.layerUpdates ?? []) {
    if (!Number.isInteger(layer) || layer<0 || layer>=depth)
      throw RangeError("Invalid array layer");
    spans.push([layer*plane,(layer+1)*plane]);
  }
  spans.sort((a,b)=>a[0]-b[0]);
  const result = [];
  for (let i=0; i<spans.length; ++i) {
    let [start,end] = spans[i];
    while (i+1<spans.length && spans[i+1][0]<=end)
      end = Math.max(end,spans[++i][1]);
    while (start<end) {
      const layer = Math.floor(start/plane);
      const x = start%width, y = Math.floor((start%plane)/width);
      const available = Math.min(end-start,plane-start%plane);
      const w = Math.min(width-x,available);
      const h = w===width ? Math.floor(available/width) : 1;
      const next = start+w*h;
      result.push({x,y,layer,w,h,data:data.subarray(start*channels,next*channels)});
      start = next;
    }
  }
  return result;
}

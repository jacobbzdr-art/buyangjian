// Spacing is a linear percentage of the original distance between motif centres.
// Work on one complete, opaque repeat (the same raster and orientation used by the viewer).
const MAX_SOURCE_PIXELS = 2250000;
const MAX_OUTPUT_PIXELS = 5000000;
const MAX_MOTIFS = 512;

function groundColor(data, width, height) {
  const bins = new Uint32Array(4096);
  const channels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const stride = Math.max(1, Math.floor(Math.sqrt(width * height / 80000)));
  let total = 0, best = 0;
  function sample(callback) {
    for (let y = 0; y < height; y += stride) {
      for (let x = Math.floor(y / stride) % stride; x < width; x += stride) callback((y * width + x) * 4);
    }
  }
  let opaque = true;
  sample(i => {
    if (data[i + 3] !== 255) opaque = false;
    const bin = (data[i] >> 4) * 256 + (data[i + 1] >> 4) * 16 + (data[i + 2] >> 4);
    if (++bins[bin] > bins[best]) best = bin;
    total++;
  });
  if (!opaque || bins[best] < total * .26) return null;
  const middle = [(best >> 8) * 16 + 7, ((best >> 4) & 15) * 16 + 7, (best & 15) * 16 + 7];
  let votes = 0;
  sample(i => {
    if (distance(data, i, middle) <= 19) {
      for (let c = 0; c < 3; c++) channels[c][data[i + c]]++;
      votes++;
    }
  });
  const rgb = channels.map(counts => {
    let count = 0;
    for (let n = 0; n < 256; n++) if ((count += counts[n]) >= votes / 2) return n;
    return 255;
  });
  let flat = 0, near = 0;
  sample(i => {
    const delta = distance(data, i, rgb);
    if (delta <= 5) flat++;
    if (delta <= 19) near++;
  });
  // A smooth gradient, photograph or a heavily mottled fabric must keep its original repeat.
  return flat >= total * .35 && flat >= near * .87 ? rgb : null;
}

function distance(data, i, rgb) {
  return Math.max(Math.abs(data[i] - rgb[0]), Math.abs(data[i + 1] - rgb[1]), Math.abs(data[i + 2] - rgb[2]));
}

// Expand one pixel on each side, periodically. This keeps anti-aliasing and very small gaps
// inside an illustration with that illustration; the source image itself is never dilated.
function grow(mask, width, height) {
  const horizontal = new Uint8Array(mask.length), out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      horizontal[row + x] = mask[row + x] | mask[row + (x ? x - 1 : width - 1)] | mask[row + (x + 1 === width ? 0 : x + 1)];
    }
  }
  for (let y = 0; y < height; y++) {
    const prev = (y ? y - 1 : height - 1) * width, next = (y + 1 === height ? 0 : y + 1) * width;
    for (let x = 0; x < width; x++) out[y * width + x] = horizontal[y * width + x] | horizontal[prev + x] | horizontal[next + x];
  }
  return out;
}

function cyclicExtent(stamps, stamp, min, max) {
  const size = stamps.length;
  if (min !== 0 || max !== size - 1) return [min, max - min + 1];
  let gap = 0, longest = 0, start = 0;
  for (let i = 0; i < size; i++) {
    if (stamps[i] === stamp) gap = 0;
    else if (++gap > longest) { longest = gap; start = i + 1; }
  }
  return [start % size, size - longest];
}

// Recovered sheet textures can have a one-pixel paper fringe or a faint, long JPEG trace.
// Ignore these only for segmentation on a recovered sheet and only when the adjacent area
// on this axis is uniform ground. Original unannotated artwork never uses this exception.
function sheetFringes(data, width, height, rgb, vertical) {
  const size = vertical ? width : height, length = vertical ? height : width;
  const step = vertical ? 1 : width, cross = vertical ? width : 1;
  const lines = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const edge = i < 2 || i >= size-2, max = edge ? 36 : 16;
    let votes = 0;
    for (let j = 0; j < length; j += 2) {
      const k = i*step + j*cross, delta = distance(data,k*4,rgb);
      if (delta <= 10 || delta > max) continue;
      const a = wrap(i-3,size)*step + j*cross, b = wrap(i+3,size)*step + j*cross;
      if (Math.min(distance(data,a*4,rgb),distance(data,b*4,rgb)) <= 4) votes++;
    }
    if (votes > length*.28) lines[i] = max;
  }
  return lines;
}

function components(image, rgb, fromSheet) {
  const {width, height, data} = image;
  const n = width * height, ink = new Uint8Array(n);
  const rows = fromSheet ? sheetFringes(data,width,height,rgb,false) : null;
  const cols = fromSheet ? sheetFringes(data,width,height,rgb,true) : null;
  for (let k = 0; k < n; k++) {
    if (data[k*4+3] !== 255) return null;
    const delta = distance(data, k * 4, rgb);
    if (fromSheet && delta <= Math.max(rows[Math.floor(k/width)],cols[k%width])) continue;
    ink[k] = delta > 10 ? (delta >= 21 ? 2 : 1) : 0;
  }
  const occupied = grow(grow(ink,width,height),width,height);
  const owners = new Uint32Array(n);
  const queue = new Uint32Array(n), xs = new Uint32Array(width), ys = new Uint32Array(height);
  const regions = [];
  let stamp = 0, debris = 0, visible = 0;
  for (let seed = 0; seed < n; seed++) {
    if (!occupied[seed]) continue;
    queue[0] = seed; occupied[seed] = 0; stamp++;
    let used = 1, strong = 0, colorPixels = 0, xmin = width, xmax = -1, ymin = height, ymax = -1;
    for (let i = 0; i < used; i++) {
      const k = queue[i], x = k % width, y = Math.floor(k / width);
      owners[k] = stamp;
      if (ink[k]) {
        xs[x] = stamp; ys[y] = stamp;
        xmin = Math.min(xmin, x); xmax = Math.max(xmax, x);
        ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
        colorPixels++;
        if (ink[k] === 2) strong++;
      }
      // Four neighbours of a dilated support already connect diagonally touching source pixels.
      const left = x ? k - 1 : k + width - 1, right = x + 1 === width ? k - width + 1 : k + 1;
      const above = y ? k - width : k + n - width, below = y + 1 === height ? k - n + width : k + width;
      if (occupied[left]) { occupied[left] = 0; queue[used++] = left; }
      if (occupied[right]) { occupied[right] = 0; queue[used++] = right; }
      if (occupied[above]) { occupied[above] = 0; queue[used++] = above; }
      if (occupied[below]) { occupied[below] = 0; queue[used++] = below; }
    }
    if (strong < 3 || colorPixels < 5) { debris += colorPixels; continue; }
    let [x,w] = cyclicExtent(xs,stamp,xmin,xmax), [y,h] = cyclicExtent(ys,stamp,ymin,ymax);
    // Continuous stripes, panels and repeating borders cannot be moved as isolated motifs.
    if (w + 2 >= width || h + 2 >= height) return null;
    const pad = Math.min(2, Math.floor((width - w - 1)/2), Math.floor((height - h - 1)/2));
    x -= pad; y -= pad; w += 2*pad; h += 2*pad;
    regions.push({x,y,w,h,cx:x+w/2,cy:y+h/2,stamp});
    if (regions.length > MAX_MOTIFS) return null;
    visible += colorPixels;
  }
  if (!regions.length || debris > Math.max(9, visible * .018)) return null;
  return {regions,owners};
}

function periodicDistance(a, b, size) {
  const delta = Math.abs(a - b) % size;
  return Math.min(delta, size - delta);
}

function contains(parent, child, width, height) {
  const dx = periodicDistance(child.cx,parent.cx,width), dy = periodicDistance(child.cy,parent.cy,height);
  return 2*dx + child.w <= parent.w && 2*dy + child.h <= parent.h;
}

function groupPixels(regions, owners, width, height) {
  const groups = new Map();
  for (const piece of regions) {
    let parent = piece;
    for (const candidate of regions) {
      if (candidate.w*candidate.h > parent.w*parent.h && contains(candidate,piece,width,height)) parent = candidate;
    }
    groups.set(piece.stamp,parent.stamp);
  }
  const motifs = regions.filter(r => groups.get(r.stamp) === r.stamp);
  for (const motif of motifs) {
    // Store only the motif's own pixels. Copying entire rectangles between a bow and a nearby
    // dot could cut a dot in half or copy that dot twice even though their silhouettes are apart.
    const runs = [], bands = new Map();
    const cellW = Math.max(4,Math.ceil(motif.w/8)), cellH = Math.max(4,Math.ceil(motif.h/14));
    function record(x,y) {
      const key = Math.floor(y/cellH)*8 + Math.floor(x/cellW);
      const box = bands.get(key);
      if (!box) bands.set(key,{l:x,r:x,t:y,b:y});
      else { box.l=Math.min(box.l,x); box.r=Math.max(box.r,x); box.b=y; }
    }
    for (let y=0;y<motif.h;y++) {
      const row = wrap(motif.y+y,height)*width;
      let start = -1;
      for (let x=0;x<=motif.w;x++) {
        const on = x < motif.w && groups.get(owners[row+wrap(motif.x+x,width)]) === motif.stamp;
        if (on) { if(start<0)start=x; record(x,y); }
        else if(start>=0) { runs.push(y,start,x-start); start=-1; }
      }
    }
    motif.runs = Uint32Array.from(runs);
    motif.blocks = Array.from(bands.values(), r=>({
      x:(r.l+r.r+1)/2-motif.w/2,y:(r.t+r.b+1)/2-motif.h/2,
      w:r.r-r.l+1,h:r.b-r.t+1
    }));
  }
  return motifs;
}

// Lower bound on centre scale after which two one-dimensional intervals stay disjoint.
function clears(delta, offset, half) {
  if (delta===0) return Math.abs(offset)>=half ? -Infinity : Infinity;
  return (half-Math.sign(delta)*offset)/Math.abs(delta);
}

function minimumSpacing(motifs,width,height) {
  let shortest=.5;
  for (let i=0;i<motifs.length;i++) {
    const a=motifs[i];
    shortest=Math.max(shortest,(a.w+2)/width,(a.h+2)/height);
    for(let j=0;j<i;j++){
      const b=motifs[j];
      const centerX=wrap(b.cx-a.cx+width/2,width)-width/2;
      const centerY=wrap(b.cy-a.cy+height/2,height)-height/2;
      // Check neighbouring tile copies as well. Centring and pixel rounding can each consume a pixel.
      for(let sy=-1;sy<=1;sy++)for(let sx=-1;sx<=1;sx++){
        const dx=centerX+sx*width,dy=centerY+sy*height;
        const broad=Math.min(clears(dx,0,(a.w+b.w)/2+2),clears(dy,0,(a.h+b.h)/2+2));
        if(broad<=shortest)continue;
        if(broad<.75 || motifs.length>64){shortest=Math.max(shortest,broad);continue;}
        for(const aa of a.blocks)for(const bb of b.blocks){
          const bound=Math.min(clears(dx,bb.x-aa.x,(aa.w+bb.w)/2+2),clears(dy,bb.y-aa.y,(aa.h+bb.h)/2+2));
          shortest=Math.max(shortest,bound);
        }
      }
    }
  }
  // If even the original placement cannot be certified with the conservative cell bounds,
  // leave this design alone rather than offering settings that could interlock its pieces.
  return shortest>1 ? null : Math.ceil(shortest*100);
}

/** Inspect one complete, opaque flat-ground fabric repeat. Returns null when isolation is unsafe. */
export function analyzeSpacing(image, {fromSheet = false} = {}) {
  if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height)) return null;
  const {width,height,data} = image;
  if (width < 8 || height < 8 || width*height > MAX_SOURCE_PIXELS || data?.length !== width*height*4) return null;
  const rgb = groundColor(data,width,height);
  if (!rgb) return null;
  const found = components(image,rgb,fromSheet);
  if (!found) return null;
  const motifs = groupPixels(found.regions,found.owners,width,height);
  const minPercent = minimumSpacing(motifs,width,height);
  if (minPercent === null) return null;
  const maxPercent = Math.floor(Math.min(2, Math.sqrt(MAX_OUTPUT_PIXELS/(width*height)), 4096/Math.max(width,height))*100);
  return {image,width,height,rgb,motifs,minPercent,maxPercent};
}

function wrap(n,size) { return ((n % size) + size) % size; }

/** Change centre spacing, preserving the source pixels, motif scale, orientation and repeat topology. */
export function renderSpacing(plan, percent) {
  if (!Number.isFinite(percent) || percent < plan.minPercent || percent > plan.maxPercent) {
    throw new RangeError('间距超出当前花稿的可调范围');
  }
  if (percent === 100) return plan.image;
  const w = Math.round(plan.width*percent/100), h = Math.round(plan.height*percent/100);
  const out = new ImageData(w,h), pixels = out.data, src = plan.image.data;
  const fill = new Uint8ClampedArray([...plan.rgb,255]);
  new Uint32Array(pixels.buffer).fill(new Uint32Array(fill.buffer)[0]);
  for (const m of plan.motifs) {
    const left = Math.round(m.cx*w/plan.width-m.w/2), top = Math.round(m.cy*h/plan.height-m.h/2);
    for(let k=0;k<m.runs.length;k+=3){
      const y=m.runs[k],x=m.runs[k+1],length=m.runs[k+2];
      const sourceRow=wrap(m.y+y,plan.height)*plan.width,outputRow=wrap(top+y,h)*w;
      let copied=0;
      while(copied<length){
        const from=wrap(m.x+x+copied,plan.width),to=wrap(left+x+copied,w);
        const count=Math.min(length-copied,plan.width-from,w-to),source=(sourceRow+from)*4;
        pixels.set(src.subarray(source,source+count*4),(outputRow+to)*4);
        copied+=count;
      }
    }
  }
  return out;
}

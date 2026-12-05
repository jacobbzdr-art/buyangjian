// Locate rectangular dimension lines using colour, their contrast on both sides and four matching ends.
export function difference(data, a, b) {
  return Math.max(Math.abs(data[a] - data[b]), Math.abs(data[a + 1] - data[b + 1]), Math.abs(data[a + 2] - data[b + 2]));
}

function segments(data, width, height, vertical) {
  const along = vertical ? height : width, across = vertical ? width : height;
  const stride = vertical ? width * 4 : 4, step = vertical ? 4 : width * 4;
  const minimum = Math.max(16, Math.round(Math.min(width, height) * .065));
  const margin = Math.max(4, Math.round(Math.min(width, height) * .012));
  const groups = [];
  for (let line = margin; line < across - margin; line++) {
    const base = line * step;
    let start = 0;
    while (start < along) {
      let end = start + 1;
      const anchor = base + start * stride;
      while (end < along && difference(data, anchor, base + end * stride) < 30) end++;
      if (end - start >= minimum) {
        let both = 0;
        const middle = base + ((start + end) >> 1) * stride;
        for (let j = 1; j <= 11; j++) {
          const at = base + Math.floor(start + (end - start) * j / 12) * stride;
          if (difference(data, at, at - margin * step) > 39 && difference(data, at, at + margin * step) > 39) both++;
        }
        if (both >= 7) {
          const first = start, last = end - 1;
          const group = groups.findLast(g => line - g.hi <= 2 && Math.abs(g.start - first) < 5 &&
            Math.abs(g.end - last) < 5 && difference(data, middle, g.ink) < 36);
          if (group) { group.hi = line; if (Math.abs(line - group.lo - 2) < 1) group.ink = middle; }
          else groups.push({lo:line, hi:line, start:first, end:last, ink:middle});
        }
      }
      start = end;
    }
  }
  return groups.map(g => ({...g, pos:(g.lo + g.hi) / 2}));
}

export function detectFrames(data, width, height) {
  const horizontal = segments(data, width, height, false);
  const vertical = segments(data, width, height, true);
  const boxes = [];
  for (let i = 0; i < horizontal.length; i++) {
    const top = horizontal[i], w = top.end - top.start;
    if (w > width * .97) continue;
    const tol = Math.max(5, Math.min(width, height) * .012, Math.min(24, w * .047));
    for (let j = i + 1; j < horizontal.length; j++) {
      const bottom = horizontal[j], h = bottom.pos - top.pos;
      if (Math.abs(top.start - bottom.start) > tol || Math.abs(top.end - bottom.end) > tol ||
          h < Math.min(width, height) * .065 || h > height * .94 || difference(data, top.ink, bottom.ink) > 48) continue;
      const sides = vertical.filter(s => Math.abs(s.start - top.pos) <= tol && Math.abs(s.end - bottom.pos) <= tol &&
        difference(data, s.ink, top.ink) < 52);
      const left = sides.find(s => Math.abs(s.pos - top.start) <= tol);
      const right = sides.find(s => Math.abs(s.pos - top.end) <= tol);
      if (left && right && right.pos > left.pos) {
        boxes.push({x:left.pos, y:top.pos, w:right.pos-left.pos, h, ink:Array.from(data.slice(top.ink, top.ink+3)),
          stroke:Math.max(1,top.hi-top.lo+1,left.hi-left.lo+1)});
      }
    }
  }
  return boxes.sort((a,b) => b.w*b.h-a.w*a.h).filter((box,i,all) =>
    !all.slice(0,i).some(b => Math.abs(b.x-box.x)+Math.abs(b.y-box.y)+Math.abs(b.w-box.w)+Math.abs(b.h-box.h)<10)).slice(0,12);
}

export function inkMask(data, ink, threshold) {
  const mask = new Uint8Array(data.length / 4);
  for (let i = 0; i < mask.length; i++) {
    const j = i * 4;
    mask[i] = Math.abs(data[j]-ink[0]) <= threshold && Math.abs(data[j+1]-ink[1]) <= threshold && Math.abs(data[j+2]-ink[2]) <= threshold ? 1 : 0;
  }
  return mask;
}

// Chroma survives many JPEG copies better than the absolute RGB of a thin coloured line.
export function chromaMask(data,ink) {
  const axis=ink.indexOf(Math.max(...ink)),j=(axis+1)%3,k=(axis+2)%3;
  if(ink[axis]-Math.max(ink[j],ink[k])<50 || Math.abs(ink[j]-ink[k])>75)return null;
  const result=new Uint8Array(data.length/4);
  const contrast=ink[axis]-Math.max(ink[j],ink[k]);
  for(let i=0;i<result.length;i++){
    const pos=i*4,a=data[pos+axis],b=data[pos+j],c=data[pos+k];
    result[i]=a>75 && a-Math.max(b,c)>Math.max(21,contrast*.28) &&
      Math.abs((b-c)-(ink[j]-ink[k]))<Math.max(43,contrast*.30) ? 1:0;
  }
  return result;
}

export function enhancedFrames(data,w,h) {
  const enhanced=new Uint8ClampedArray(data);
  for(let i=0;i<data.length;i+=4) {
    const r=data[i],g=data[i+1],b=data[i+2];
    let rgb;
    if(r>115 && r-Math.max(g,b)>60 && Math.abs(g-b)<45)rgb=[245,0,0];
    else if(b>85 && b-Math.max(r,g)>34 && Math.abs(r-g)<58)rgb=[75,55,248];
    else if(g>115 && g-Math.max(r,b)>55 && Math.abs(r-b)<48)rgb=[0,175,0];
    if(rgb){enhanced[i]=rgb[0];enhanced[i+1]=rgb[1];enhanced[i+2]=rgb[2];}
  }
  return detectFrames(enhanced,w,h).map(box=>{
    const samples=[];
    for(let j=1;j<30;j++){
      const x=Math.round(box.x+box.w*j/30),y=Math.round(box.y+box.h*j/30);
      for(const [xx,yy] of [[x,Math.round(box.y)],[x,Math.round(box.y+box.h)],[Math.round(box.x),y],[Math.round(box.x+box.w),y]]) {
        const i=(yy*w+xx)*4;
        if(box.ink.every((v,c)=>Math.abs(v-enhanced[i+c])<22)) samples.push(i);
      }
    }
    if(samples.length) box.ink=[0,1,2].map(c=>samples.map(i=>data[i+c]).sort((a,b)=>a-b)[Math.floor(samples.length/2)]);
    return box;
  });
}

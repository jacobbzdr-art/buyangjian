import {inkMask, chromaMask} from './sheet-frame.js?v=3';

const GRID_W = 15, GRID_H = 22;
function descriptor(mask, stride, box, turn = 0) {
  const glyph = new Uint8Array(GRID_W * GRID_H);
  const width = turn ? box.h : box.w, height = turn ? box.w : box.h;
  for (let row = 0, i = 0; row < GRID_H; row++) for (let col = 0; col < GRID_W; col++, i++) {
    let sum = 0;
    for (let v = 0; v < 3; v++) for (let u = 0; u < 3; u++) {
      const a = Math.min(width - 1, Math.floor((col + (u+.5)/3) * width / GRID_W));
      const b = Math.min(height - 1, Math.floor((row + (v+.5)/3) * height / GRID_H));
      const x = turn === 1 ? b : turn === -1 ? box.w-1-b : a;
      const y = turn === 1 ? box.h-1-a : turn === -1 ? a : b;
      sum += mask[(box.y + y) * stride + box.x + x];
    }
    glyph[i] = sum;
  }
  return {glyph, ratio:width/height};
}

// Generate just the symbols printed on a dimension line using fonts available on this device.
export function makeGlyphBank(canvas) {
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  const bank = [];
  for (const family of ['Arial','sans-serif','Times New Roman','monospace']) {
    for (const weight of [400,700]) for (const letter of '0123456789cCmM') {
      ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 96, 96);
      ctx.font = weight + ' 58px ' + family; ctx.fillStyle = 'black'; ctx.fillText(letter, 7, 73);
      const rgba = ctx.getImageData(0,0,96,96).data, mask = new Uint8Array(96*96);
      let l=96,t=96,r=-1,b=-1;
      for (let i=0;i<mask.length;i++) if (rgba[4*i]<155) {
        mask[i]=1; const y=Math.floor(i/96),x=i-y*96;
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
      }
      bank.push({letter:letter.toLowerCase(),...descriptor(mask,96,{x:l,y:t,w:r-l+1,h:b-t+1})});
    }
  }
  return bank;
}

function components(mask, w, h) {
  const seen = new Uint8Array(mask.length), queue = new Int32Array(mask.length), boxes = [];
  for (let i=0;i<mask.length;i++) {
    if (!mask[i] || seen[i]) continue;
    let n=1,l=w,r=0,t=h,b=0;
    seen[i]=1;queue[0]=i;
    for (let k=0;k<n;k++) {
      const p=queue[k],y=Math.floor(p/w),x=p-y*w;
      l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
      for (let yy=Math.max(0,y-1);yy<=Math.min(h-1,y+1);yy++)
        for (let xx=Math.max(0,x-1);xx<=Math.min(w-1,x+1);xx++) {
          const q=yy*w+xx;
          if (mask[q] && !seen[q]) {seen[q]=1;queue[n++]=q;}
        }
    }
    if (n>=2) boxes.push({x:l,y:t,w:r-l+1,h:b-t+1});
  }
  return boxes;
}

function readGlyph(feature, bank) {
  const scores = {};
  for (const sample of bank) {
    let mismatch=0, ink=0;
    for (let i=0;i<feature.glyph.length;i++) {
      const a=feature.glyph[i],b=sample.glyph[i];
      mismatch+=Math.abs(a-b);ink+=Math.max(a,b);
    }
    // Label fonts are often condensed when the printer lays out the sheet.
    const cost=mismatch/Math.max(1,ink) + .05*Math.abs(Math.log(feature.ratio/sample.ratio));
    if (!(sample.letter in scores) || cost<scores[sample.letter]) scores[sample.letter]=cost;
  }
  const ranked=Object.entries(scores).sort((a,b)=>a[1]-b[1]);
  return {letter:ranked[0][0], cost:ranked[0][1], margin:ranked[1][1]-ranked[0][1]};
}

function readingBox(box, turn) {
  if (turn === 1) return {x:-box.y-box.h,y:box.x,w:box.h,h:box.w};
  if (turn === -1) return {x:box.y,y:-box.x-box.w,w:box.h,h:box.w};
  return {...box};
}

// A number must share a baseline with its decimal point and a legible unit suffix.
// Never turn a stand-alone motif label or a number elsewhere on the page into a repeat.
function findValues(boxes, mask, stride, frame, bank, turn) {
  const maxGlyph = Math.min(frame.w, frame.h) * .44;
  const near = boxes.filter(b => b.w <= maxGlyph && b.h <= maxGlyph &&
    b.x+b.w > frame.x-frame.w && b.x < frame.x+2*frame.w &&
    b.y+b.h > frame.y-frame.h*.8 && b.y < frame.y+1.8*frame.h);
  if(near.length>1800)return [];
  const parts=near.map(b=>({...readingBox(b,turn), source:b})).sort((a,b)=>a.x-b.x);
  function glyph(p) {
    return p.recognition ||= readGlyph(descriptor(mask,stride,p.source,turn),bank);
  }
  // The lower dot of a W: or H: prefix sits on the same baseline as a
  // decimal point. Only a second dot directly above it makes it a separator.
  function isColon(dot, size) {
    return parts.some(upper => upper.h < size * .32 && upper.w < size * .35 &&
      Math.abs(upper.x + upper.w / 2 - dot.x - dot.w / 2) <= Math.max(1, size * .09) &&
      dot.y - upper.y > size * .32 && dot.y - upper.y < size * .88);
  }
  const lines=[];
  for (const start of parts) {
    if (start.h<7 || start.w<2 || start.w>start.h*1.3) continue;
    const first=glyph(start);
    if (!/\d/.test(first.letter) || first.cost>.57) continue;
    const baseline=start.y+start.h, size=start.h;
    if(parts.some(p=>p!==start && p.x+p.w<=start.x+1 && start.x-p.x-p.w<size*.46 &&
      Math.abs(p.y+p.h-baseline)<=Math.max(2,.15*size) &&
      ((p.h>=size*.75 && p.h<=size*1.2 && /\d/.test(glyph(p).letter)) ||
       (p.h<size*.32 && p.w<size*.35 && !isColon(p,size)))))continue;
    const candidates=parts.filter(p=>p.x>=start.x && p.x<start.x+10*size &&
      Math.abs(p.y+p.h-baseline)<=Math.max(2.2,.19*size) && p.h<=1.23*size &&
      (p.h>=size*.45 || (p.h<=size*.32 && p.w<=size*.36)));
    let word='', end=start.x, cost=0, leastMargin=1, worst=0, left=Infinity,top=Infinity,right=0,bottom=0;
    for (const p of candidates) {
      if (p.x < end-1) continue;
      if (p.x-end>size*.78 || word.length>10) break;
      if(/[cm]$/.test(word) && p.h<=size*.32)continue;
      if (p.h <= size*.32 && isColon(p,size)) break;
      const item=p.h<=size*.32 ? {letter:'.',cost:0,margin:1} : glyph(p);
      word+=item.letter;end=p.x+p.w;
      cost+=item.cost;worst=Math.max(worst,item.cost);
      if (item.letter!=='.') leastMargin=Math.min(leastMargin,item.margin);
      const s=p.source;
      left=Math.min(left,s.x);top=Math.min(top,s.y);right=Math.max(right,s.x+s.w);bottom=Math.max(bottom,s.y+s.h);
      const dimension=/^(\d{1,4}(?:\.\d{1,3})?)(cm|mm)$/.exec(word);
      if (dimension) {
        const value=Number(dimension[1])/(dimension[2]==='mm'?10:1);
        if (value>=.5 && value<=300) lines.push({value, text:word,x:left,y:top,w:right-left,h:bottom-top,
          cost:cost/word.length,worst,margin:leastMargin,turn});
        break;
      }
    }
  }
  // A shorter numeric suffix on the same baseline is part of the longer reading.
  return lines.filter(a=>!lines.some(b=>b!==a && b.turn===a.turn && b.text.length>a.text.length &&
    b.text.endsWith(a.text) && a.x>=b.x-1 && a.y>=b.y-1 && a.x+a.w<=b.x+b.w+1 && a.y+a.h<=b.y+b.h+1));
}

export function readFrameLabels(data,width,height,frame,bank) {
  function readMask(mask) {
    const boxes=components(mask,width,height);
    return [0,1,-1].flatMap(turn=>findValues(boxes,mask,width,frame,bank,turn));
  }
  let lines=readMask(inkMask(data,frame.ink,72));
  function bySide(vertical) {
    const span=vertical?frame.h:frame.w;
    const start=vertical?frame.y:frame.x;
    const edge=vertical?frame.x:frame.y;
    const depth=vertical?frame.w:frame.h;
    const hits=[];
    for(const line of lines) {
      const p=vertical?line.x:line.y, thick=vertical?line.w:line.h;
      const center=vertical?line.y+line.h/2:line.x+line.w/2;
      const gap=Math.max(edge-(p+thick),p-(edge+depth));
      if(gap < -frame.stroke*1.2 || gap>Math.min(span,depth)*.33 || center<start-span*.06 || center>start+span*1.06) continue;
      const rank=line.cost + Math.max(gap,0)/span*.55 + Math.abs((center-start)/span-.5)*.13;
      hits.push({...line,rank});
    }
    hits.sort((a,b)=>a.rank-b.rank);
    if (!hits.length || hits[0].cost>.40 || hits[0].worst>.60 || hits[0].margin<.012) return null;
    if (hits[1] && hits[0].value!==hits[1].value && hits[1].rank-hits[0].rank<.045) return null;
    return hits[0];
  }
  let result=[bySide(false),bySide(true)];
  if(result.every(item=>item && item.cost<.33))return result;
  // On pale fabric a JPEG boundary desaturates thin red/blue lettering differently from its line.
  const color=frame.ink, axis=color.indexOf(Math.max(...color)), lo=(axis+1)%3, hi=(axis+2)%3;
  if(color[axis]-Math.max(color[lo],color[hi])>65) {
    const mask=new Uint8Array(width*height);
    for(let i=0;i<mask.length;i++){
      const k=4*i,a=data[k+axis],b=data[k+lo],c=data[k+hi];
      mask[i]=a>112 && a-b>76 && a-c>76 && Math.abs(b-c)<50 ? 1 : 0;
    }
    const soft=chromaMask(data,frame.ink);
    lines=readMask(mask);
    if(soft)lines.push(...readMask(soft));
    const alternative=[bySide(false),bySide(true)];
    result=result.map((item,i)=>alternative[i] && (!item||alternative[i].cost<item.cost)?alternative[i]:item);
  }
  return result;
}

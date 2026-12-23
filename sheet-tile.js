import {difference, inkMask, chromaMask} from './sheet-frame.js?v=3';

function integral(mask,w,h) {
  const out=new Uint32Array((w+1)*(h+1));
  for(let y=0;y<h;y++) {
    let sum=0;
    for(let x=0;x<w;x++){sum+=mask[y*w+x];out[(y+1)*(w+1)+x+1]=out[y*(w+1)+x+1]+sum;}
  }
  return out;
}
function area(sum,stride,x,y,right,bottom) {
  return sum[bottom*stride+right]-sum[bottom*stride+x]-sum[y*stride+right]+sum[y*stride+x];
}
function dilate(mask,w,h,r) {
  const sum=integral(mask,w,h),out=new Uint8Array(mask.length);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    out[y*w+x]=area(sum,w+1,Math.max(0,x-r),Math.max(0,y-r),Math.min(w,x+r+1),Math.min(h,y+r+1))?1:0;
  }
  return out;
}

function featurePoints(data,w,h,frame,mask,xr,yr) {
  const step=Math.max(2,Math.ceil(Math.max(w,h)/470)),points=[];
  const left=Math.max(3,xr[0],Math.floor(frame.x-frame.w)),right=Math.min(w-3,xr[1],frame.x+2*frame.w);
  const top=Math.max(3,yr[0],Math.floor(frame.y-frame.h*.40)),bottom=Math.min(h-3,yr[1],frame.y+1.40*frame.h);
  for(let y=top;y<bottom;y+=step) for(let x=left;x<right;x+=step) {
    const k=y*w+x,i=4*k;
    if(mask[k] || Math.max(difference(data,i,i+8),difference(data,i,i+8*w),difference(data,i,i-8),difference(data,i,i-8*w))<27) continue;
    points.push(k);
  }
  const stride=Math.max(1,Math.floor(points.length/2400));
  return points.filter((_,i)=>i%stride===0);
}

function period(data,w,h,points,mask,length,vertical,bounds) {
  const around=Math.round(length), step=vertical?w:1, max=vertical?h:w;
  const radius=Math.min(85,Math.max(4,Math.ceil(.085*length)));
  const scores=[];
  for(let shift=Math.max(4,around-radius);shift<=Math.min(max-5,around+radius);shift++) {
    let count=0,good=0,sum=0;
    for(const p of points) {
      const axis=vertical?Math.floor(p/w):p%w;
      let best=Infinity;
      for(const delta of [-shift,shift]) {
        const q=p+delta*step;
        if(axis+delta>=bounds[0] && axis+delta<bounds[1] && !mask[q]) best=Math.min(best,difference(data,p*4,q*4));
      }
      if(best===Infinity)continue;
      sum+=Math.min(75,best);good+=best<35;count++;
    }
    scores.push({shift,cost:sum/Math.max(1,count),good:good/Math.max(1,count),count});
  }
  const best=scores.reduce((a,b)=>a.cost<b.cost?a:b,{cost:Infinity});
  const others=scores.filter(s=>Math.abs(s.shift-best.shift)>=radius*.60);
  const contrast=others.reduce((a,s)=>a+s.cost,0)/Math.max(1,others.length)-best.cost;
  if(!best.shift || best.count<32 || best.good<.57 || best.cost>28 || contrast<5) return null;
  const i=scores.indexOf(best), a=scores[i-1]?.cost, b=scores[i+1]?.cost;
  let offset=0;
  if(Number.isFinite(a+b) && a+b-2*best.cost>.1) offset=Math.max(-.5,Math.min(.5,(a-b)/(2*(a+b-2*best.cost))));
  return best.shift+offset;
}

function groundColor(data,w,f) {
  const bins=new Uint32Array(32768);let most=0,color=[0,0,0];
  for(let y=Math.ceil(f.y+3);y<f.y+f.h-3;y+=4) for(let x=Math.ceil(f.x+3);x<f.x+f.w-3;x+=4) {
    const k=4*(y*w+x),r=data[k],g=data[k+1],b=data[k+2],key=(r>>3)*1024+(g>>3)*32+(b>>3);
    if(++bins[key]>most){most=bins[key];color=[r,g,b];}
  }
  return color;
}
function fromGround(data,i,c){return Math.max(Math.abs(data[i]-c[0]),Math.abs(data[i+1]-c[1]),Math.abs(data[i+2]-c[2]));}

// Extend the sample area from the dimension box only through rows/columns that repeat.
// This keeps a paper header, swatches and supplier details out of the pool of source pixels.
function fabricRange(data,w,h,frame,repeat,vertical,mask,bg) {
  const size=vertical?h:w, other=vertical?w:h, stride=vertical?w:1, pn=Math.round(repeat);
  const lo=Math.max(0,Math.floor(vertical?frame.y:frame.x)), hi=Math.min(size-1,Math.ceil(vertical?frame.y+frame.h:frame.x+frame.w));
  const window=Math.max(5,Math.round(repeat*.045));
  const ends=[];
  for(const dir of [-1,1]) {
    let boundary=dir<0?lo:hi, badStart=-1, misses=0;
    for(let i=boundary+dir;i>=0&&i<size;i+=dir) {
      const ref=i-dir*pn;
      let good=0,n=0;
      const across0=vertical?0:Math.max(0,Math.round(frame.y)),across1=vertical?other:Math.min(other,Math.round(frame.y+frame.h));
      if(ref>=0&&ref<size) for(let v=across0;v<across1;v+=3) {
        const k=vertical?i*w+v:v*w+i, q=k-dir*pn*stride;
        if(mask[k]||mask[q]||Math.max(fromGround(data,k*4,bg),fromGround(data,q*4,bg))<24)continue;
        good+=difference(data,k*4,q*4)<46;n++;
      }
      if(n>=3 && good/n<.46) {
        if(!misses)badStart=i;misses++;
        if(misses>=window){boundary=badStart-dir;break;}
      }else misses=0;
      boundary=i;
    }
    ends.push(boundary);
  }
  return [ends[0],ends[1]+1];
}
function positions(start,end,step) {
  const values=[];for(let i=start;i<end;i+=step)values.push(i);
  values.push(end);return values;
}
function chooseOrigin(mask,w,h,xRange,yRange,tileW,tileH,frame) {
  const sum=integral(mask,w,h);
  const xs=positions(xRange[0],xRange[1]-tileW,Math.max(3,Math.round(tileW/32)));
  const ys=positions(yRange[0],yRange[1]-tileH,Math.max(3,Math.round(tileH/32)));
  let best=Infinity, origin;
  for(const y of ys) for(const x of xs) {
    const ink=area(sum,w+1,x,y,x+tileW,y+tileH);
    const dist=Math.abs(x-frame.x)/tileW+Math.abs(y-frame.y)/tileH;
    const cost=ink+dist*.05;
    if(cost<best){best=cost;origin=[x,y];}
  }
  return origin;
}

function gather(data,mask,w,h,origin,xRange,yRange,periodX,periodY) {
  const tw=Math.round(periodX),th=Math.round(periodY),rgba=new Uint8ClampedArray(tw*th*4),missing=new Uint8Array(tw*th);
  // Nearest equivalent full repeat first, including a copy across either side of the marked box.
  const offsets=[];
  for(let dy=Math.floor((yRange[0]-origin[1]-th)/periodY);dy<=Math.ceil((yRange[1]-origin[1])/periodY);dy++) {
    for(let dx=Math.floor((xRange[0]-origin[0]-tw)/periodX);dx<=Math.ceil((xRange[1]-origin[0])/periodX);dx++) {
      offsets.push([Math.round(dx*periodX),Math.round(dy*periodY),Math.abs(dx)+Math.abs(dy)]);
    }
  }
  offsets.sort((a,b)=>a[2]-b[2]);
  let holes=0;const donors=new Int32Array(5);
  for(let y=0;y<th;y++)for(let x=0;x<tw;x++) {
    const dest=y*tw+x, baseX=origin[0]+x,baseY=origin[1]+y;
    let donor=-1,count=0;
    for(const [dx,dy] of offsets) {
      const xx=baseX+dx,yy=baseY+dy;
      if(xx<xRange[0] || xx>=xRange[1] || yy<yRange[0] || yy>=yRange[1]) continue;
      const k=yy*w+xx;
      if(mask[k])continue;
      // Prefer two agreeing copies to a one-off note or mark drawn in a different ink.
      for(let j=0;j<count;j++)if(difference(data,k*4,donors[j]*4)<20){donor=donors[j];break;}
      if(donor>=0)break;
      donors[count++]=k;
      if(count===donors.length)break;
    }
    if(donor<0 && count)donor=donors[0];
    if(donor>=0){const a=donor*4,b=dest*4;rgba[b]=data[a];rgba[b+1]=data[a+1];rgba[b+2]=data[a+2];}
    else {missing[dest]=1;holes++;}
    rgba[dest*4+3]=255;
  }
  return {rgba,missing,holes,tw,th};
}

// Recover a small fully occluded patch only if another motif on the fabric has a matching border.
// Work with actual sampled pixels. If there is no suitable donor, ask for a clean repeat.
function bridgeSolidAreas(tile) {
  const {rgba,missing,tw,th}=tile;
  const limit=Math.max(4,Math.round(Math.min(tw,th)*.025));
  for(let y=0;y<th;y++)for(let x=0;x<tw;x++){
    const k=y*tw+x;
    if(!missing[k])continue;
    for(const step of [1,tw]){
      const room=step===1?x:y,last=step===1?tw-1-x:th-1-y;
      let a=1,b=1;
      while(a<=Math.min(limit,room)&&missing[k-a*step])a++;
      while(b<=Math.min(limit,last)&&missing[k+b*step])b++;
      if(a>Math.min(limit,room)||b>Math.min(limit,last))continue;
      const l=(k-a*step)*4,r=(k+b*step)*4;
      if(difference(rgba,l,r)>8)continue;
      // The same flat colour continues on both sides of this short missing strip.
      for(let c=0;c<3;c++)rgba[k*4+c]=Math.round((rgba[l+c]*b+rgba[r+c]*a)/(a+b));
      missing[k]=2;tile.holes--;break;
    }
  }
  for(let i=0;i<missing.length;i++)if(missing[i]===2)missing[i]=0;
}


function repairHoles(tile) {
  const {rgba,missing,holes,tw,th}=tile;
  if(!holes)return true;
  if(holes>tw*th*.025)return false;
  const queue=new Int32Array(holes), seen=new Uint8Array(tw*th);
  for(let p=0;p<missing.length;p++) {
    if(!missing[p]||seen[p])continue;
    let count=1,x0=tw,x1=0,y0=th,y1=0;seen[p]=1;queue[0]=p;
    for(let i=0;i<count;i++) {
      const k=queue[i],x=k%tw,y=Math.floor(k/tw);
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
      for(const q of [x>0?k-1:-1,x+1<tw?k+1:-1,k-tw,k+tw])if(q>=0&&q<missing.length&&missing[q]&&!seen[q]){
        seen[q]=1;queue[count++]=q;
      }
    }
    if(count<=4) {
      // A subpixel JPEG edge can leave a few isolated samples. Use its clean immediate neighbours.
      const filled=[];
      for(let i=0;i<count;i++){
        const k=queue[i],x=k%tw,y=Math.floor(k/tw),neighbors=[];
        for(let yy=Math.max(0,y-2);yy<=Math.min(th-1,y+2);yy++)for(let xx=Math.max(0,x-2);xx<=Math.min(tw-1,x+2);xx++){
          const q=yy*tw+xx;if(!missing[q])neighbors.push(q);
        }
        if(!neighbors.length)return false;
        const best=neighbors.reduce((best,q)=>{
          const error=neighbors.reduce((sum,j)=>sum+difference(rgba,q*4,j*4),0);
          return error<best.error?{q,error}:best;
        },{error:Infinity});
        filled.push(best.q);
      }
      for(let i=0;i<count;i++){const k=queue[i],q=filled[i];rgba.set(rgba.subarray(4*q,4*q+3),4*k);missing[k]=0;}
      continue;
    }
    const ring=[];const size=Math.max(x1-x0+1,y1-y0+1);
    if(size>Math.min(tw,th)*.22)return false;
    const pad=Math.max(3,Math.min(8,Math.round(size*.4)));
    for(let y=Math.max(0,y0-pad);y<=Math.min(th-1,y1+pad);y+=Math.max(1,Math.floor((y1-y0+2*pad)/7)))
      for(let x=Math.max(0,x0-pad);x<=Math.min(tw-1,x1+pad);x+=Math.max(1,Math.floor((x1-x0+2*pad)/7))) {
        const k=y*tw+x;if(!missing[k])ring.push(k);
      }
    if(ring.length<4)return false;
    const stride=Math.max(1,Math.floor(Math.max(tw,th)/240));let best=Infinity,bx=0,by=0;
    function test(dx,dy) {
      const offset=dy*tw+dx;let err=0;
      for(const k of ring) {
        const q=k+offset;
        if(missing[q])return;
        err+=difference(rgba,k*4,q*4);if(err>=best*ring.length)return;
      }
      if(err/ring.length>=best)return;
      for(let k=0;k<count;k++)if(missing[queue[k]+offset])return;
      best=err/ring.length;bx=dx;by=dy;
    }
    const l=pad-x0,r=tw-1-pad-x1,t=pad-y0,b=th-1-pad-y1;
    for(let dy=t;dy<=b&&best>0;dy+=stride)for(let dx=l;dx<=r&&best>0;dx+=stride)test(dx,dy);
    const cx=bx,cy=by;
    for(let dy=Math.max(t,cy-stride);dy<=Math.min(b,cy+stride)&&best>0;dy++)
      for(let dx=Math.max(l,cx-stride);dx<=Math.min(r,cx+stride)&&best>0;dx++)test(dx,dy);
    if(best>(count<=36 && size<=12?35:19))return false;
    for(let i=0;i<count;i++) {
      const k=queue[i],q=k+by*tw+bx;rgba.set(rgba.subarray(q*4,q*4+3),k*4);missing[k]=0;
    }
  }
  return true;
}

function annotationAreas(w,h,frames,labels) {
  const grid=new Uint8Array(w*h);
  function fill(x0,y0,x1,y1) {
    const l=Math.max(0,Math.floor(x0)),r=Math.min(w,Math.ceil(x1));
    for(let y=Math.max(0,Math.floor(y0));y<Math.min(h,Math.ceil(y1));y++)grid.fill(1,y*w+l,y*w+r);
  }
  for(const f of frames) {
    const d=Math.max(4,f.stroke+3),x=f.x+f.w,y=f.y+f.h;
    fill(f.x-d,f.y-d,x+d,f.y+d);fill(f.x-d,y-d,x+d,y+d);
    fill(f.x-d,f.y-d,f.x+d,y+d);fill(x-d,f.y-d,x+d,y+d);
  }
  for(const label of labels)if(label)fill(label.x-3,label.y-3,label.x+label.w+3,label.y+label.h+3);
  return grid;
}

function protectPrintedInk(data,mask,areas,w,h,xr,yr,px,py) {
  const shifts=[[Math.round(px),0],[-Math.round(px),0],[0,Math.round(py)],[0,-Math.round(py)]];
  for(let y=yr[0]+2;y<yr[1]-2;y++)for(let x=xr[0]+2;x<xr[1]-2;x++){
    const k=y*w+x;
    if(!mask[k]||areas[k])continue;
    for(const [dx,dy] of shifts){
      const xx=x+dx,yy=y+dy,q=yy*w+xx;
      if(xx<xr[0]+2||xx>=xr[1]-2||yy<yr[0]+2||yy>=yr[1]-2||areas[q])continue;
      let matches=true;
      for(const delta of [0,-2,2,-2*w,2*w]){
        if(difference(data,4*(k+delta),4*(q+delta))>17){matches=false;break;}
      }
      if(matches){mask[k]=0;break;}
    }
  }
}


// If no neighbouring copy can restore the artwork, keep the measured scale.
// Use the inside of the border, extending its edge pixels into the narrow rim.
// A repaired preview is never reported as a verified seamless repeat.
export function previewInsideFrame(data, width, height, frame, frames) {
  const w = Math.round(frame.w), h = Math.round(frame.h);
  const left = Math.round(frame.x), top = Math.round(frame.y);
  const inset = Math.min(Math.max(5, frame.stroke + 2), Math.floor(Math.min(w,h) / 5));
  const pixels = new Uint8ClampedArray(w * h * 4);
  const nested = frames.filter(box => box.x > frame.x && box.y > frame.y &&
    box.x + box.w < frame.x + frame.w && box.y + box.h < frame.y + frame.h);
  const ink = nested.length ? inkMask(data, frame.ink, 45) : null;
  const areas = nested.length ? annotationAreas(width, height, nested, []) : null;
  // Smaller motif dimensions can sit outside their own box. Limit any
  // inpainting to nearby ink of the frame colour, never a whole motif.
  for (const box of nested) {
    const pad = Math.ceil(Math.min(box.w, box.h) * .36);
    const x0 = Math.max(0, Math.floor(box.x) - pad);
    const x1 = Math.min(width, Math.ceil(box.x + box.w) + pad);
    const y0 = Math.max(0, Math.floor(box.y) - pad);
    const y1 = Math.min(height, Math.ceil(box.y + box.h) + pad);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        if (x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) {
          areas[y * width + x] = 1;
        }
      }
    }
  }
  const masked = nested.length ? new Uint8Array(w * h) : null;
  for (let y = 0; y < h; y++) {
    const sy = top + Math.max(inset, Math.min(h - 1 - inset, y));
    for (let x = 0; x < w; x++) {
      const sx = left + Math.max(inset, Math.min(w - 1 - inset, x));
      const src = sy * width + sx;
      const dst = y * w + x;
      pixels.set(data.subarray(4 * src, 4 * src + 4), 4 * dst);
      if (masked) masked[dst] = areas[src] && ink[src];
    }
  }
  // Fill thin strokes from the nearest unmarked pixel inside the selection.
  if (masked?.includes(1)) {
    const missing = dilate(masked, w, h, 1);
    const queue = new Int32Array(w * h);
    let count = 0;
    for (let k = 0; k < missing.length; k++) if (!missing[k]) queue[count++] = k;
    for (let i = 0; i < count; i++) {
      const k = queue[i], x = k % w;
      for (const q of [x ? k - 1 : -1, x + 1 < w ? k + 1 : -1, k - w, k + w]) {
        if (!missing[q]) continue;
        pixels.set(pixels.subarray(k * 4, k * 4 + 4), q * 4);
        missing[q] = 0;
        queue[count++] = q;
      }
    }
  }
  return { pixels, width: w, height: h, period: [frame.w, frame.h] };
}

export function extractRepeat(data,w,h,frame,frames=[frame],labels=[]) {
  const areas=annotationAreas(w,h,frames,labels);
  const raw=inkMask(data,frame.ink,34);
  const chroma=chromaMask(data,frame.ink);
  const blueContrast=frame.ink[2]-Math.max(frame.ink[0],frame.ink[1]);
  if(chroma && blueContrast>55) {
    // At a measured line or label, also remove its faded JPEG edges. Elsewhere
    // require stronger chroma so printed navy plaid survives across all copies.
    for(let k=0;k<raw.length;k++) {
      const i=k*4;
      if(chroma[k] && (areas[k] || data[i+2]-Math.max(data[i],data[i+1])>blueContrast*.58)) raw[k]=1;
    }
  }
  const mask=dilate(raw,w,h,Math.max(2,Math.round(Math.min(w,h)/450)));
  const bg=groundColor(data,w,frame);
  function measure(avoid) {
    const fx=fabricRange(data,w,h,frame,frame.w,false,avoid,bg),fy=fabricRange(data,w,h,frame,frame.h,true,avoid,bg);
    const points=featurePoints(data,w,h,frame,avoid,fx,fy);
    return [period(data,w,h,points,avoid,frame.w,false,fx),period(data,w,h,points,avoid,frame.h,true,fy)];
  }
  let [px,py]=measure(mask),avoid=mask;
  if(!px||!py){avoid=areas;[px,py]=measure(avoid);}
  if(!px||!py)return null;
  const xr=fabricRange(data,w,h,frame,px,false,avoid,bg),yr=fabricRange(data,w,h,frame,py,true,avoid,bg);
  // The first pixels touching the paper margin can be blended with its colour during JPEG resampling.
  for (const [range, extent, repeat] of [[xr,w,px],[yr,h,py]]) {
    const start = range[0] + (range[0] > 0 ? 2 : 0);
    const end = range[1] - (range[1] < extent ? 2 : 0);
    if (end - start >= Math.round(repeat)) { range[0] = start; range[1] = end; }
  }
  protectPrintedInk(data,mask,areas,w,h,xr,yr,px,py);
  const tw=Math.round(px),th=Math.round(py);
  if(xr[1]-xr[0]<tw||yr[1]-yr[0]<th)return null;
  const origin=chooseOrigin(mask,w,h,xr,yr,tw,th,frame);
  const tile=gather(data,mask,w,h,origin,xr,yr,px,py);
  if(tile.holes)bridgeSolidAreas(tile);
  if(!repairHoles(tile))return null;
  return {pixels:tile.rgba, width:tw,height:th,period:[px,py]};
}

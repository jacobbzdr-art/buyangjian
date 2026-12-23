import {detectFrames, enhancedFrames} from './sheet-frame.js?v=3';
import {readFrameLabels} from './sheet-text.js?v=4';
import {extractRepeat, previewInsideFrame} from './sheet-tile.js?v=4';

self.onmessage = ({data:{pixels,width,height,bank}}) => {
  try {
    let frames = detectFrames(pixels,width,height);
    const extra=enhancedFrames(pixels,width,height).filter(f=>!frames.some(b=>Math.abs(b.x-f.x)+Math.abs(b.y-f.y)+Math.abs(b.w-f.w)+Math.abs(b.h-f.h)<12));
    frames=frames.concat(extra).sort((a,b)=>b.w*b.h-a.w*a.h);
    for (const frame of frames.slice(0, 4)) {
      // An enclosing dimension box takes precedence over a box around a single motif.
      if (frames.some(b => b!==frame && b.x<frame.x && b.y<frame.y &&
        b.x+b.w>frame.x+frame.w && b.y+b.h>frame.y+frame.h)) continue;
      const labels = readFrameLabels(pixels,width,height,frame,bank);
      if (!labels.some(Boolean)) continue;
      const box = [frame.x/width,frame.y/height,frame.w/width,frame.h/height];
      const values = labels.map(label => label?.value ?? null);
      const clean = extractRepeat(pixels,width,height,frame,frames,labels);
      const tile = clean || previewInsideFrame(pixels,width,height,frame,frames);
      const [w,h] = values;
      const suggestedHeight = w ? Math.round(w*tile.period[1]/tile.period[0]*100)/100 : null;
      let kind = 'ready';
      if (!w || !h) kind = 'missing';
      else if (Math.abs(Math.log((h/w)/(tile.period[1]/tile.period[0]))) > .10) kind = 'conflict';
      else if (labels.some(label => label.cost>.34 || label.worst>.54 || label.margin<.048)) kind = 'confirm';
      const result = {kind,box,values,suggestedHeight,approximate:!clean,width:tile.width,height:tile.height,pixels:tile.pixels};
      self.postMessage(result,[tile.pixels.buffer]);
      return;
    }
    self.postMessage(null);
  } catch {
    self.postMessage({kind:'unavailable'});
  }
};

import {analyzeSpacing, renderSpacing} from './spacing-engine.js';

let plan;
self.onmessage = ({data}) => {
  try {
    if (data.type === 'prepare') {
      plan = analyzeSpacing(data.bitmap, {fromSheet:data.fromSheet});
      self.postMessage(plan ? {type:'ready',minPercent:plan.minPercent,maxPercent:plan.maxPercent} : {type:'unsupported'});
    } else if (data.type === 'render' && plan) {
      const spacing = 100 * Math.sqrt(100 / data.density);
      const bitmap = renderSpacing(plan, spacing);
      self.postMessage({type:'rendered',density:data.density,bitmap},[bitmap.data.buffer]);
    }
  } catch {
    self.postMessage({type:'error'});
  }
};

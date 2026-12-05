import {makeGlyphBank} from './sheet-text.js?v=3';

let glyphBank;

export async function analyzeSheet(image, signal) {
  if (signal.aborted) throw new DOMException('已切换花稿', 'AbortError');
  const scale = Math.min(1, 1720/Math.max(image.naturalWidth,image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1,Math.round(image.naturalWidth*scale));
  canvas.height = Math.max(1,Math.round(image.naturalHeight*scale));
  const context = canvas.getContext('2d',{willReadFrequently:true});
  context.fillStyle = '#fff';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image,0,0,canvas.width,canvas.height);
  const {width,height,data:pixels} = context.getImageData(0,0,canvas.width,canvas.height);
  glyphBank ||= makeGlyphBank(document.createElement('canvas'));
  const result = await new Promise((resolve,reject) => {
    const worker = new Worker(new URL('./sheet-worker.js?v=3',document.baseURI),{type:'module'});
    function finish(callback,value) {
      clearTimeout(timeout);
      signal.removeEventListener('abort',abort);
      worker.terminate();
      callback(value);
    }
    const abort = () => finish(reject,new DOMException('已切换花稿','AbortError'));
    const timeout = setTimeout(() => finish(resolve,{kind:'unavailable'}),18000);
    signal.addEventListener('abort',abort,{once:true});
    worker.onmessage = ({data}) => finish(resolve,data);
    worker.onerror = () => finish(resolve,{kind:'unavailable'});
    worker.postMessage({width,height,pixels,bank:glyphBank},[pixels.buffer]);
  });
  if (!result || result.kind==='unavailable') return result;
  const [x,y,w,h] = result.box;
  result.box = [Math.round(x*image.naturalWidth),Math.round(y*image.naturalHeight),
    Math.round(w*image.naturalWidth),Math.round(h*image.naturalHeight)];
  if (result.pixels) {
    canvas.width = result.width; canvas.height = result.height;
    context.putImageData(new ImageData(result.pixels,result.width,result.height),0,0);
    delete result.pixels;
    const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
    if (!blob) throw new Error('无法创建花回图片');
    const url = URL.createObjectURL(blob);
    const tile = new Image();
    try {
      tile.src = url; await tile.decode();
      if (signal.aborted) throw new DOMException('已切换花稿','AbortError');
      result.tile = tile; result.tileURL = url;
    } catch (error) {
      URL.revokeObjectURL(url); throw error;
    }
  }
  return result;
}

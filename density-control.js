// Motif spacing operates on a copy of the clean, calibrated repeat. The original
// image stays available for exact reset, crop review and physical calibration.
export function placeDensityControl() {
  // Keep the robe and the control in view together on narrow screens.
  const section = document.querySelector('.motif-density');
  const mobile = window.matchMedia('(max-width:680px)');
  function placeControl() {
    if (mobile.matches) document.getElementById('stage').after(section);
    else document.getElementById('fabricProof').before(section);
  }
  placeControl();
  mobile.addEventListener('change', placeControl);
}

export function createDensityControl(onTextureChange, isActive = () => true) {
  const input = document.getElementById('density');
  const output = document.getElementById('densityValue');
  const reset = document.getElementById('densityReset');
  const hint = document.getElementById('densityHint');
  const canvas = document.createElement('canvas');
  let source = null, worker = null, phase = 'empty', errorText = '';
  let requested = 100, displayed = 100, computing = false, printed = true;
  let baseWidth = 1, baseHeight = 1, cm = [40, 21.3], known = true;
  let min = 50, max = 200;
  const waiting = [];

  function effectiveRepeat(pair = cm) {
    if (displayed === 100) return pair;
    return [pair[0] * canvas.width / baseWidth, pair[1] * canvas.height / baseHeight];
  }
  function controls() {
    if (!isActive()) return;
    input.min = min;
    input.max = max;
    input.value = requested;
    input.disabled = phase !== 'ready' || !printed;
    reset.disabled = requested === 100 && displayed === 100;
    output.textContent = requested === 100 ? '100% · 原稿' : requested + '%';
    input.setAttribute('aria-valuetext', output.textContent);
    if (!printed) hint.textContent = '切换到印花模式可调节排列。';
    else if (phase === 'loading') hint.textContent = '正在分离花纹与底色…';
    else if (phase === 'empty') hint.textContent = '请先选取一个完整花回。';
    else if (phase === 'unavailable') hint.textContent = errorText;
    else if (displayed !== requested) hint.textContent = '正在更新排列…';
    else if (displayed === 100) hint.textContent = '向左调疏，向右调密。单个图案保持原大小。';
    else {
      const dimensions = effectiveRepeat().map(n => Number(n.toFixed(2))).join(' × ');
      hint.textContent = (known ? '当前花回 ' : '估算花回 ') + dimensions + ' 厘米。单个图案保持原大小。';
    }
  }
  function resolveWaiting() {
    if (displayed === requested) waiting.splice(0).forEach(resolve => resolve());
  }
  function stop() {
    worker?.terminate();
    worker = null;
    computing = false;
  }
  function unavailable(reason) {
    stop();
    phase = 'unavailable';
    errorText = reason;
    const changed = displayed !== 100;
    requested = displayed = 100;
    if (changed) onTextureChange();
    controls();
    resolveWaiting();
  }
  function pump() {
    if (phase !== 'ready' || !worker || computing || requested === displayed) return;
    computing = true;
    worker.postMessage({type:'render', density:requested});
  }
  function select(n) {
    if (phase !== 'ready') return;
    requested = Math.max(min, Math.min(max, n));
    if (requested === 100 && displayed !== 100) {
      displayed = 100;
      onTextureChange();
    }
    controls();
    resolveWaiting();
    pump();
  }

  function prepare(image, fromSheet = false, initialPercent = 100) {
    stop();
    requested = displayed = 100;
    resolveWaiting();
    source = image;
    if (image) requested = initialPercent;
    phase = image ? 'loading' : 'empty';
    min = 50; max = 200;
    controls();
    if (!image) return;
    try {
      const factor = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
      baseWidth = Math.max(1, Math.round(image.naturalWidth * factor));
      baseHeight = Math.max(1, Math.round(image.naturalHeight * factor));
      canvas.width = baseWidth; canvas.height = baseHeight;
      const ctx = canvas.getContext('2d', {willReadFrequently:true});
      ctx.fillStyle = '#fff'; ctx.fillRect(0,0,baseWidth,baseHeight);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image,0,0,baseWidth,baseHeight);
      const bitmap = ctx.getImageData(0,0,baseWidth,baseHeight);
      const job = new Worker(new URL('./spacing-worker.js?v=1', document.baseURI), {type:'module'});
      worker = job;
      job.onmessage = ({data}) => {
        if (worker !== job) return;
        if (data.type === 'ready') {
          min = Math.max(50, Math.ceil(100 * (100 / data.maxPercent) ** 2));
          max = Math.min(200, Math.floor(100 * (100 / data.minPercent) ** 2));
          phase = 'ready';
          if (initialPercent !== 100) select(initialPercent);
        } else if (data.type === 'rendered') {
          computing = false;
          if (data.density === requested && requested !== 100) {
            canvas.width = data.bitmap.width; canvas.height = data.bitmap.height;
            ctx.putImageData(data.bitmap,0,0);
            displayed = requested;
            onTextureChange();
          }
        } else {
          unavailable(data.type === 'unsupported' ? '这张花稿无法可靠分离单个图案。可用纯色底、图案彼此分开的花回调密度。' : '密度预览暂时不可用，已恢复原稿。');
          return;
        }
        controls();
        resolveWaiting();
        pump();
      };
      job.onerror = () => { if (worker === job) unavailable('密度预览暂时不可用，已恢复原稿。'); };
      job.postMessage({type:'prepare',bitmap,fromSheet},[bitmap.data.buffer]);
    } catch {
      unavailable('当前浏览器无法调整图案密度。');
    }
  }
  return {
    prepare, effectiveRepeat, select,
    get requestedPercent() { return requested; },
    get source() { return source; },
    get adjustedArt() { return displayed === 100 ? null : canvas; },
    get percent() { return displayed; },
    setView(pair, isKnown, isPrinted) { cm=pair; known=isKnown; printed=isPrinted; controls(); },
    whenSettled() { return displayed === requested ? Promise.resolve() : new Promise(resolve => waiting.push(resolve)); }
  };
}

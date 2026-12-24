import { catalogue } from './catalogue.js';
import {createDensityControl, placeDensityControl} from './density-control.js';
import {estimateRepeat, readRepeatCm, validCm} from './fabric-scale.js';
import webModels from './web/models.json' with { type: 'json' };
const $=id=>document.getElementById(id);
const initialImage='./artwork/pastel-friends.webp';
const firstLook = $('firstLook');
let viewer, current = null, ready = false, seq = 0, artSeq = 0, view = 'front';
let pendingAnalysis = null;
let target = 'all', suitTarget = 'all';
placeDensityControl();

function newFabric(base) {
 const state = base ? {
   ...base,
   repeat: base.repeat.slice(),
   scaleKnown: base.scaleKnown.slice(),
   sheetInfo: base.sheetInfo && { ...base.sheetInfo }
 } : {
   printed: true, awaitingSize: false, activeArt: null, originalArt: null, artTitle: '', custom: false,
   objectURL: null, lastBox: null, repeat: [40,21.3], sheetInfo: null, color: '#ffffff',
   scaleKnown: [true,true], physicalRatio: 21.3 / 40, locked: true
 };
 state.density = createDensityControl(() => {
   if (state === fabric) scaleUI();
   if (visibleFabrics().includes(state)) apply().catch(error => msg(error.message));
 }, () => state === fabric);
 if (base?.density.source) {
   state.density.prepare(base.density.source, base.activeArt === base.sheetInfo?.tile, base.density.requestedPercent);
 }
 return state;
}
const fabrics = { all: newFabric(), top: null, inner: null, bottom: null };
let fabric = fabrics.all;
const picker = $('piecePicker');
const partButtons = [...picker.querySelectorAll('button')];
const colorSwatches = [
 ['白色','#ffffff'], ['奶油色','#f5e8cb'], ['浅粉','#eed0d9'], ['藕粉','#c9909e'], ['酒红','#8e223c'],
 ['浅灰','#d2d3d2'], ['雾蓝','#a5bfcb'], ['鼠尾草绿','#9eae98'], ['藏蓝','#142349'], ['黑色','#17191b']
];

function visibleFabrics() {
 if (target === 'all') return [fabrics.all];
 const layers = [fabrics.top, fabrics.bottom];
 if (viewer?.hasInner) layers.push(fabrics.inner);
 return layers;
}

function releaseUnused(url) {
 if (url && !Object.values(fabrics).some(item => item?.objectURL === url || item?.sheetInfo?.tileURL === url)) {
   URL.revokeObjectURL(url);
 }
}

function updateSwatches() {
 for (const button of partButtons) {
   const key = button.dataset.piece;
   press(button, target === key);
   const swatch = button.querySelector('span');
   if (!swatch) continue;
   const item = (target === 'all' ? fabrics.all : fabrics[key]) || fabrics.all;
   swatch.style.backgroundImage = item.printed && item.activeArt ? 'url("' + item.activeArt.src + '")' : 'none';
   swatch.style.backgroundColor = item.printed ? '#ffffff' : item.color;
 }
 $('fabricColor').value = fabric.color;
 $('colorCode').value = fabric.color.toUpperCase();
 for (const button of $('palette').children) {
   button.setAttribute('aria-pressed', String(button.dataset.color === fabric.color));
 }
}

function selectTarget(key) {
 picker.hidden = !viewer?.hasSeparates;
 const hasInner = viewer?.hasInner;
 picker.querySelector('[data-piece="inner"]').hidden = !hasInner;
 $('topLabel').textContent = hasInner ? '外套' : '上衣';
 if (key === 'inner' && !hasInner) key = 'top';
 if (key !== 'all' && !fabrics.top) {
   fabrics.top = newFabric(fabrics.all);
   fabrics.bottom = newFabric(fabrics.all);
 }
 if (key !== 'all' && hasInner && !fabrics.inner) {
   fabrics.inner = newFabric(fabrics.top);
 }
 if (target === key) {
   updatePieceLabels();
   return;
 }
 stopAnalysis();
 ++artSeq;
 if ($('cropdialog').open) $('cropdialog').close();
 target = key;
 fabric = fabrics[key];
 $('lock').checked = fabric.locked;
 msg('');
 artUI();
}

for (const button of partButtons) {
 button.addEventListener('click', () => {
   suitTarget = button.dataset.piece;
   selectTarget(suitTarget);
   apply().catch(error => msg(error.message));
 });
}
$('density').addEventListener('input', event => fabric.density.select(event.target.valueAsNumber));
$('densityReset').addEventListener('click', () => fabric.density.select(100));

function applyColor(value) {
 if (!/^#?[0-9a-f]{6}$/i.test(value)) return false;
 fabric.color = '#' + value.slice(-6).toLowerCase();
 updateSwatches();
 msg('');
 apply().catch(error => msg(error.message));
 return true;
}
for (const [name, color] of colorSwatches) {
 const button = document.createElement('button');
 button.type = 'button';
 button.title = name;
 button.setAttribute('aria-label', name);
 button.style.backgroundColor = color;
 button.dataset.color = color;
 button.addEventListener('click', () => applyColor(color));
 $('palette').append(button);
}
$('fabricColor').addEventListener('input', event => applyColor(event.target.value));
$('colorCode').addEventListener('input', event => {
 if (event.target.value.replace('#','').length === 6) applyColor(event.target.value);
});
$('colorCode').addEventListener('change', event => {
 if (!applyColor(event.target.value.trim())) {
   event.target.value = fabric.color.toUpperCase();
   msg('请填写六位色值，例如 #8E223C');
 }
});
$('colorCode').addEventListener('keydown', event => {
 if (event.key === 'Enter') event.target.blur();
});

function msg(str){$('notice').textContent=str;}
function status(str){$('load').textContent=str;$('load').hidden=!str;}
function press(el,yes){el.classList.toggle('active',yes);el.setAttribute('aria-pressed',String(yes));}
function fmt(n){return Number(n.toFixed(3)).toString();}
function imageOf(url){return new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('图片读取失败，请使用 PNG、JPG 或 WebP。'));im.src=url;});}
function drawDensityProof(dims, known) {
 const canvas = $('proofDensity');
 const tile = fabric.density.adjustedArt;
 canvas.hidden = !tile || !known;
 if (canvas.hidden || !$('fabricProof').open) return;
 const ctx = canvas.getContext('2d');
 const sx = canvas.width * dims[0] / (40 * tile.width);
 const sy = canvas.height * dims[1] / (40 * tile.height);
 ctx.setTransform(sx,0,0,sy,0,0);
 ctx.fillStyle = ctx.createPattern(tile,'repeat');
 ctx.fillRect(0,0,canvas.width / sx,canvas.height / sy);
}
$('fabricProof').addEventListener('toggle', () => drawDensityProof(fabric.density.effectiveRepeat(fabric.repeat), fabric.scaleKnown.every(Boolean)));
function scaleUI() {
 const known = fabric.scaleKnown.every(Boolean);
 const approximate = fabric.sheetInfo?.approximate && fabric.sheetInfo.tile === fabric.activeArt;
 $('sizeState').textContent = known ? (fabric.sheetInfo?.autoApplied ? '自动识别' : '已设花回') : '尺寸待确认';
 if (known && approximate) $('sizeState').textContent = '框内预览';
 $('sizeState').classList.toggle('pending', !known);
 $('scaleHint').textContent = known
   ? '宽和高对应整组花纹重复一次的距离。'
   : '现在按估算尺寸显示。点「设置花回」，按花稿大框填写宽和高。';
 if (approximate) {
   $('scaleHint').textContent = (known ? '已按框内花纹铺花' : '花回尺寸为估算值') + '，边缘可能有接缝。点「设置花回」可调整。';
 }
 if (fabric.awaitingSize) $('scaleHint').textContent = '点「设置花回」确认尺寸，或直接填写宽高试花。';
 $('fabricProof').hidden = !fabric.printed || !known;
 const dims = fabric.density.effectiveRepeat(fabric.repeat);
 fabric.density.setView(fabric.repeat, known, fabric.printed);
 const proof = $('proofTile');
 proof.style.backgroundImage = fabric.activeArt ? 'url("' + fabric.activeArt.src + '")' : 'none';
 proof.style.backgroundSize = (100 * dims[0] / 40) + '% ' + (100 * dims[1] / 40) + '%';
 drawDensityProof(dims, known);
}

function updatePieceLabels() {
 const label = { all: '', top: $('topLabel').textContent, inner: '内搭', bottom: '裤子' };
 $('densityTitle').querySelector('label').textContent = label[target] + '图案密度';
 updateSwatches();
}

function artUI() {
 const editingPrint = fabric.printed || fabric.awaitingSize;
 $('solidSettings').hidden = editingPrint;
 $('printSettings').hidden = !editingPrint;
 $('density').closest('.motif-density').hidden = !fabric.printed;
 $('example').hidden = !editingPrint;
 updatePieceLabels();
 $('artName').textContent = fabric.artTitle;
 $('artName').title = fabric.artTitle;
 $('artInfo').textContent = (fabric.custom ? '本地花稿' : '示例花稿') +
   (fabric.activeArt ? ' · ' + fabric.activeArt.naturalWidth + ' × ' + fabric.activeArt.naturalHeight : '');
 $('swatch').style.backgroundImage = fabric.activeArt ? 'url("' + fabric.activeArt.src + '")' : 'none';
 $('w').value = fmt(fabric.repeat[0]);
 $('h').value = fmt(fabric.repeat[1]);
 press($('print'), editingPrint);
 press($('plain'), !editingPrint);
 scaleUI();
}
function chosenView(v){view=v;press($('front'),v==='front');press($('back'),v==='back');}
async function apply() {
 if (!viewer) return;
 const layers = visibleFabrics().map(item => ({
   image: item.printed ? item.density.adjustedArt || item.activeArt : null,
   repeat: item.density.effectiveRepeat(item.repeat),
   color: item.printed ? null : item.color,
   density: item.density.percent
 }));
 viewer.setFabrics(...layers);
}
function renderCards() {
 const wrap = $('models');
 for (const model of catalogue) {
   const button = document.createElement('button');
   button.type = 'button';
   button.className = 'modelcard';
   button.dataset.model = model.id;
   button.setAttribute('aria-pressed', 'false');
   const image = new Image();
   image.alt = '';
   image.fetchPriority = 'low';
   image.src = './thumbs/' + model.id + '.webp';
   const label = document.createElement('span');
   const name = document.createElement('strong');
   name.textContent = model.short || model.name;
   label.append(name);
   button.append(image, label);
   button.addEventListener('click', () => {
     choose(model);
     const stage = $('stage');
     if (stage.getBoundingClientRect().top < -20) {
       stage.scrollIntoView({ block: 'start' });
     }
   });
   wrap.append(button);
 }
}
async function choose(model, patternReady){
 if(current===model&&ready)return;
 const token=++seq;current=model;ready=false;$('save').disabled=true;status('正在打开'+model.name+'…');
 if (model !== catalogue[0]) firstLook.hidden = true;
 $('modelName').textContent=model.name;
 document.querySelectorAll('.modelcard').forEach(b=>{const on=b.dataset.model===model.id;b.classList.toggle('selected',on);b.setAttribute('aria-pressed',String(on));});
 if(!viewer)return;
 try{
  await viewer.loadModel('./models/' + model.id + '.glb', {
    id: model.id, innerPanels: model.innerPanels, ...webModels[model.id].original,
    onProgress(loaded, total) {
      if (token === seq) status('正在打开' + model.name + '… ' + Math.floor(loaded * 100 / total) + '%');
    }
  });
  if (token !== seq) return;
  await patternReady;
  if (token === seq) selectTarget(viewer.hasSeparates ? suitTarget : 'all');
  if (token !== seq) return;
  await apply();if(token!==seq)return;
  viewer.setView('front');chosenView('front');ready=true;$('save').disabled=false;firstLook.hidden=true;status('');
 }catch(e){if(token===seq){ready=false;status('模型打开失败，点击下方款式重试。');msg(e.message||'读取模型失败');}}
}
async function setArt(im, name, local, url = null, measured = null, detected = null) {
 if (local) firstLook.hidden = true;
 const oldTile = fabric.sheetInfo?.tileURL;
 const oldSource = fabric.objectURL;
 fabric.sheetInfo = detected;
 if (fabric.sheetInfo) fabric.sheetInfo.autoApplied = fabric.sheetInfo.kind === 'ready';
 fabric.originalArt = im;
 fabric.activeArt = detected ? (detected.tile || null) : im;
 fabric.artTitle = name;
 fabric.custom = local;
 fabric.lastBox = detected?.box?.slice() || null;
 fabric.objectURL = url;
 releaseUnused(oldTile);
 releaseUnused(oldSource);
 fabric.printed = !!fabric.activeArt && (!detected || !!measured);
 fabric.awaitingSize = !!detected && !measured;
 const supplied = local ? measured : [40, 21.3];
 const sizeImage = fabric.activeArt || im;
 fabric.repeat = supplied || estimateRepeat(sizeImage.naturalWidth, sizeImage.naturalHeight);
 fabric.scaleKnown = [!!supplied, !!supplied];
 fabric.physicalRatio = supplied ? fabric.repeat[1] / fabric.repeat[0] : sizeImage.naturalHeight / sizeImage.naturalWidth;
 $('lock').checked = fabric.locked = Math.abs(fabric.repeat[1] / fabric.repeat[0] - fabric.physicalRatio) < 1e-6;
 if ($('cropdialog').open) $('cropdialog').close();
 fabric.density.prepare(supplied ? fabric.activeArt : null, !!fabric.sheetInfo?.tile && fabric.activeArt === fabric.sheetInfo.tile);
 artUI();
 await apply();
}
function stopAnalysis() {
 pendingAnalysis?.abort();
 pendingAnalysis = null;
 $('drop').removeAttribute('aria-busy');
 $('crop').disabled = false;
 for (const button of partButtons) button.disabled = false;
}
async function upload(file) {
 if (!file) return;
 if (!(/image\/(png|jpeg|webp)/i.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name))) {
   msg('请选择 PNG、JPG 或 WebP 图片。');
   return;
 }
 stopAnalysis();
 const token = ++artSeq;
 const controller = new AbortController();
 pendingAnalysis = controller;
 const url = URL.createObjectURL(file);
 if ($('cropdialog').open) $('cropdialog').close();
 $('drop').setAttribute('aria-busy','true');
 $('crop').disabled = true;
 for (const button of partButtons) button.disabled = true;
 msg('正在识别花回和尺寸标注…');
 let result;
 try {
   const [im, named] = await Promise.all([imageOf(url), readRepeatCm(file)]);
   if (token !== artSeq) return;
   try {
     const {analyzeSheet} = await import('./sheet-import.js?v=4');
     result = await analyzeSheet(im, controller.signal);
   } catch (error) {
     if (controller.signal.aborted) return;
     result = {kind:'unavailable'};
   }
   if (token !== artSeq) return;
   const failed = result?.kind === 'unavailable';
   if (failed) result = null;
   const measured = result ? (result.kind === 'ready' ? result.values : null) : named;
   await setArt(im, file.name || '粘贴的花稿', true, url, measured, result);
   if (token !== artSeq) return;
   if (result?.kind === 'ready') msg((result.approximate ? '框内预览 · ' : '已自动去标注 · ') + measured.join(' × ') + ' 厘米');
   else if (measured) msg('已按 ' + measured.join(' × ') + ' 厘米试花');
   else {
     msg(failed ? '此浏览器暂时无法自动识别，可以手动设置。' : '');
     openCrop();
   }
 } catch (error) {
   if (token === artSeq) msg(error.message || '花稿读取失败');
 } finally {
   releaseUnused(url);
   releaseUnused(result?.tileURL);
   if (pendingAnalysis === controller) stopAnalysis();
 }
}
async function preset(){
 stopAnalysis();
 const token=++artSeq;try{const im=await imageOf(initialImage);if(token!==artSeq)return;await setArt(im,'四色小人',false);if(token===artSeq)msg('');}catch(e){msg(e.message);}
}
function mode(on) {
 if (pendingAnalysis) { stopAnalysis(); ++artSeq; }
 if (on && fabric.awaitingSize) { openCrop(); return; }
 fabric.awaitingSize = false;
 fabric.printed = on;
 if (!on) firstLook.hidden = true;
 msg('');
 artUI();
 apply().catch(error => msg(error.message));
}
function changeDim(index, onBlur) {
 const el = $(index === 0 ? 'w' : 'h');
 const n = el.valueAsNumber;
 if (!validCm(n)) {
   if (onBlur) { el.value = fmt(fabric.repeat[index]); msg('可填写 0.5 至 300 厘米'); }
   return;
 }
 const dims = fabric.repeat.slice();
 dims[index] = n;
 if ($('lock').checked) {
   dims[1 - index] = index === 0 ? n * fabric.physicalRatio : n / fabric.physicalRatio;
   if (!validCm(dims[1 - index])) {
     if (onBlur) { el.value = fmt(fabric.repeat[index]); msg('关联尺寸超出范围，可取消比例锁定'); }
     return;
   }
   $(index === 0 ? 'h' : 'w').value = fmt(dims[1 - index]);
 }
 // Tabbing through an estimated value does not confirm its physical size.
 if (!onBlur) {
   if (fabric.sheetInfo) fabric.sheetInfo.autoApplied = false;
   fabric.scaleKnown[index] = true;
   if ($('lock').checked) fabric.scaleKnown = [true, true];
 }
 fabric.repeat = dims;
 if (fabric.awaitingSize && fabric.scaleKnown.every(Boolean) && fabric.activeArt) {
   fabric.awaitingSize = false;
   fabric.printed = true;
   artUI();
 }
 if (fabric.activeArt && !fabric.density.source && fabric.scaleKnown.every(Boolean)) fabric.density.prepare(fabric.activeArt, !!fabric.sheetInfo?.tile && fabric.activeArt === fabric.sheetInfo.tile);
 apply().catch(error => msg(error.message));
 if (onBlur) el.value = fmt(n);
 scaleUI();
 msg('');
}
const drop=$('drop');
drop.onclick=()=>$('file').click();drop.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('file').click();}};
$('file').onchange=e=>{const f=e.target.files[0];e.target.value='';upload(f);};
for(const kind of ['dragover','dragenter'])drop.addEventListener(kind,e=>{e.preventDefault();drop.classList.add('drag');});
drop.ondragleave=()=>drop.classList.remove('drag');
document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
document.addEventListener('drop',e=>{if(e.dataTransfer.files.length){e.preventDefault();drop.classList.remove('drag');upload(e.dataTransfer.files[0]);}});
document.addEventListener('paste',e=>{const item=Array.from(e.clipboardData?.items||[]).find(x=>x.type.startsWith('image/'));if(item){e.preventDefault();upload(item.getAsFile());}});
for(const [key,i] of [['w',0],['h',1]]){$(key).oninput=()=>changeDim(i,false);$(key).onblur=()=>changeDim(i,true);}
$('lock').onchange = () => {
 fabric.locked = $('lock').checked;
 if (fabric.locked) fabric.physicalRatio = fabric.repeat[1] / fabric.repeat[0];
};
$('print').onclick=()=>mode(true);$('plain').onclick=()=>mode(false);$('example').onclick=preset;
for(const side of ['front','back'])$(side).onclick=()=>{if(ready){viewer.setView(side);chosenView(side);}};
$('reset').onclick=()=>{if(ready){viewer.resetView();chosenView('front');}};
$('robe').addEventListener('robe-view',e=>chosenView(e.detail.view==='orbit'?'free':e.detail.view));
function fabricName(item, length = 26) {
 if (!item.printed) return '素色' + item.color;
 const suffix = item.density.percent === 100 ? '' : '-密度' + item.density.percent + '%';
 return Array.from(item.artTitle).slice(0, length).join('') + suffix;
}
function exportFabricName() {
 const [upper, lower, inner] = visibleFabrics();
 if (!lower) return fabricName(upper);
 if (!inner) return '上衣' + fabricName(upper) + '-裤子' + fabricName(lower);
 return '外套' + fabricName(upper, 12) + '-内搭' + fabricName(inner, 12) + '-裤子' + fabricName(lower, 12);
}
$('save').onclick = async () => {
 if (!ready) return;
 try {
   const layers = visibleFabrics();
   await Promise.all(layers.map(item => item.density.whenSettled()));
   if (!ready) return;
   const name = exportFabricName();
   const side = {front:'正面',back:'背面',free:'旋转视图'}[view];
   const link = document.createElement('a');
   link.download = current.name + '-' + name + '-' + side + '.png';
   link.href = viewer.png();
   link.click();
   msg('预览图已导出');
 } catch {
   msg('预览图导出失败，请重试。');
 }
};
const cv = $('cropview');
const cx = cv.getContext('2d');
const dialog = $('cropdialog');
const cropFields = [$('cropWidth'), $('cropHeight')];
let rect = null, drag = null, dragOrigin = null;
let editedCropSize = [false, false];

function fullBox() { return [0, 0, fabric.originalArt.naturalWidth, fabric.originalArt.naturalHeight]; }

function drawCrop() {
 if (!fabric.originalArt || !rect) return;
 const [, , iw, ih] = fullBox();
 const fit = Math.min(Math.min(innerWidth * .80, 560) / iw, Math.min(innerHeight * .38, 370) / ih);
 const width = Math.max(1, Math.round(iw * fit)), height = Math.max(1, Math.round(ih * fit));
 cv.style.width = width + 'px';
 cv.style.height = height + 'px';
 cv.width = width * 2;
 cv.height = height * 2;
 cx.drawImage(fabric.originalArt, 0, 0, cv.width, cv.height);
 const [x, y, w, h] = rect;
 const a = x * cv.width / iw, b = y * cv.height / ih, c = w * cv.width / iw, d = h * cv.height / ih;
 cx.fillStyle = '#102a20a0';
 cx.beginPath(); cx.rect(0, 0, cv.width, cv.height); cx.rect(a, b, c, d); cx.fill('evenodd');
 cx.strokeStyle = '#fff'; cx.lineWidth = 4; cx.strokeRect(a, b, c, d);
 cx.setLineDash([9, 6]); cx.lineWidth = 2; cx.strokeStyle = '#2d6246'; cx.strokeRect(a, b, c, d); cx.setLineDash([]);
 $('selection').textContent = w === iw && h === ih ? '整张图片' : w + ' × ' + h + ' 像素';
 const base = fabric.lastBox || fullBox();
 cropFields.forEach((input, i) => {
   if (editedCropSize[i]) return;
   const cm = fabric.repeat[i] * rect[i + 2] / base[i + 2];
   const detectedValue = isDetectedBox(rect) ? fabric.sheetInfo.values[i] : null;
   input.value = fabric.scaleKnown[i] && validCm(cm) ? fmt(cm) : detectedValue ?? '';
 });
 $('applycrop').disabled = w < 2 || h < 2;
 $('estimateCrop').disabled = $('applycrop').disabled;
 $('estimateCrop').hidden = fabric.scaleKnown.every(Boolean) || (isDetectedBox(rect) && !fabric.sheetInfo.approximate && !!fabric.sheetInfo.tile && fabric.sheetInfo.kind !== 'missing');
 reviewUI();
}

function isDetectedBox(box) {
 return Boolean(fabric.sheetInfo?.box && box?.every((value, i) => value === fabric.sheetInfo.box[i]));
}

function reviewUI() {
 const detected = isDetectedBox(rect);
 const pending = detected && !fabric.scaleKnown.every(Boolean);
 $('sheetReport').hidden = !fabric.sheetInfo;
 $('cropInstructions').hidden = detected;
 $('returnDetected').hidden = !fabric.sheetInfo?.box || detected;
 const suggestion = pending && fabric.sheetInfo.kind === 'conflict' && validCm(fabric.sheetInfo.suggestedHeight);
 $('useProportion').hidden = !suggestion;
 $('applycrop').textContent = pending && fabric.sheetInfo.kind === 'conflict' ? '用填写的尺寸' : '按实寸试花';
 if (!fabric.sheetInfo) return;
 let text;
 if (!detected) text = '已切换为手选。请选没有尺寸线和文字的完整花回。';
 else if (pending && fabric.sheetInfo.kind === 'conflict') {
   text = '原图标注 ' + fabric.sheetInfo.values.join(' × ') + ' 厘米，与图上花回的宽高比例不符。请按工艺单确认。';
 } else if (fabric.sheetInfo.approximate || !fabric.sheetInfo.tile) {
   text = pending && fabric.sheetInfo.kind === 'missing'
     ? '已选好花回框。补全宽高后可直接试花，也可以先看估算效果。'
     : '已选好花回框。确认宽高后可直接试花，或拖动重选。';
   text += ' 框边花纹可能有接缝。';
 } else if (pending && fabric.sheetInfo.kind === 'missing') text = '已取出花回，请补全未读清的厘米数。';
 else if (pending && fabric.sheetInfo.kind === 'confirm') text = '已取出花回，部分数字不够清楚。请对照原图确认尺寸。';
 else text = '已从相邻的重复花纹取出一个完整花回。';
 $('sheetMessage').textContent = text;
 const thumb=$('sheetThumb');
 thumb.hidden = !detected || !fabric.sheetInfo.tile;
 if (!thumb.hidden) thumb.src = fabric.sheetInfo.tileURL;
 if (suggestion) $('useProportion').textContent = '以宽 ' + fabric.sheetInfo.values[0] + ' 推算，用高约 ' + fabric.sheetInfo.suggestedHeight + ' 厘米';
}
$('returnDetected').onclick = () => {
 rect = fabric.sheetInfo.box.slice(); editedCropSize = [false,false]; drawCrop();
};
$('useProportion').onclick = () => {
 if (isDetectedBox(rect) && fabric.sheetInfo.kind === 'conflict' && validCm(fabric.sheetInfo.suggestedHeight)) {
   useCrop([fabric.sheetInfo.values[0],fabric.sheetInfo.suggestedHeight]);
 }
};

function openCrop() {
 if (!fabric.originalArt) return;
 rect = (fabric.lastBox || fullBox()).slice();
 editedCropSize = [false, false];
 $('estimateCrop').hidden = fabric.scaleKnown.every(Boolean);
 dialog.scrollTop = 0;
 if (!dialog.open) dialog.showModal();
 drawCrop();
}
$('crop').onclick = openCrop;
$('cancel').onclick = () => dialog.close();
dialog.onclose = () => { drag = null; };
cropFields.forEach((input, i) => { input.oninput = () => { editedCropSize[i] = true; }; });
$('wholeImage').onclick = () => { rect = fullBox(); drawCrop(); };
function point(event) {
 const box = cv.getBoundingClientRect();
 return [Math.max(0, Math.min(fabric.originalArt.naturalWidth, Math.round((event.clientX - box.left) / box.width * fabric.originalArt.naturalWidth))),
   Math.max(0, Math.min(fabric.originalArt.naturalHeight, Math.round((event.clientY - box.top) / box.height * fabric.originalArt.naturalHeight)))];
}
function selectTo(p) {
 rect = [Math.min(p[0], drag[0]), Math.min(p[1], drag[1]), Math.abs(p[0] - drag[0]), Math.abs(p[1] - drag[1])];
 drawCrop();
}
cv.onpointerdown = event => { if (!event.isPrimary) return; dragOrigin = rect.slice(); drag = point(event); cv.setPointerCapture(event.pointerId); };
cv.onpointermove = event => { if (drag && event.isPrimary) selectTo(point(event)); };
cv.onpointerup = event => {
 if (!drag || !event.isPrimary) return;
 const end = point(event);
 if (end[0] !== drag[0] || end[1] !== drag[1]) selectTo(end);
 if (rect[2] < 2 || rect[3] < 2) { rect = dragOrigin; drawCrop(); }
 drag = null;
};
cv.onpointercancel = () => { if (drag) { rect = dragOrigin; drag = null; drawCrop(); } };

async function useCrop(measured) {
 if (!rect || rect[2] < 2 || rect[3] < 2) return;
 const chosen = rect.slice();
 const base = fabric.originalArt;
 const token = ++artSeq;
 const restored = isDetectedBox(chosen) && fabric.sheetInfo.tile;
 let im = restored || base;
 try {
   if (!restored && (chosen[2] !== base.naturalWidth || chosen[3] !== base.naturalHeight)) {
     const tile = document.createElement('canvas');
     const factor = Math.min(1, 4096 / Math.max(chosen[2], chosen[3]));
     tile.width = Math.max(1, Math.round(chosen[2] * factor));
     tile.height = Math.max(1, Math.round(chosen[3] * factor));
     tile.getContext('2d').drawImage(base, ...chosen, 0, 0, tile.width, tile.height);
     im = await imageOf(tile.toDataURL('image/png'));
   }
   if (token !== artSeq || !dialog.open) return;
   fabric.lastBox = chosen;
   if (fabric.sheetInfo) fabric.sheetInfo.autoApplied = false;
   fabric.activeArt = im;
   fabric.awaitingSize = false;
   fabric.printed = true;
   fabric.repeat = measured || estimateRepeat(chosen[2], chosen[3]);
   fabric.scaleKnown = [!!measured, !!measured];
   fabric.physicalRatio = measured ? measured[1] / measured[0] : chosen[3] / chosen[2];
   $('lock').checked = fabric.locked = Math.abs(fabric.repeat[1] / fabric.repeat[0] - fabric.physicalRatio) < 1e-6;
   dialog.close();
   fabric.density.prepare(fabric.activeArt, !!fabric.sheetInfo?.tile && fabric.activeArt === fabric.sheetInfo.tile);
   artUI();
   await apply();
   if (token === artSeq) msg(measured ? '已按 ' + measured.join(' × ') + ' 厘米试花' : '已应用估算尺寸');
 } catch (error) {
   if (token === artSeq) msg(error.message || '花回读取失败，请重试');
 }
}
$('cropForm').onsubmit = event => {
 event.preventDefault();
 const pair = cropFields.map(input => input.valueAsNumber);
 if (pair.every(validCm)) useCrop(pair);
};
$('estimateCrop').onclick = () => useCrop(null);
const lightControls = [
  { name: 'azimuth', input: $('lightAzimuth'), output: $('azimuthValue') },
  { name: 'elevation', input: $('lightElevation'), output: $('elevationValue') },
  { name: 'brightness', input: $('lightBrightness'), output: $('brightnessValue') }
];
function lightDirection(degrees) {
  const names = ['正面', '右前', '右侧', '右后', '背面', '左后', '左侧', '左前'];
  return names[(Math.round(degrees / 45) + 8) % 8];
}
function showLighting() {
  for (const { name, input, output } of lightControls) {
    const value = Math.round(viewer.lighting[name]);
    input.value = value;
    const text = name === 'azimuth' ? lightDirection(value) + ' ' + value + '°'
      : value + (name === 'brightness' ? '%' : '°');
    output.value = text;
    input.setAttribute('aria-valuetext', text);
  }
}
$('lightToggle').addEventListener('click', () => {
  const panel = $('lightPanel');
  panel.hidden = !panel.hidden;
  $('lightToggle').setAttribute('aria-expanded', String(!panel.hidden));
});
for (const { name, input } of lightControls) {
  input.addEventListener('input', () => {
    if (!viewer) return;
    viewer.setKeyLight({ [name]: Number(input.value) });
    showLighting();
  });
}
$('lightReset').addEventListener('click', () => {
  if (viewer) { viewer.resetKeyLight(); showLighting(); }
});
renderCards();
const initialPatternReady = preset();
choose(catalogue[0]);
try{
 const {RobeViewer} = await import('./viewer.js');
 viewer = new RobeViewer($('robe'));
 showLighting();
 await choose(current, initialPatternReady);
}
catch(e){status('三维预览未能启动，请用支持 WebGL 的浏览器打开。');msg(e.message||'图形渲染初始化失败');}

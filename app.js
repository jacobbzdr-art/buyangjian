import { catalogue } from './catalogue.js';
import {createDensityControl} from './density-control.js';
import {estimateRepeat, readRepeatCm, validCm} from './fabric-scale.js';
import webModels from './web/models.json' with { type: 'json' };
const $=id=>document.getElementById(id);
const initialImage='./artwork/pastel-friends.webp';
const firstLook = $('firstLook');
let viewer, current=null, ready=false, printed=true, activeArt=null, originalArt=null, artTitle='',custom=false,objectURL=null,seq=0,artSeq=0,lastBox=null, view='front',repeat=[40,21.3];
let pendingAnalysis = null, sheetInfo = null;
let scaleKnown = [true, true], physicalRatio = 21.3 / 40;
function msg(str){$('notice').textContent=str;}
function status(str){$('load').textContent=str;$('load').hidden=!str;}
function press(el,yes){el.classList.toggle('active',yes);el.setAttribute('aria-pressed',String(yes));}
function fmt(n){return Number(n.toFixed(3)).toString();}
function imageOf(url){return new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('图片读取失败，请使用 PNG、JPG 或 WebP。'));im.src=url;});}
let materialUpdate = Promise.resolve();
const density = createDensityControl(() => {
 scaleUI();
 apply().catch(error => msg(error.message));
});

function drawDensityProof(dims, known) {
 const canvas = $('proofDensity');
 const tile = density.adjustedArt;
 canvas.hidden = !tile || !known;
 if (canvas.hidden || !$('fabricProof').open) return;
 const ctx = canvas.getContext('2d');
 const sx = canvas.width * dims[0] / (40 * tile.width);
 const sy = canvas.height * dims[1] / (40 * tile.height);
 ctx.setTransform(sx,0,0,sy,0,0);
 ctx.fillStyle = ctx.createPattern(tile,'repeat');
 ctx.fillRect(0,0,canvas.width / sx,canvas.height / sy);
}
$('fabricProof').addEventListener('toggle', () => drawDensityProof(density.effectiveRepeat(repeat), scaleKnown.every(Boolean)));
function scaleUI() {
 const known = scaleKnown.every(Boolean);
 $('sizeState').textContent = known ? (sheetInfo?.autoApplied ? '自动识别' : '已设花回') : '尺寸待确认';
 $('sizeState').classList.toggle('pending', !known);
 $('scaleHint').textContent = known
   ? '宽和高对应整组花纹重复一次的距离。'
   : '现在按估算尺寸显示。点「设置花回」，按花稿大框填写宽和高。';
 $('fabricProof').hidden = !known;
 const dims = density.effectiveRepeat(repeat);
 density.setView(repeat, known, printed);
 const proof = $('proofTile');
 proof.style.backgroundImage = activeArt ? 'url("' + activeArt.src + '")' : 'none';
 proof.style.backgroundSize = (100 * dims[0] / 40) + '% ' + (100 * dims[1] / 40) + '%';
 drawDensityProof(dims, known);
}

function artUI() {
 $('artName').textContent = artTitle;
 $('artName').title = artTitle;
 $('artInfo').textContent = (custom ? '本地花稿' : '示例花稿') +
   (activeArt ? ' · ' + activeArt.naturalWidth + ' × ' + activeArt.naturalHeight : '');
 $('swatch').style.backgroundImage = activeArt ? 'url("' + activeArt.src + '")' : 'none';
 $('w').value = fmt(repeat[0]);
 $('h').value = fmt(repeat[1]);
 press($('print'), printed);
 press($('plain'), !printed);
 scaleUI();
}
function chosenView(v){view=v;press($('front'),v==='front');press($('back'),v==='back');}
function apply() {
 const tile = printed ? density.adjustedArt || activeArt : null;
 materialUpdate = viewer ? viewer.setPattern(tile, ...density.effectiveRepeat(repeat)) : Promise.resolve();
 return materialUpdate;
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
    id: model.id, ...webModels[model.id].original,
    onProgress(loaded, total) {
      if (token === seq) status('正在打开' + model.name + '… ' + Math.floor(loaded * 100 / total) + '%');
    }
  });
  if (token !== seq) return;
  await patternReady;
  if (token !== seq) return;
  await apply();if(token!==seq)return;
  viewer.setView('front');chosenView('front');ready=true;$('save').disabled=false;firstLook.hidden=true;status('');
 }catch(e){if(token===seq){ready=false;status('模型打开失败，点击下方款式重试。');msg(e.message||'读取模型失败');}}
}
async function setArt(im, name, local, url = null, measured = null, detected = null) {
 if (local) firstLook.hidden = true;
 if (sheetInfo?.tileURL) URL.revokeObjectURL(sheetInfo.tileURL);
 sheetInfo = detected;
 if (sheetInfo) sheetInfo.autoApplied = sheetInfo.kind === 'ready';
 originalArt = im;
 activeArt = detected ? (detected.tile || null) : im;
 artTitle = name;
 custom = local;
 lastBox = detected?.box?.slice() || null;
 if (objectURL && objectURL !== url) URL.revokeObjectURL(objectURL);
 objectURL = url;
 printed = !!activeArt && (!detected || !!measured);
 const supplied = local ? measured : [40, 21.3];
 const sizeImage = activeArt || im;
 repeat = supplied || estimateRepeat(sizeImage.naturalWidth, sizeImage.naturalHeight);
 scaleKnown = [!!supplied, !!supplied];
 physicalRatio = supplied ? repeat[1] / repeat[0] : sizeImage.naturalHeight / sizeImage.naturalWidth;
 $('lock').checked = Math.abs(repeat[1] / repeat[0] - physicalRatio) < 1e-6;
 if ($('cropdialog').open) $('cropdialog').close();
 density.prepare(supplied ? activeArt : null, !!sheetInfo?.tile && activeArt === sheetInfo.tile);
 artUI();
 await apply();
}
function stopAnalysis() {
 pendingAnalysis?.abort();
 pendingAnalysis = null;
 $('drop').removeAttribute('aria-busy');
 $('crop').disabled = false;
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
 msg('正在识别花回和尺寸标注…');
 let result;
 try {
   const [im, named] = await Promise.all([imageOf(url), readRepeatCm(file)]);
   if (token !== artSeq) return;
   try {
     const {analyzeSheet} = await import('./sheet-import.js?v=3');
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
   if (result?.kind === 'ready') msg('已自动去标注 · ' + measured.join(' × ') + ' 厘米');
   else if (measured) msg('已按 ' + measured.join(' × ') + ' 厘米试花');
   else {
     msg(failed ? '此浏览器暂时无法自动识别，可以手动设置。' : '');
     openCrop();
   }
 } catch (error) {
   if (token === artSeq) msg(error.message || '花稿读取失败');
 } finally {
   if (objectURL !== url) URL.revokeObjectURL(url);
   if (result && result !== sheetInfo && result.tileURL) URL.revokeObjectURL(result.tileURL);
   if (pendingAnalysis === controller) stopAnalysis();
 }
}
async function preset(){
 stopAnalysis();
 const token=++artSeq;try{const im=await imageOf(initialImage);if(token!==artSeq)return;await setArt(im,'四色小人',false);if(token===artSeq)msg('');}catch(e){msg(e.message);}
}
function mode(on){printed=on;if(!on)firstLook.hidden=true;artUI();apply().catch(e=>msg(e.message));}
function changeDim(index, onBlur) {
 const el = $(index === 0 ? 'w' : 'h');
 const n = el.valueAsNumber;
 if (!validCm(n)) {
   if (onBlur) { el.value = fmt(repeat[index]); msg('可填写 0.5 至 300 厘米'); }
   return;
 }
 const dims = repeat.slice();
 dims[index] = n;
 if ($('lock').checked) {
   dims[1 - index] = index === 0 ? n * physicalRatio : n / physicalRatio;
   if (!validCm(dims[1 - index])) {
     if (onBlur) { el.value = fmt(repeat[index]); msg('关联尺寸超出范围，可取消比例锁定'); }
     return;
   }
   $(index === 0 ? 'h' : 'w').value = fmt(dims[1 - index]);
 }
 // Tabbing through an estimated value does not confirm its physical size.
 if (!onBlur) {
   if (sheetInfo) sheetInfo.autoApplied = false;
   scaleKnown[index] = true;
   if ($('lock').checked) scaleKnown = [true, true];
 }
 repeat = dims;
 if (activeArt && !density.source && scaleKnown.every(Boolean)) density.prepare(activeArt, !!sheetInfo?.tile && activeArt === sheetInfo.tile);
 viewer?.setRepeat(...density.effectiveRepeat(repeat));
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
$('lock').onchange = () => { if ($('lock').checked) physicalRatio = repeat[1] / repeat[0]; };
$('print').onclick=()=>mode(true);$('plain').onclick=()=>mode(false);$('example').onclick=preset;
for(const side of ['front','back'])$(side).onclick=()=>{if(ready){viewer.setView(side);chosenView(side);}};
$('reset').onclick=()=>{if(ready){viewer.resetView();chosenView('front');}};
$('robe').addEventListener('robe-view',e=>chosenView(e.detail.view==='orbit'?'free':e.detail.view));
$('save').onclick=async()=>{if(!ready)return;try{await density.whenSettled();await materialUpdate;if(!ready)return;const link=document.createElement('a');link.download=current.name+'-'+(printed?artTitle:'素色')+(printed && density.percent!==100?'-密度'+density.percent+'%':'')+'-'+({front:'正面',back:'背面',free:'旋转视图'}[view])+'.png';link.href=viewer.png();link.click();msg('预览图已导出');}catch(e){msg('预览图导出失败，请重试。');}};
const cv = $('cropview');
const cx = cv.getContext('2d');
const dialog = $('cropdialog');
const cropFields = [$('cropWidth'), $('cropHeight')];
let rect = null, drag = null;
let editedCropSize = [false, false];

function fullBox() { return [0, 0, originalArt.naturalWidth, originalArt.naturalHeight]; }

function drawCrop() {
 if (!originalArt || !rect) return;
 const [, , iw, ih] = fullBox();
 const fit = Math.min(Math.min(innerWidth * .80, 560) / iw, Math.min(innerHeight * .38, 370) / ih);
 const width = Math.max(1, Math.round(iw * fit)), height = Math.max(1, Math.round(ih * fit));
 cv.style.width = width + 'px';
 cv.style.height = height + 'px';
 cv.width = width * 2;
 cv.height = height * 2;
 cx.drawImage(originalArt, 0, 0, cv.width, cv.height);
 const [x, y, w, h] = rect;
 const a = x * cv.width / iw, b = y * cv.height / ih, c = w * cv.width / iw, d = h * cv.height / ih;
 cx.fillStyle = '#102a20a0';
 cx.beginPath(); cx.rect(0, 0, cv.width, cv.height); cx.rect(a, b, c, d); cx.fill('evenodd');
 cx.strokeStyle = '#fff'; cx.lineWidth = 4; cx.strokeRect(a, b, c, d);
 cx.setLineDash([9, 6]); cx.lineWidth = 2; cx.strokeStyle = '#2d6246'; cx.strokeRect(a, b, c, d); cx.setLineDash([]);
 $('selection').textContent = w === iw && h === ih ? '整张图片' : w + ' × ' + h + ' 像素';
 const base = lastBox || fullBox();
 cropFields.forEach((input, i) => {
   if (editedCropSize[i]) return;
   const cm = repeat[i] * rect[i + 2] / base[i + 2];
   const detectedValue = (isDetectedBox(rect) || (sheetInfo && !sheetInfo.tile)) ? sheetInfo.values[i] : null;
   input.value = scaleKnown[i] && validCm(cm) ? fmt(cm) : detectedValue ?? '';
 });
 const unsafeBox = isDetectedBox(rect) && !sheetInfo.tile;
 $('applycrop').disabled = w < 2 || h < 2 || unsafeBox;
 $('estimateCrop').disabled = $('applycrop').disabled;
 $('estimateCrop').hidden = scaleKnown.every(Boolean) || (isDetectedBox(rect) && !!sheetInfo.tile);
 reviewUI();
}

function isDetectedBox(box) {
 return Boolean(sheetInfo?.box && box?.every((value, i) => value === sheetInfo.box[i]));
}

function reviewUI() {
 const detected = isDetectedBox(rect);
 const pending = detected && !scaleKnown.every(Boolean);
 $('sheetReport').hidden = !sheetInfo;
 $('cropInstructions').hidden = !!(detected && sheetInfo?.tile);
 $('returnDetected').hidden = !sheetInfo?.tile || detected;
 const suggestion = pending && sheetInfo.kind === 'conflict' && validCm(sheetInfo.suggestedHeight);
 $('useProportion').hidden = !suggestion;
 $('applycrop').textContent = pending && sheetInfo.kind === 'conflict' ? '用填写的尺寸' : '按实寸试花';
 if (!sheetInfo) return;
 let text;
 if (!detected) text = '已切换为手选。请选没有尺寸线和文字的完整花回。';
 else if (!sheetInfo.tile) text = '找到了尺寸框，但无法从周围花纹补全被挡住的部分。请重新框选干净的花回，或换用无标注花稿。';
 else if (pending && sheetInfo.kind === 'conflict') {
   text = '原图标注 ' + sheetInfo.values.join(' × ') + ' 厘米，与图上花回的宽高比例不符。请按工艺单确认。';
 } else if (pending && sheetInfo.kind === 'missing') text = '已取出干净花回，请补全未读清的厘米数。';
 else if (pending && sheetInfo.kind === 'confirm') text = '已取出花回，部分数字不够清楚。请对照原图确认尺寸。';
 else text = '已从相邻的重复花纹取出一个完整花回。';
 $('sheetMessage').textContent = text;
 const thumb=$('sheetThumb');
 thumb.hidden = !detected || !sheetInfo.tile;
 if (!thumb.hidden) thumb.src = sheetInfo.tileURL;
 if (suggestion) $('useProportion').textContent = '以宽 ' + sheetInfo.values[0] + ' 推算，用高约 ' + sheetInfo.suggestedHeight + ' 厘米';
}
$('returnDetected').onclick = () => {
 rect = sheetInfo.box.slice(); editedCropSize = [false,false]; drawCrop();
};
$('useProportion').onclick = () => {
 if (isDetectedBox(rect) && sheetInfo.kind === 'conflict' && validCm(sheetInfo.suggestedHeight)) {
   useCrop([sheetInfo.values[0],sheetInfo.suggestedHeight]);
 }
};

function openCrop() {
 if (!originalArt) return;
 rect = (lastBox || fullBox()).slice();
 editedCropSize = [false, false];
 $('estimateCrop').hidden = scaleKnown.every(Boolean);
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
 return [Math.max(0, Math.min(originalArt.naturalWidth, Math.round((event.clientX - box.left) / box.width * originalArt.naturalWidth))),
   Math.max(0, Math.min(originalArt.naturalHeight, Math.round((event.clientY - box.top) / box.height * originalArt.naturalHeight)))];
}
function selectTo(p) {
 rect = [Math.min(p[0], drag[0]), Math.min(p[1], drag[1]), Math.abs(p[0] - drag[0]), Math.abs(p[1] - drag[1])];
 drawCrop();
}
cv.onpointerdown = event => { if (!event.isPrimary) return; drag = point(event); cv.setPointerCapture(event.pointerId); };
cv.onpointermove = event => { if (drag && event.isPrimary) selectTo(point(event)); };
cv.onpointerup = event => {
 if (!drag || !event.isPrimary) return;
 const end = point(event);
 if (end[0] !== drag[0] || end[1] !== drag[1]) selectTo(end);
 drag = null;
};
cv.onpointercancel = () => { drag = null; };

async function useCrop(measured) {
 if (!rect || rect[2] < 2 || rect[3] < 2) return;
 const chosen = rect.slice();
 const base = originalArt;
 const token = ++artSeq;
 const restored = isDetectedBox(chosen) && sheetInfo.tile;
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
   lastBox = chosen;
   if (sheetInfo) sheetInfo.autoApplied = false;
   activeArt = im;
   printed = true;
   repeat = measured || estimateRepeat(chosen[2], chosen[3]);
   scaleKnown = [!!measured, !!measured];
   physicalRatio = measured ? measured[1] / measured[0] : chosen[3] / chosen[2];
   $('lock').checked = Math.abs(repeat[1] / repeat[0] - physicalRatio) < 1e-6;
   dialog.close();
   density.prepare(activeArt, !!sheetInfo?.tile && activeArt === sheetInfo.tile);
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

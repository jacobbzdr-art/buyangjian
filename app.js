import {RobeViewer} from './viewer.js?v=2';
const $=id=>document.getElementById(id);
const catalogue=[
  {
    id: 'pmk-long', name: '青果领长睡袍', short: '青果领长款',
    bytes: 4116156, sha256: 'de338619110deae55b2cfc7d319e2ef9779a2706875707efad672b7f57bc33f7'
  },
  {
    id: 'pmk-short', name: '青果领短睡袍', short: '青果领短款',
    bytes: 5323432, sha256: 'a5e4922147377b82491e7e47b036c5d23d161555fafd808b29d512ceab23109e'
  },
  {
    id: 'hood-long', name: 'AW25 带帽长睡袍', short: 'AW25 带帽长款',
    bytes: 4852484, sha256: 'b92ce319457c76752ae23ef36e38bb29c0a6d9ad48b52d829f90c1a1b8cf20fa'
  }
];
const initialImage='./artwork/pastel-friends.png';
let viewer, current=null, ready=false, printed=true, activeArt=null, originalArt=null, artTitle='',custom=false,objectURL=null,seq=0,artSeq=0,lastBox=null, view='front',repeat=[40,21.3];
function msg(str){$('notice').textContent=str;}
function status(str){$('load').textContent=str;$('load').hidden=!str;}
function press(el,yes){el.classList.toggle('active',yes);el.setAttribute('aria-pressed',String(yes));}
function fmt(n){return Number(n.toFixed(3)).toString();}
function imageOf(url){return new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('图片读取失败，请使用 PNG、JPG 或 WebP。'));im.src=url;});}
function artUI(){
 $('artName').textContent=artTitle;$('artName').title=artTitle;
 $('artInfo').textContent=(custom?'本地花稿':'示例花稿')+(activeArt?' · '+activeArt.naturalWidth+' × '+activeArt.naturalHeight:'');
 $('swatch').style.backgroundImage=activeArt?'url("'+activeArt.src+'")':'none';
 $('w').value=fmt(repeat[0]);$('h').value=fmt(repeat[1]);
 $('scaleHint').textContent=custom?'单位是厘米，可按花稿标注校正尺寸。':'一组花纹在面料上重复的实际宽度和高度。';
 press($('print'),printed);press($('plain'),!printed);
}
function chosenView(v){view=v;press($('front'),v==='front');press($('back'),v==='back');}
async function apply(){if(viewer)await viewer.setPattern(printed?activeArt:null,repeat[0],repeat[1]);}
function renderCards(){
 const wrap=$('models');
 for(const model of catalogue){
  const btn=document.createElement('button');btn.type='button';btn.className='modelcard';btn.dataset.model=model.id;btn.setAttribute('aria-pressed','false');
  const img=new Image();img.src='./thumbs/'+model.id+'.webp';img.alt='';const text=document.createElement('span'),name=document.createElement('strong');name.textContent=model.short;text.append(name);btn.append(img,text);
  btn.addEventListener('click',()=>choose(model));wrap.append(btn);
 }
}
async function choose(model, patternReady){
 if(!viewer)return;if(current===model&&ready)return;
 const token=++seq;current=model;ready=false;$('save').disabled=true;status('正在打开'+model.name+'…');
 $('modelName').textContent=model.name;
 document.querySelectorAll('.modelcard').forEach(b=>{const on=b.dataset.model===model.id;b.classList.toggle('selected',on);b.setAttribute('aria-pressed',String(on));});
 try{
  await viewer.loadModel('./models/' + model.id + '.glb', {
    bytes: model.bytes, sha256: model.sha256,
    onProgress(loaded, total) {
      if (token === seq) status('正在打开' + model.name + '… ' + Math.floor(loaded * 100 / total) + '%');
    }
  });
  if (token !== seq) return;
  await patternReady;
  if (token !== seq) return;
  await apply();if(token!==seq)return;
  viewer.setView('front');chosenView('front');ready=true;$('save').disabled=false;status('');
 }catch(e){if(token===seq){ready=false;status('模型打开失败，点击下方款式重试。');msg(e.message||'读取模型失败');}}
}
async function setArt(im,name,local,url=null){
 activeArt=originalArt=im;artTitle=name;custom=local;lastBox=null;
 if(objectURL&&objectURL!==url)URL.revokeObjectURL(objectURL);objectURL=url;
 printed=true;const r=im.naturalHeight/im.naturalWidth;
 const w=local?Math.max(.5,Math.min(300,Math.max(.5/r,Math.min(40,300/r)))):40;
 repeat=[w,local?Math.min(300,Math.max(.5,w*r)):21.3];
 if(local&&Math.abs(repeat[1]/repeat[0]-r)>1e-6)$('lock').checked=false;artUI();await apply();
}
async function upload(file){
 if(!file)return;
 if(!(/image\/(png|jpeg|webp)/i.test(file.type)||/\.(png|jpe?g|webp)$/i.test(file.name))){msg('请选 PNG、JPG 或 WebP 图片。');return;}
 const token=++artSeq;const url=URL.createObjectURL(file);
 try{
  const im=await imageOf(url);if(token!==artSeq){URL.revokeObjectURL(url);return;}
  await setArt(im,file.name||'粘贴的花稿',true,url);msg('已应用到成衣');
 }catch(e){if(objectURL!==url)URL.revokeObjectURL(url);msg(e.message||'花稿读取失败');}
}
async function preset(){
 const token=++artSeq;try{const im=await imageOf(initialImage);if(token!==artSeq)return;await setArt(im,'四色小人',false);msg('');}catch(e){msg(e.message);}
}
function mode(on){printed=on;artUI();apply().catch(e=>msg(e.message));}
function changeDim(index,onBlur){
 const el=$(index===0?'w':'h');let n=Number(el.value);
 if(!Number.isFinite(n)||n<.5||n>300){if(onBlur){el.value=fmt(repeat[index]);msg('尺寸范围为 0.5 至 300 厘米');}return;}
 const dims=repeat.slice();dims[index]=n;
 if($('lock').checked&&activeArt){
  const ratio=activeArt.naturalHeight/activeArt.naturalWidth;dims[1-index]=index===0?n*ratio:n/ratio;
  if(dims[1-index]<.5||dims[1-index]>300){if(onBlur){el.value=fmt(repeat[index]);msg('关联尺寸超出范围，可取消比例锁定');}return;}
  $(index===0?'h':'w').value=fmt(dims[1-index]);
 }
 repeat=dims;viewer?.setRepeat(...repeat);if(onBlur)el.value=fmt(n);msg('');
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
$('lock').onchange=()=>{if($('lock').checked)changeDim(0,true);};
$('print').onclick=()=>mode(true);$('plain').onclick=()=>mode(false);$('example').onclick=preset;
for(const side of ['front','back'])$(side).onclick=()=>{if(ready){viewer.setView(side);chosenView(side);}};
$('reset').onclick=()=>{if(ready){viewer.resetView();chosenView('front');}};
$('robe').addEventListener('robe-view',e=>chosenView(e.detail.view==='orbit'?'free':e.detail.view));
$('save').onclick=()=>{if(!ready)return;try{const link=document.createElement('a');link.download=current.name+'-'+(printed?artTitle:'素色')+'-'+({front:'正面',back:'背面',free:'旋转视图'}[view])+'.png';link.href=viewer.png();link.click();msg('预览图已导出');}catch(e){msg('预览图导出失败，请重试。');}};
const cv=$('cropview');const cx=cv.getContext('2d');let rect=null,drag=null;
function drawCrop(){
 if(!originalArt||!rect)return;const iw=originalArt.naturalWidth,ih=originalArt.naturalHeight;
 const f=Math.min((Math.min(innerWidth*.82,575))/iw,Math.min(innerHeight*.48,425)/ih);const cw=Math.max(1,Math.round(iw*f)),ch=Math.max(1,Math.round(ih*f));cv.style.width=cw+'px';cv.style.height=ch+'px';cv.width=cw*2;cv.height=ch*2;
 cx.drawImage(originalArt,0,0,cv.width,cv.height);let [x,y,w,h]=rect;let a=x*cv.width/iw,b=y*cv.height/ih,c=w*cv.width/iw,d=h*cv.height/ih;
 cx.fillStyle='#102a20a0';cx.beginPath();cx.rect(0,0,cv.width,cv.height);cx.rect(a,b,c,d);cx.fill('evenodd');cx.strokeStyle='#fff';cx.lineWidth=4;cx.strokeRect(a,b,c,d);cx.setLineDash([9,6]);cx.lineWidth=2;cx.strokeStyle='#2d6246';cx.strokeRect(a,b,c,d);cx.setLineDash([]);
 $('selection').textContent=Math.round(w)+' × '+Math.round(h)+' 像素';$('applycrop').disabled=w<2||h<2;
}
$('crop').onclick=()=>{if(!originalArt)return;rect=lastBox?.slice()||[0,0,originalArt.naturalWidth,originalArt.naturalHeight];$('cropdialog').showModal();drawCrop();};
$('cancel').onclick=()=>$('cropdialog').close();
function pt(e){const b=cv.getBoundingClientRect();return [Math.max(0,Math.min(originalArt.naturalWidth,Math.round((e.clientX-b.left)/b.width*originalArt.naturalWidth))),Math.max(0,Math.min(originalArt.naturalHeight,Math.round((e.clientY-b.top)/b.height*originalArt.naturalHeight)))];}
cv.onpointerdown=e=>{drag=pt(e);cv.setPointerCapture(e.pointerId);};
cv.onpointermove=e=>{if(!drag)return;const p=pt(e);rect=[Math.min(p[0],drag[0]),Math.min(p[1],drag[1]),Math.abs(p[0]-drag[0]),Math.abs(p[1]-drag[1])];drawCrop();};
cv.onpointerup=e=>{drag=null;};cv.onpointercancel=()=>{drag=null;};
$('applycrop').onclick=async()=>{if(!rect||rect[2]<2||rect[3]<2)return;
 const seqNow=++artSeq;const temp=document.createElement('canvas');const ratio=Math.min(1,4096/Math.max(rect[2],rect[3]));temp.width=Math.max(1,Math.round(rect[2]*ratio));temp.height=Math.max(1,Math.round(rect[3]*ratio));temp.getContext('2d').drawImage(originalArt,...rect,0,0,temp.width,temp.height);
 const im=await imageOf(temp.toDataURL('image/png'));if(seqNow!==artSeq)return;lastBox=rect.slice();activeArt=im;printed=true;if($('lock').checked)repeat[1]=Math.min(300,Math.max(.5,repeat[0]*im.naturalHeight/im.naturalWidth));artUI();await apply();$('cropdialog').close();msg('已应用裁取的花回');
};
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
try{
 viewer = new RobeViewer($('robe'));
 showLighting();
 await choose(catalogue[0], preset());
}
catch(e){status('三维预览未能启动，请用支持 WebGL 的浏览器打开。');msg(e.message||'图形渲染初始化失败');}

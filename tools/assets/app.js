/* PhotoPinch – everything below runs in the visitor's browser. No remote APIs. */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const labels = JSON.parse($('#strings').textContent);
const forms = !!$('#signature'), check = !$('#run');
const locale=document.documentElement.lang;
const words={
  en:['bytes','Total','Checked','smaller'],
  th:['ไบต์','รวม','ตรวจแล้ว','เล็กลง'],
  id:['byte','Total','Diperiksa','lebih kecil'],
  'pt-BR':['bytes','Total','Verificadas','menor'],
  hi:['बाइट','कुल','जाँची गईं','छोटा']
};
const [byteLabel,totalLabel,checkedLabel,smallerLabel]=words[locale]||words.en;
const state = {files: [], signature: []};
const blobURLs = new Set(), downloads = [];
let zipURL='';
const fmt = new Intl.NumberFormat(document.documentElement.lang, {maximumFractionDigits:3});
const kb = n => fmt.format(n/1000)+' KB';
const size = (w,h) => w+' × '+h+' px';
const el = (tag,cls,value) => {
  const n=document.createElement(tag);
  if (cls) n.className=cls;
  if (value!==undefined) n.textContent=value;
  return n;
};
function url(blob){ const u=URL.createObjectURL(blob); blobURLs.add(u); return u }
function forget(){ blobURLs.forEach(u=>URL.revokeObjectURL(u)); blobURLs.clear() }
function discard(){
  forget();
  zipURL='';
  $('#results').replaceChildren();
  $('#output').hidden=true;
  $('#zip').hidden=true;
  downloads.length=0;
  $('#status').textContent='';
}
function enable(){
  if(!check) $('#run').disabled=!state.files.length||(forms&&!state.signature.length);
}
let busy=false;
function working(b){
  busy=b;
  document.querySelectorAll('#work input,#work select,#work button').forEach(x=>x.disabled=b);
  $('#output').setAttribute('aria-busy',String(b));
  enable();
  if(b&&!check) $('#run').disabled=true;
}
// Detect supported formats and reject large/animated files before decoding them.
async function dimensions(f){
  if(!f.size||f.size>25e6) throw Error(labels.big);
  const arr=new Uint8Array(await f.slice(0,1024*1024).arrayBuffer());
  if(arr.length<24) throw Error(labels.bad);
  const dv=new DataView(arr.buffer);
  const str=(i,n)=>String.fromCharCode(...arr.subarray(i,i+n));
  let w=0,h=0;
  if(str(1,3)==='PNG'&&arr[0]===137&&str(12,4)==='IHDR'){
    w=dv.getUint32(16);h=dv.getUint32(20);
    let pixels=false;
    for(let p=8;p+8<=arr.length;){
      if(str(p+4,4)==='acTL') throw Error(labels.bad);
      if(str(p+4,4)==='IDAT'){pixels=true;break}
      p+=dv.getUint32(p)+12;
    }
    if(!pixels)throw Error(labels.bad);
  }else if(arr[0]===255&&arr[1]===216){
    for(let p=2;p+8<arr.length;){
      if(arr[p]!==255) break;
      if(arr[p+1]===255){p++;continue}
      if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(arr[p+1])){
        w=dv.getUint16(p+7);h=dv.getUint16(p+5);break;
      }
      p+=2+dv.getUint16(p+2);
    }
  }else if(str(0,4)==='RIFF'&&str(8,4)==='WEBP'&&arr.length>=30){
    const kind=str(12,4);
    if(kind==='VP8X'){
      if(arr[20]&2)throw Error(labels.bad);
      const u24=i=>arr[i]+arr[i+1]*256+arr[i+2]*65536;
      w=u24(24)+1;h=u24(27)+1;
    }else if(kind==='VP8 '){
      w=dv.getUint16(26,true)&16383;h=dv.getUint16(28,true)&16383;
    }else if(kind==='VP8L'){
      const u=dv.getUint32(21,true);w=(u&16383)+1;h=((u>>>14)&16383)+1;
    }
  }
  if(!w||!h)throw Error(labels.bad);
  if(w*h>40000000||Math.max(w,h)>16384)throw Error(labels.big);
}
// Browser-native EXIF orientation on display and drawImage. New JPEG omits source EXIF.
async function decode(f){
  await dimensions(f);
  const u=URL.createObjectURL(f), img=new Image();
  try{
    img.src=u;
    if(img.decode)await img.decode();
    else await new Promise((res,rej)=>{img.onload=res;img.onerror=rej});
    if(!img.naturalWidth||!img.naturalHeight) throw Error('decode');
    if(img.naturalWidth*img.naturalHeight>40000000||Math.max(img.naturalWidth,img.naturalHeight)>16384)throw Error('dimensions');
    return img;
  }catch{throw Error(labels.bad)}
  finally{ URL.revokeObjectURL(u) }
}
function draw(img,w,h,crop){
  const c=document.createElement('canvas'); c.width=w;c.height=h;
  const ctx=c.getContext('2d',{alpha:false});
  if(!ctx)throw Error(labels.failed);
  ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);
  ctx.imageSmoothingQuality='high';
  const x=img.naturalWidth,y=img.naturalHeight;
  const scale=(crop?Math.max:Math.min)(w/x,h/y);
  ctx.drawImage(img,(w-x*scale)/2,(h-y*scale)/2,x*scale,y*scale);
  return c;
}
function jpg(c,q){
  return new Promise((resolve,reject)=>c.toBlob(b=>b&&b.type==='image/jpeg'&&b.size>0?resolve(b):reject(Error(labels.failed)),'image/jpeg',q));
}
// Keep at most a thumbnail per result in the DOM. A batch of 12 full-size
// decoded previews can exhaust mobile browser memory even with small JPEGs.
function thumbnail(img){
  const scale=Math.min(1,320/Math.max(img.naturalWidth,img.naturalHeight));
  const c=draw(img,Math.max(1,Math.round(img.naturalWidth*scale)),Math.max(1,Math.round(img.naturalHeight*scale)),false);
  c.setAttribute('aria-hidden','true');
  return c;
}
async function encode(img,cfg,sourceBytes){
  let w=cfg.w||img.naturalWidth,h=cfg.h||img.naturalHeight;
  if(!cfg.w){
    const scale=Math.min(1,8192/Math.max(w,h),Math.sqrt(12000000/(w*h)));
    w=Math.max(1,Math.floor(w*scale));h=Math.max(1,Math.floor(h*scale));
  }
  for(let step=0;step<14;step++){
    const c=draw(img,w,h,cfg.crop);
    try{
      let hi=cfg.min?1:.96,lo=cfg.w?.01:.48;
      const high=await jpg(c,hi);
      if(high.size<cfg.min)throw Error(labels.toosmall);
      // A file already under the requested cap should not become needlessly
      // larger. Aim for its original size where possible without resizing it.
      const target=cfg.w?cfg.max:Math.min(cfg.max,sourceBytes);
      if(high.size<=target)return {blob:high,w,h};
      const low=await jpg(c,lo);
      if(low.size>target&&high.size<=cfg.max)return {blob:high,w,h};
      if(low.size<=cfg.max){
        const bound=low.size>target?cfg.max:target;
        let best=low;
        for(let k=0;k<8;k++){
          const mid=(hi+lo)/2;
          const b=await jpg(c,mid);
          if(b.size<=bound){lo=mid;if(b.size>=best.size)best=b}
          else hi=mid;
        }
        if(best.size<cfg.min)throw Error(labels.range);
        return {blob:best,w,h};
      }
      if(cfg.w)throw Error(labels.tight);
      const next=Math.max(.26,Math.min(.84,Math.sqrt(cfg.max/low.size)*.92));
      w=Math.max(1,Math.floor(w*next));h=Math.max(1,Math.floor(h*next));
    }finally{c.width=c.height=1}
  }
  throw Error(labels.tight)
}
function options(sig){
  const p=sig?'sig':'', num=n=>Number($('#'+p+n)?.value||0);
  const exact=!!$('#w')&&(!$('#exact')||$('#exact').checked);
  const v={max:num('kb')*1000,min:num('min')*1000,w:exact?num('w'):0,h:exact?num('h'):0,crop:$('#fit')?.value==='cover'};
  if(![v.min,v.max,v.w,v.h].every(Number.isSafeInteger)||v.min<0||v.max<1000||v.min>v.max||
     v.max>10000000||v.w*v.h>12000000||exact&&(v.w<1||v.h<1||Math.max(v.w,v.h)>8192))throw Error(labels.invalid);
  return v;
}
let job=0;
async function process(){
  if(busy)return;
  discard();
  let params;
  try{if(!check)params=forms?[options(false),options(true)]:[options(false)]}
  catch(e){$('#status').textContent=e.message;return}
  const list=state.files.concat(state.signature);
  if(!list.length)return;
  working(true);
  const token=++job;
  let checked=0;
  $('#output').hidden=false;
  $('#results').scrollTop=0;
  for(const [i,f] of list.entries()){
    if(token!==job)break;
    $('#status').textContent=labels.processing+' '+(i+1)+' / '+list.length;
    const row=el('article','result'), detail=el('div','detail');
    const title=forms?$('#'+(i?'signature':'files')).getAttribute('aria-label')+' · '+f.name:f.name;
    const name=el('b','filename',title);name.dir='auto';
    detail.append(name);row.append(detail);
    let img;
    try{
      img=await decode(f);
      if(token!==job)break;
      const original=size(img.naturalWidth,img.naturalHeight)+' · '+kb(f.size);
      detail.append(el('p','old',original));
      if(check){
        row.prepend(thumbnail(img));
        detail.append(el('strong','new',fmt.format(f.size)+' '+byteLabel));
        checked++;
      }else{
        const cfg=params[forms?i:0],result=await encode(img,cfg,f.size);
        img.removeAttribute('src');
        if(token!==job)break;
        const {blob,w,h}=result;
        if(blob.size>cfg.max||blob.size<cfg.min||cfg.w&&(cfg.w!==w||cfg.h!==h))throw Error(labels.range);
        const basename=Array.from(f.name.replace(/\.[^.]*$/,'').replace(/[^\p{L}\p{M}\p{N}_-]+/gu,'_')).slice(0,45).join('')||'image';
        const dlName='PhotoPinch-'+String(i+1).padStart(2,'0')+'-'+basename+'.jpg';
        const link=url(blob), preview=el('a','preview');
        preview.href=link;preview.target='_blank';preview.rel='noopener noreferrer';preview.title=labels.view;
        preview.setAttribute('aria-label',labels.view+' · '+title);
        const photo=new Image();photo.src=link;
        try{
          if(!photo.decode)throw Error();
          await photo.decode();
          if(token!==job)break;
          preview.append(thumbnail(photo));photo.removeAttribute('src');
        }catch{photo.alt='';preview.append(photo)}
        row.prepend(preview);
        const saved=Math.floor((1-blob.size/f.size)*100);
        const reduced=saved>0?' · '+(locale==='th'?smallerLabel+' '+saved+'%':saved+'% '+smallerLabel):'';
        detail.append(el('strong','new','JPG · '+size(w,h)+' · '+kb(blob.size)+reduced));
        if(blob.size>f.size)detail.append(el('p','larger',labels.larger));
        const down=el('a','download',labels.download);down.download=dlName;down.href=link;row.append(down);
        down.setAttribute('aria-label',labels.download+' · '+title+' · '+(i+1));
        downloads.push({blob,name:dlName});
      }
    }catch(e){
      if(token!==job)break;
      row.classList.add('error');detail.append(el('p','failure',Object.values(labels).includes(e.message)?e.message:labels.failed));
    }finally{if(img)img.removeAttribute('src')}
    $('#results').append(row);
  }
  if(token!==job)return;
  const count=check?checked:downloads.length;
  const summary=downloads.length>1?' · '+totalLabel+' JPG '+kb(downloads.reduce((sum,item)=>sum+item.blob.size,0)):'';
  const error=$('#results .failure');
  $('#status').textContent=(check?checkedLabel:labels.ready)+' '+count+' / '+list.length+summary+(error?' · '+error.textContent:'');
  $('#zip').hidden=downloads.length<2;
  working(false);
  $('#output').scrollIntoView({behavior:'auto',block:'nearest'});
}
// Store already compressed JPEGs in a Unicode ZIP. Central directory only, no external library.
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  let x=n;for(let i=0;i<8;i++)x=x&1?0xedb88320^(x>>>1):x>>>1;return x>>>0;
});
async function makeZip(items){
  const body=[],central=[];let offset=0,csize=0;
  for(const item of items){
    const bytes=new Uint8Array(await item.blob.arrayBuffer());
    let crc=-1;for(const b of bytes)crc=crcTable[(crc^b)&255]^(crc>>>8);crc=(crc^-1)>>>0;
    const name=new TextEncoder().encode(item.name);
    const local=new Uint8Array(30),d=new DataView(local.buffer);
    d.setUint32(0,0x04034b50,true);d.setUint16(4,20,true);d.setUint16(6,2048,true);d.setUint16(12,33,true);
    d.setUint32(14,crc,true);d.setUint32(18,bytes.length,true);d.setUint32(22,bytes.length,true);d.setUint16(26,name.length,true);
    body.push(local,name,item.blob);
    const hdr=new Uint8Array(46),e=new DataView(hdr.buffer);e.setUint32(0,0x02014b50,true);e.setUint16(4,20,true);
    hdr.set(local.subarray(4),6);e.setUint32(42,offset,true);central.push(hdr,name);
    offset+=30+name.length+bytes.length;csize+=46+name.length;
  }
  const end=new Uint8Array(22),e=new DataView(end.buffer);e.setUint32(0,0x06054b50,true);
  e.setUint16(8,items.length,true);e.setUint16(10,items.length,true);e.setUint32(12,csize,true);e.setUint32(16,offset,true);
  return new Blob([...body,...central,end],{type:'application/zip'});
}
$('#zip').onclick=async()=>{
  if(busy)return;
  working(true);
  const generation=job;
  try{
    if(!zipURL){
      const b=await makeZip(downloads.slice()); if(generation!==job)return;
      zipURL=url(b);
    }
    const a=el('a');a.href=zipURL;a.download='PhotoPinch.zip';document.body.append(a);a.click();a.remove();
  }catch{$('#status').textContent=labels.failed}
  finally{if(generation===job)working(false)}
};
function select(input,files){
  if(busy||!files.length)return;
  discard();
  const key=input.id;
  if(files.length>(forms?1:12)||Array.from(files).reduce((n,f)=>n+f.size,0)>100000000){
    $('#status').textContent=labels.many;state[key]=[];
  }else state[key]=Array.from(files);
  input.value='';
  const zone=input.closest('label'), chosen=state[key];
  zone.classList.toggle('picked',!!chosen.length);
  zone.querySelector('.filetxt').textContent=chosen.length===1?chosen[0].name:chosen.length?chosen.length+' · '+labels.selected:'';
  enable();
  if(check&&chosen.length)process();
}
document.querySelectorAll('input[type=file]').forEach(input=>{
  const target=input.closest('label');
  const caption=target.querySelector('.filetxt');
  caption.id=input.id+'-selected';
  caption.setAttribute('aria-live','polite');
  input.setAttribute('aria-describedby',caption.id);
  input.onchange=()=>select(input,input.files);
  for(const event of ['dragenter','dragover'])target.addEventListener(event,e=>{e.preventDefault();target.classList.add('over')});
  target.ondragleave=()=>target.classList.remove('over');
  target.ondrop=e=>{e.preventDefault();target.classList.remove('over');select(input,e.dataTransfer.files)};
});
function refresh(){
  if($('#exact')){
    $('#dims').hidden=!$('#exact').checked;
    $('#dims').querySelectorAll('input').forEach(n=>n.required=$('#exact').checked);
    if(!$('#exact').checked)$('#dims').querySelectorAll('input').forEach(n=>n.value=n.defaultValue);
  }
  document.querySelectorAll('[data-value]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===$('#'+b.dataset.id).value)));
}
document.querySelectorAll('[data-value]').forEach(b=>b.onclick=()=>{
  const t=$('#'+b.dataset.id);t.value=b.dataset.value;discard();refresh();
});
$('#work').oninput=e=>{
  if(e.target.type==='file'||busy)return;
  discard();refresh();
};
$('#work').onsubmit=e=>{e.preventDefault();if(!check)process()};
$('#clear').onclick=()=>{
  job++;working(false);state.files=[];state.signature=[];
  $('#work').reset();discard();refresh();enable();
  document.querySelectorAll('.filetxt').forEach(x=>x.textContent='');
  document.querySelectorAll('.picked').forEach(x=>x.classList.remove('picked'));
};
$('#lang').onchange=e=>location.assign(e.target.value);
refresh();enable();
})();

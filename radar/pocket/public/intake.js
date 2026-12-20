import {$,$$,main,html,icon,amount,field,textarea,radios,state,intents,conditions,shots,options,
  parseMoney,api,errors,key,onSubmit,showError,dataNote} from '/common.js';
import {success,consent} from '/request.js';

async function shrink(file){
  if(file.size>24*1024*1024)throw Error('Ảnh lớn hơn 24 MB. Bác chọn ảnh nhỏ hơn nhé.');
  const src=URL.createObjectURL(file);
  const photo=new Image();
  try {
    photo.src=src;
    await photo.decode();
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,1440/Math.max(photo.naturalWidth,photo.naturalHeight));
    canvas.width=Math.max(1,Math.round(photo.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(photo.naturalHeight*scale));
    const ctx=canvas.getContext('2d');
    ctx.drawImage(photo,0,0,canvas.width,canvas.height);
    const data=canvas.toDataURL('image/jpeg',.82);
    const limit=state.context.web?1398000:2100000;
    const result=data.length>limit?canvas.toDataURL('image/jpeg',.60):data;
    if(result.length>limit)throw Error();
    return result;
  } catch {throw Error('Chưa mở được ảnh. Thử chụp lại hoặc chọn ảnh JPG.')}
  finally{URL.revokeObjectURL(src)}
}
export function intake(prefill){
  const initial=prefill==='doi'?sessionStorage.getItem('lc-swap')||'':'';
  main.innerHTML=`<form class="layout intake" id="offer">
    <section class="stack">
      <div><h1>Gửi cơ cho Long</h1><p class="intro">Bác cứ gửi ảnh trước, giá mình bàn sau.</p></div>
      <fieldset><legend>Bác muốn làm gì?</legend>${radios('intent',intents,initial?'swap':'unsure','two')}</fieldset>
      <div id="swap" ${initial?'':'hidden'}>${field('target','Cây muốn đổi hoặc khoản bù','Ví dụ, muốn bù thêm 2 triệu')}</div>
      <div>
        <label class="drop">${icon('camera')} <b>Chụp hoặc chọn ảnh</b><small>1–4 ảnh · Ưu tiên ảnh toàn cây</small>
          <input id="upload" type="file" multiple accept="image/*" aria-label="Chọn ảnh cơ">
        </label>
        <div id="shots"></div><p role="status" id="photo-status" class="minor"></p>
        ${state.context.demo&&state.products.length?'<button type="button" id="sample" class="textlink">Dùng ảnh mẫu</button>':''}
      </div>
    </section>
    <section class="paper stack">
      <h2>Thông tin cây</h2>
      ${field('model','Tên hoặc mã cơ, nếu biết','Ví dụ, Peri PS05',initial)}
      <label class="field">Cây đã thay, sửa gì chưa?<select name="condition">${options(conditions,'unknown')}</select></label>
      <div id="changes" hidden>${textarea('changes','Phần thay đổi hoặc chỗ cần xem kỹ','Ví dụ, đã thay tẩy, chuôi có vết xước')}</div>
      ${amount('wish','Giá mong muốn, nếu có','','','Để Long xem trước')}
      ${field('contact','Zalo hoặc tên Messenger','Để Long liên hệ lại',state.context.demo?'Khách mẫu':'',true)}
      ${consent()}${errors}
      <button class="btn primary" id="send">Gửi Long xem cơ ${icon('right')}</button>
      <small>${dataNote()}. Chỉ chủ cửa hàng xem được ảnh và liên hệ.</small>
    </section></form>`;
  const form=$('#offer');
  const images=[];
  const requestKey=state.context.web?crypto.randomUUID():key();
  const input=$('#upload');
  const sample=$('#sample');
  const status=$('#photo-status');
  let processing=false;
  function render(){
    $('#shots').innerHTML=images.map((entry,i)=>`<div class="line shot"><img class="little" alt="Ảnh ${i+1}" src="${entry.data}">
      <select aria-label="Góc chụp ${i+1}" data-select="${i}">${options(shots,entry.kind)}</select>
      <button class="round" type="button" data-del="${i}" aria-label="Bỏ ảnh ${i+1}">${icon('close')}</button></div>`).join('');
    input.disabled=processing||images.length>=4;
    if(sample)sample.hidden=images.length>0||processing;
    $('.drop').hidden=images.length>=4;
    $('#send').disabled=processing;
  }
  async function load(files){
    if(processing)return;
    if(files.length+images.length>4){status.textContent='Chọn tối đa 4 ảnh trong một phiếu.';return}
    processing=true;
    render();
    status.textContent='Đang thu gọn ảnh…';
    try{
      for (const file of files){
        const data=await shrink(file);
        if(!form.isConnected)return;
        const kind=Object.keys(shots).find(s=>!images.some(x=>x.kind===s))||'full';
        images.push({kind,data});
        $('.error',form).hidden=true;
      }
      status.textContent='Nếu tiện, bác thêm ảnh logo, ren hoặc chỗ trầy.';
    }catch(e){status.textContent=e.message}
    finally{processing=false;if(form.isConnected)render()}
  }
  input.onchange=()=>{const files=[...input.files];input.value='';if(files.length)load(files)};
  if(sample)sample.onclick=async()=>{
    try{
      const response=await fetch((state.products.find(p=>p.code==='064')||state.products[0]).photo);
      await load([await response.blob()]);
    }catch{status.textContent='Thử chọn ảnh từ máy.'}
  };
  form.onchange=e=>{
    if(e.target.name==='intent')$('#swap').hidden=e.target.value!=='swap';
    if(e.target.name==='condition')$('#changes').hidden=e.target.value!=='changed';
    if(e.target.hasAttribute('data-select'))images[Number(e.target.dataset.select)].kind=e.target.value;
  };
  $('#shots').onclick=e=>{
    const b=e.target.closest('[data-del]');
    if(!b||processing)return;
    images.splice(Number(b.dataset.del),1);
    status.textContent='';
    render();
  };
  onSubmit(form,async b=>{
    if(processing)return;
    if(!images.length){showError(form,Error('Bác thêm ít nhất một ảnh cơ nhé.'));return}
    const row=await api('request',{...b,kind:'trade',key:requestKey,angles:images.map(i=>i.kind),
      target:b.intent==='swap'?b.target:'',changes:b.condition==='changed'?b.changes:'',wish:parseMoney(b.wish),
      photos:images.map(i=>i.data),consent:b.consent==='on'});
    if(form.isConnected){intake();success(row.id)}
  });
}

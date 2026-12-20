export const $=(selector,node=document)=>node.querySelector(selector);
export const $$=(selector,node=document)=>Array.from(node.querySelectorAll(selector));
export const main=$('#main');
export const panel=$('#panel');
export const state={products:[],context:{},route:'',active:null};
export const html=s=>String(s??'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]));
export const number=n=>Number(n).toLocaleString('vi-VN');
export const money=n=>n===null||n===undefined||n===''?'Hỏi Long':number(n)+' ₫';
export const date=s=>s?new Date(s).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'Chưa hẹn';
export const readForm=f=>Object.fromEntries(new FormData(f));
export const key=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
export const typeName={set:'Nguyên bộ',shaft:'Ngọn',butt:'Chuôi',break:'Cơ phá',jump:'Cơ nhảy',case:'Bao cơ'};
export const intents={buyout:'Bán đứt',consign:'Ký gửi',swap:'Đổi bù',unsure:'Nhờ tư vấn'};
export const conditions={unknown:'Chưa rõ',clean:'Chưa thấy lỗi',changed:'Đã thay, sửa hoặc có lỗi'};
export const shots={full:'Toàn cây',logo:'Logo, mã cơ',joint:'Ren nối',flaw:'Vết xước, lỗi'};
const paths={
  right:'M5 12h14m-6-6 6 6-6 6',left:'M19 12H5m6-6-6 6 6 6',
  next:'m9 5 7 7-7 7',prev:'m15 5-7 7 7 7',close:'m6 6 12 12M6 18 18 6',
  pocket:'M4 4a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v8a8 8 0 0 1-16 0ZM8 10l4 4 4-4',
  check:'m4 12 5 5L20 6',plus:'M4 12h16M12 4v16',copy:'M9 8h10v13H9zM15 5V3H4v13h2',
  camera:'M4 6h3l2-3h6l2 3h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  mic:'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6',
  qr:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h2v2h-2zM20 14v3M14 20h3M20 20h1',
  bill:'M5 3l2 1 3-1 2 1 2-1 3 1 2-1v18l-2-1-3 1-2-1-2 1-3-1-2 1zM9 9h6m-6 4h6m-6 4h3',
  save:'M6 3h12v18l-6-4-6 4Z',share:'M12 3v12M8 7l4-4 4 4M5 10H3v11h18V10h-2',
  zoom:'M17 17l4 4M3 10.5a7.5 7.5 0 1 0 15 0 7.5 7.5 0 0 0-15 0ZM7 10.5h7M10.5 7v7',
  image:'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M17 8a1 1 0 1 0-2 0 1 1 0 0 0 2 0Z',
  phone:'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM11 18h2',
  print:'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1',
  reload:'M20 9A8.5 8.5 0 1 0 20 16M20 3v6h-6',
  chat:'M21 11a9 9 0 0 1-9 9H9l-6 2 1.5-6A9 9 0 1 1 21 11ZM8 10h8M8 14h5',
  edit:'m15 5 4 4M3 21l5-1L21 7l-4-4L4 16Z',
  bag:'M4 7h16l1 14H3zM8 9V6a4 4 0 1 1 8 0v3',
  box:'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  inbox:'M3 13l3-9h12l3 9v7H3zM3 13h5l2 3h4l2-3h5',
  trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  lock:'M6 10h12v11H6zM8 10V7a4 4 0 1 1 8 0v3'
};
export function icon(name) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}
export function options(choices,chosen) {
  return Object.entries(choices).map(([key,label])=>`<option value="${html(key)}" ${chosen===key?'selected':''}>${html(label)}</option>`).join('');
}
export function radios(name,choices,chosen,extra=''){
  return `<div class="choices ${extra}">${Object.entries(choices).map(([id,label])=>`<label><input type="radio" name="${name}" value="${id}" ${chosen===id?'checked':''}><span>${html(label)}</span></label>`).join('')}</div>`;
}
export function field(name,label,placeholder='',value='',required=false,limit=120){
  return `<label class="field">${html(label)}<input name="${name}" placeholder="${html(placeholder)}" value="${html(value)}" maxlength="${limit}" ${required?'required':''}></label>`;
}
export function amount(name,label,value='',required=false,hint='Nhập số tiền'){
  return `<label class="field">${html(label)}<span class="amount"><input name="${name}" inputmode="numeric" autocomplete="off" data-money placeholder="${html(hint)}" value="${value!==''&&value!=null?number(value):''}" maxlength="15" ${required?'required':''}><span>₫</span></span></label>`;
}
export const parseMoney=s=>s==null||s===''?null:Number(String(s).replace(/[.\s]/g,''));
document.addEventListener('input',e=>{
  const el=e.target;
  if(!el.hasAttribute('data-money'))return;
  const position=el.value.slice(0,el.selectionStart).replace(/\D/g,'').length;
  const digits=el.value.replace(/\D/g,'');
  el.value=digits?number(digits):'';
  const points=[...el.value.matchAll(/\d/g)];
  const caret=position===0?0:(points[position-1]?.index??el.value.length)+1;
  el.setSelectionRange(caret,caret);
},true);
export function textarea(name,label,placeholder='',value='',limit=1000){
  return `<label class="field">${html(label)}<textarea name="${name}" rows="3" placeholder="${html(placeholder)}" maxlength="${limit}">${html(value)}</textarea></label>`;
}
export const errors='<p class="error" role="alert" hidden></p>';
export function showError(node,err){
  const el=$('.error',node);
  if(!el)return flash(err.message);
  el.textContent=err.message;
  el.hidden=false;
  el.scrollIntoView({block:'nearest'});
}
export async function working(form,button,fn) {
  if(form.getAttribute('aria-busy')==='true')return;
  const warning=$('.error',form);
  if(warning)warning.hidden=true;
  form.setAttribute('aria-busy','true');
  if(button)button.disabled=true;
  try {await fn()}
  catch(err){if(form.isConnected)showError(form,err)}
  finally{form.removeAttribute('aria-busy');if(button)button.disabled=false}
}
export function onSubmit(form,fn) {
  form.onsubmit=e=>{
    e.preventDefault();
    return working(form,e.submitter,()=>fn(readForm(form)));
  };
}
export async function api(path,data) {
  const signal=AbortSignal.timeout?AbortSignal.timeout(25000):undefined;
  let res;
  try {
    res=await fetch('/api/'+path,{method:data===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},signal,body:JSON.stringify(data)});
  } catch {throw Error('Mất kết nối với Pocket. Kiểm tra máy tính rồi thử lại.')}
  const value=await res.json();
  if(!res.ok)throw Error(value.error||'Vui lòng thử lại.');
  return value;
}
let timer;
export function flash(text) {
  const n=$('#toast');
  n.textContent=text;
  n.hidden=false;
  clearTimeout(timer);
  timer=setTimeout(()=>n.hidden=true,3200);
}
export function dialog(title,content,style='') {
  panel.className=style;
  panel.innerHTML=`<div class="dlg-head"><h2 id="dialog-title">${html(title)}</h2>
    <button type="button" id="close" class="round" aria-label="Đóng">${icon('close')}</button></div><div class="dlg-body">${content}</div>`;
  $('#close',panel).onclick=()=>panel.close();
  if(!panel.open)panel.showModal();
  panel.scrollTop=0;
}
export async function copy(text,button) {
  let done=false;
  try{await navigator.clipboard.writeText(text);done=true}catch{
    const temp=document.createElement('textarea');
    temp.value=text;
    (panel.open?panel:document.body).append(temp);
    temp.select();
    try {done=document.execCommand('copy')}catch{}
    temp.remove();
  }
  if(done){
    const prior=button.innerHTML;
    button.textContent='Đã chép';
    setTimeout(()=>{if(button.textContent==='Đã chép')button.innerHTML=prior},1700);
  }else dialog('Sao chép nội dung',textarea('copy','Nhấn giữ để sao chép','',text,3000));
}
export function zoom(url,title='Xem ảnh') {
  dialog(title,`<img src="${html(url)}" alt="${html(title)}" class="zoomed">`,'zoom');
}
export function back(url,title){
  return `<a class="back" href="#${html(url)}">${icon('left')}${html(title)}</a>`;
}
export function stock(code){return state.products.find(p=>p.code===code)}
export function showSpec(p) {
  return [p.type,p.joint,p.material,p.tipMm?p.tipMm+' mm':'',p.condition&&/^\d+$/.test(p.condition)?p.condition+'%':p.condition].filter(Boolean).map(html).join(' · ');
}
export const formatCode=n=>'#'+String(n).padStart(3,'0');
export const dataNote=()=>state.context.demo?'Bản thử · Dùng thông tin mẫu':'Lưu tại máy cửa hàng';

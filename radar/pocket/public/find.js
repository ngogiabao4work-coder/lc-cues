import {recommend} from '/fit.js';
import {$,$$,main,state,html,number,money,icon,radios,options,amount,textarea,typeName,
  parseMoney,readForm,copy,stock,showSpec,zoom} from '/common.js';

const wishes={set:'Cả bộ',shaft:'Thay ngọn',butt:'Thay chuôi',break:'Cơ phá',jump:'Cơ nhảy',case:'Bao cơ'};
const priority={value:'Giá thấp trước',condition:'Tình trạng tốt',carbon:'Có carbon',wood:'Có gỗ'};
let filter={type:'set',budget:6000000,joint:'',prefer:'value',combine:false};
let chosen=0;
let inquiry;
let draft='';

function brief(f) {
  const parts=[typeName[f.type],f.joint?'ren '+f.joint:'',f.budget?'tối đa '+money(f.budget):'',
    f.type==='set'&&f.combine?'có thể ghép chuôi và ngọn':'',f.prefer!=='value'?'ưu tiên '+priority[f.prefer].toLowerCase():''];
  return parts.filter(Boolean).join(', ');
}
function photoStrip(p,compact=false){
  const photos=p.photos?.length?p.photos:[p.photo];
  return `<div class="photo-wrap ${compact?'compact':''}" data-album="${p.code}">
    <button type="button" class="photo" data-zoom aria-label="Xem ảnh lớn ${html(p.name)}"><img src="${photos[0]}" alt="${html(p.name)}" fetchpriority="high"></button>
    ${photos.length>1?`<div class="film">${photos.map((path,i)=>`<button type="button" data-path="${path}" aria-label="Ảnh ${i+1} của ${html(p.name)}" aria-pressed="${i===0}"><img src="${path}" alt=""></button>`).join('')}</div>`:''}
    <span class="magnify">${icon('zoom')}</span></div>`;
}
function optionTitle(o) {
  const parts=o.codes.map(stock);
  return parts.length>1?'Bộ ghép '+(parts[0].joint||'cần xác nhận'):parts[0].name;
}
function reason(o) {
  const explanation=o.reason.replace(/(?:Tổng giá|Giá) [0-9.]+ ₫\.$/,'').trim();
  const parts=[];
  if(explanation.length>15)parts.push(explanation);
  if(o.total&&filter.budget>=o.total)parts.push(filter.budget===o.total?'Vừa đúng ngân sách.':'Còn dư '+money(filter.budget-o.total)+' trong ngân sách.');
  if(!parts.length)parts.push(o.codes.length>1?'Giá gồm cả chuôi và ngọn.':'Giá theo thông tin trên LC Cues.');
  return html(parts.join(' '));
}
function showOption(o) {
  const items=o.codes.map(stock);
  const pair=items.length>1;
  const title=optionTitle(o);
  return `<div class="suggestion">
    <div class="pictures ${pair?'dual':''}">${items.map(p=>photoStrip(p,pair)).join('')}</div>
    <div class="detail">
      <div class="line apart"><h2>${html(title)}</h2><strong class="price">${money(o.total)}</strong></div>
      ${pair?items.map(p=>`<div class="line apart item-price"><span>${html(p.name)} · #${p.code}</span><b>${money(p.displayPrice)}</b></div>`).join(''):
      `<p class="minor">#${items[0].code} · ${showSpec(items[0])}</p>`}
      <p class="note">${reason(o)}</p>
      ${o.caution?`<p class="warn">${html(o.caution)}</p>`:''}
      <div class="actions"><button class="btn primary" data-inquire>Hỏi Long về ${pair?'bộ này':'món này'} ${icon('right')}</button>
        <button class="btn square" type="button" aria-label="Chép mã và giá để hỏi" title="Chép mã và giá" data-copy>${icon('copy')}</button></div>
    </div></div>`;
}
function buildChoices(f){
  const model=recommend(state.products,f);
  let bonus=null;
  if(f.type==='set'&&!f.combine) {
    const pairable=recommend(state.products,{...f,combine:true});
    bonus=pairable.results.find(o=>o.codes.length===2);
  }
  return {...model,bonus};
}
function update(outcome,scroll=false) {
  const {results,uncertain,above,bonus}=outcome;
  const all=[...results,...uncertain,...above];
  if(chosen>=all.length)chosen=0;
  const current=all[chosen];
  const selected=chosen<results.length;
  const result=$('#matches');
  const showFallback=!results.length&&chosen===0&&!scroll;
  const other=(o,index)=>`<button type="button" data-choose="${index}" class="pick" aria-pressed="${chosen===index}">
    <span class="tiny-strip">${o.codes.map(code=>`<img alt="" loading="lazy" src="${stock(code).photo}">`).join('')}</span>
    <span>${html(optionTitle(o))}<small>${o.codes.map(c=>'#'+c).join(' + ')}</small></span>
    <b>${money(o.total)}</b>${icon('next')}</button>`;
  result.innerHTML=`
    ${!showFallback&&current?`<div class="result-label"><strong>${selected?'Gợi ý cho bác':chosen<results.length+uncertain.length?'Cần xác nhận':'Vượt ngân sách'}</strong>
      ${results.length>1&&selected?`<div class="line"><small>${chosen+1} / ${results.length}</small>
        <button class="round" aria-label="Gợi ý trước" data-choose="${(chosen+results.length-1)%results.length}">${icon('prev')}</button>
        <button class="round" aria-label="Gợi ý tiếp" data-choose="${(chosen+1)%results.length}">${icon('next')}</button></div>`:''}</div>${showOption(current)}`:
    `<div class="empty"><h2>Chưa có món vừa ý?</h2><p>${html(brief(filter))}. Long có thể ghi lại và báo bác khi có hàng phù hợp.</p>
      <button type="button" data-wait class="btn primary">Nhờ Long tìm giúp ${icon('right')}</button></div>`}
    ${bonus?`<button class="pick bonus" id="try-pair"><span class="tiny-strip">${bonus.codes.map(c=>`<img alt="" src="${stock(c).photo}">`).join('')}</span>
      <span>Thử ghép chuôi và ngọn<small>Cùng ren · từ ${money(bonus.total)}</small></span>${icon('next')}</button>`:''}
    ${results.length>1||(!selected&&results.length)?`<h3>Cùng tầm giá</h3>${results.map((o,i)=>i!==chosen?other(o,i):'').join('')}`:''}
    ${uncertain.length?`<details><summary>Cần Long xác nhận thêm (${uncertain.length})</summary>${uncertain.map((o,i)=>other(o,i+results.length)).join('')}</details>`:''}
    ${above.length?`<details><summary>Xem lựa chọn vượt mức từ ${money(above[0].total-filter.budget)}</summary>${above.map((o,i)=>other(o,i+results.length+uncertain.length)).join('')}</details>`:''}
    ${results.length?`<button class="textlink" data-wait>Nhờ Long tìm mẫu khác ${icon('right')}</button>`:''}`;
  const label=current&&!showFallback?optionTitle(current)+' · '+money(current.total):'Xem lựa chọn khác';
  $('#count').innerHTML=html(label)+icon('right');
  result.onclick=e=>{
    const b=e.target.closest('button');
    if(!b)return;
    if(b.id==='try-pair'){
      $('#combine').checked=true;
      filter.combine=true;
      const next=buildChoices(filter);
      chosen=Math.max(0,next.results.findIndex(x=>x.codes.join()===bonus.codes.join()));
      return update(next,true);
    }
    if(b.hasAttribute('data-choose')){
      chosen=Number(b.dataset.choose);
      return update(outcome,true);
    }
    const album=b.closest('[data-album]');
    if(album) {
      const img=$('.photo img',album);
      if(b.hasAttribute('data-zoom'))return zoom(img.src,img.alt);
      if(b.dataset.path) {
        img.src=b.dataset.path;
        $$('[data-path]',album).forEach(bt=>bt.setAttribute('aria-pressed',String(bt===b)));
      }
      return;
    }
    if(b.hasAttribute('data-wait'))return inquiry([],[brief(filter),draft].filter(Boolean).join('. '),filter.budget);
    if(!current)return;
    const text=current.codes.map(c=>stock(c).name+' (#'+c+')').join(' + ');
    const note='Long ơi, mình muốn xem thêm '+text+'. '+(current.caution||'')+' '+(draft||'');
    if(b.hasAttribute('data-inquire'))return inquiry(current.codes,note.trim(),filter.budget);
    if(b.hasAttribute('data-copy'))return copy(text+' · '+money(current.total)+(current.caution?' · '+current.caution:''),b);
  };
  if(scroll)result.scrollIntoView({block:'start',behavior:'instant'});
}
export function choose(ask){
  inquiry=ask;
  main.innerHTML=`<div class="layout finder">
    <form id="selector" class="stack">
      <div><h1>Chọn cơ vừa ý</h1><p class="intro">Bác muốn đổi gì ở cây đang chơi?</p></div>
      ${state.context.cached?'<p class="warn">Đang chờ xác nhận lại giá và tồn kho. Bác có thể gửi nhu cầu để Long tìm giúp.</p>':''}
      <fieldset><legend class="sr">Món cần tìm</legend>${radios('type',wishes,filter.type,'six')}</fieldset>
      <div class="budget">${amount('budget','Ngân sách tối đa',filter.budget||'',false,'Tất cả mức giá')}
        <div class="presets">${[2,4,6,10,0].map(n=>`<button type="button" data-max="${n*1e6}">${n?n+' triệu':'Tất cả'}</button>`).join('')}</div>
      </div>
      <label class="field" id="joint">Ren của bộ phận đang giữ<select name="joint">${options({'':'Chưa rõ ren',Radial:'Radial','Uni-Loc':'Uni-Loc','3/8x10':'3/8 × 10','5/16x14':'5/16 × 14','5/16x18':'5/16 × 18','Mezz United':'Mezz United','Mezz Wavy':'Mezz Wavy'},filter.joint)}</select></label>
      <label class="toggle" id="mix"><input id="combine" name="combine" type="checkbox" ${filter.combine?'checked':''}><span>Ghép chuôi và ngọn cùng ren</span></label>
      <details id="more" ${draft||filter.prefer!=='value'?'open':''}><summary>Điều bác ưu tiên</summary>
        <div class="stack compact-stack"><label class="field">Xếp theo<select name="prefer">${options(priority,filter.prefer)}</select></label>
        ${textarea('wish','Dặn Long thêm','Ví dụ, cần ngọn nhỏ hơn cây đang chơi',draft,320)}
        <small>Phần này sẽ đi kèm lời nhắn cho Long.</small></div>
      </details>
      <button id="count" class="btn mobile-only" type="button"></button>
    </form>
    <div id="matches" aria-live="polite"></div>
  </div>`;
  const form=$('#selector');
  function arrange(){
    const b=readForm(form);
    const isPart=['shaft','butt'].includes(b.type);
    $('#joint').hidden=!isPart;
    $('#mix').hidden=b.type!=='set';
    filter={type:b.type,budget:parseMoney(b.budget)||0,joint:isPart?b.joint:'',combine:b.type==='set'&&!!b.combine,prefer:b.prefer};
    $$('[data-max]',form).forEach(bt=>bt.setAttribute('aria-pressed',String(Number(bt.dataset.max)===filter.budget)));
    chosen=0;
    update(buildChoices(filter));
  }
  form.onsubmit=e=>{e.preventDefault();$('#matches').scrollIntoView()};
  form.oninput=e=>{
    if(e.target.name==='wish'){draft=e.target.value;return}
    arrange();
  };
  form.onclick=e=>{
    if(e.target.hasAttribute('data-max')){
      form.elements.budget.value=Number(e.target.dataset.max)?number(e.target.dataset.max):'';
      arrange();
    }
    if(e.target.closest('#count'))$('#matches').scrollIntoView({block:'start'});
  };
  arrange();
}

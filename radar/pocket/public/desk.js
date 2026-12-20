import {$,$$,main,panel,html,icon,api,field,amount,textarea,options,number,money,date,errors,onSubmit,parseMoney,readForm,
   intents,conditions,shots,state,stock,formatCode,showSpec,working,flash,dialog,zoom,key,copy,back,dataNote} from '/common.js';
import {parseNote} from '/voice.js';
import {compose,setReply} from '/sales.js';

const stages={new:'Mới',working:'Đang tư vấn',waiting:'Hẹn lại',closed:'Đã xong'};
const title=l=>l.kind==='trade'?intents[l.intent]:l.name||'Tìm cơ';
const about=l=>l.model||l.need||l.notes||'Chưa rõ mẫu';
const fold=s=>String(s).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/đ/g,'d');
const column=(label,value)=>value?`<div class="line apart"><span class="minor">${html(label)}</span><b>${html(value)}</b></div>`:'';
const anchor=(path,body)=>`<a class="pick" href="#${html(path)}">${body} ${icon('next')}</a>`;
function showLead(l){
  return anchor('phieu/'+l.id,`${l.photoCount?`<img loading="lazy" class="little" src="/api/lead/${l.id}/photo/0" alt="">`:''}
    <span class="stretch"><small>${[formatCode(l.id),title(l),l.contact].filter(Boolean).map(html).join(' · ')}</small>
    <strong>${l.codes?.length?l.codes.map(c=>'#'+html(c)).join(' + ')+' · ':''}${html(about(l))}</strong>
    ${l.remind?`<small class="${l.overdue?'warn':''}">Hẹn ${date(l.remind)}</small>`:''}</span>
    <span class="status ${l.stage}">${stages[l.stage]}</span>`);
}
function showProduct(p){
  return anchor('lap/'+p.code,`<img class="little" loading="lazy" src="${p.photo}" alt="">
    <span class="stretch">${html(p.name)}<small>#${p.code} · ${showSpec(p)}</small></span><b>${money(p.displayPrice)}</b>`);
}
function showRecord(row){
  const r=row.receipt;
  return anchor('hoadon/'+row.id,`<img class="little" loading="lazy" src="${r.product.photo}" alt="">
    <span class="stretch">${html(r.product.name)}<small>${html(r.reference)} · ${date(r.day)} · ${row.token?'Mở QR':'Đã khóa QR'}</small></span>
    <b>${r.due?'Còn '+money(r.due):'Đã thu đủ'}</b>`);
}
export async function desk(route,valid){
  const inbox=route==='pocket';
  const stockMode=route==='kho';
  const endpoint=inbox?'inbox':'records';
  let count=0,version,timer,sequence=0;
  const tabs={pocket:'Hộp thư',kho:'Kho cơ',hoso:'Hồ sơ'};
  if(state.context.web)tabs.web='Web';
  main.innerHTML=`<section class="desk">
    <div class="line apart headline"><h1>${state.context.book?'Sổ Pocket':'LC Pocket'}</h1>
    <div class="line"><a class="btn" href="#nhanh">${icon('edit')} Ghi nhanh</a>
      <a class="btn primary" href="#lap">${icon('plus')} Lập hóa đơn</a></div></div>
    ${state.context.local&&state.context.wifi?'<div class="grid"><button id="connect" class="btn">Kết nối iPhone của Long</button><button id="guest" class="btn">QR cho khách thử gửi cơ</button></div>':''}
    <div class="line tabs">${Object.entries(tabs).map(([k,v])=>`<a href="#${k}" ${route===k?'aria-current="page"':''}>${v}</a>`).join('')}
      <button id="refresh" class="round" aria-label="Làm mới">${icon('reload')}</button></div>
    ${stockMode&&state.context.sync?'<section id="inventory-sync" class="stack compact-stack" aria-live="polite"></section>':''}
    ${state.context.book&&stockMode?`<section class="stack compact-stack" id="book-tools">
      <div class="line apart"><button class="btn" id="reload-book">${icon('reload')} Cập nhật kho</button>
      <button class="btn" id="backup-book">${icon('save')} Sao lưu sổ</button></div>
      <small role="status">Kho ngày ${date(state.context.asOf)} · Dữ liệu lưu trên máy này</small>${errors}</section>`:''}
    ${state.context.book&&route==='hoso'?`<form class="stack compact-stack" id="radar-order">
      <div class="line"><input type="text" name="number" inputmode="numeric" pattern="[1-9][0-9]*" required placeholder="Số đơn Radar" aria-label="Số đơn Radar">
      <button class="btn" type="submit">Xem đơn</button></div>${errors}</form>`:''}
    ${inbox&&state.context.sync?'<a href="#kho" class="textlink">Đối chiếu kho Radar và website '+icon('right')+'</a>':''}
    <div class="line filters"><input type="search" id="search" maxlength="200" aria-label="Tìm" placeholder="${inbox?'Tìm khách, mã hoặc nhu cầu…':stockMode?'Tìm tên hoặc mã cơ…':'Tìm mã hóa đơn hoặc tên cơ…'}">
      ${inbox?`<select id="stage" aria-label="Lọc phiếu">${options({active:'Đang mở',due:'Đến hẹn',trade:'Thu, đổi, ký gửi',find:'Tìm cơ',all:'Tất cả',...stages},'active')}</select>`:''}</div>
    <div id="rows"></div><button class="textlink" id="load" hidden>Tải thêm</button>
    ${stockMode?'<small>Chọn một món để bắt đầu lập hóa đơn.</small>':''}
    ${errors}</section>`;
  const search=$('#search'),stage=$('#stage'),list=$('#rows'),load=$('#load');
  const tools=$('#book-tools');
  if(tools){
    $('#reload-book').onclick=e=>working(tools,e.currentTarget,async()=>{
      const result=await api('book/refresh',{});
      if(valid()){
        flash('Đã cập nhật '+result.count+' mã.');
        location.reload();
      }
    });
    $('#backup-book').onclick=e=>working(tools,e.currentTarget,async()=>{
      const result=await api('book/backup',{});
      if(valid())$('small',tools).textContent='Đã sao lưu sổ và '+result.images+' ảnh vào pocket-standalone/private/backups.';
    });
  }
  const orderForm=$('#radar-order');
  if(orderForm)onSubmit(orderForm,async values=>{
    const order=await api('book/preview',{id:Number(values.number)});
    if(!valid())return;
    if(order.voided){
      flash('Đơn Radar đã hủy. Sổ đã đóng hồ sơ và khóa QR.');
      return refresh();
    }
    const {name,code,input,id,stamp,due}=order;
    dialog('Đơn Radar '+id,`<div class="stack" id="save-order">
      <strong>#${html(code)} · ${html(name)}</strong>
      <span>Giá chốt ${money(input.price)} · Phí giao ${money(input.shipping)}</span>
      <span>Đã cọc ${money(input.deposit)} · Thu thêm ${money(input.paid)}</span>
      <b>Còn thu ${money(due)}</b>
      <small>Chỉ cập nhật hồ sơ trong Sổ Pocket. Mở lại hồ sơ để kiểm tra COD hoặc đơn đã hủy.</small>
      ${errors}<button class="btn primary">Lưu và mở hồ sơ</button></div>`);
    const save=$('#save-order');
    $('button',save).onclick=e=>working(save,e.currentTarget,async()=>{
      const result=await api('book/save',{id,stamp});
      if(!valid()||!save.isConnected)return;
      panel.close();
      if(result.voided){
        flash('Đơn Radar đã hủy. Hồ sơ đã đóng.');
        return refresh();
      }
      location.hash='hoadon/'+result.id;
    });
  });
  const error=$('.desk > .error',main);
  const render=inbox?showLead:stockMode?showProduct:showRecord;
  async function refresh(append=false){
    clearTimeout(timer);
    const current=++sequence;
    const q=search.value.trim();
    const filter=stage?.value||'';
    error.hidden=true;
    load.disabled=true;
    list.setAttribute('aria-busy','true');
    try {
      let page;
      if(stockMode){
        const term=fold(q).replace(/^#(?=\d+$)/,'');
        page={rows:state.products.filter(p=>fold([p.code,p.name,p.type,p.brand,p.joint].join(' ')).includes(term))};
      } else {
        const params=new URLSearchParams({q,stage:filter,offset:append?count:0});
        page=await api(endpoint+'?'+params);
        if(!valid()||current!==sequence)return;
        if(append&&page.version!==version){
          flash('Danh sách đã đổi. Đã tải lại từ đầu.');
          return refresh();
        }
      }
      version=page.version;
      const markup=page.rows.map(render).join('');
      if(append){
        count+=page.rows.length;
        list.insertAdjacentHTML('beforeend',markup);
      } else {
        count=page.rows.length;
        const filtered=q||filter&&filter!=='all';
        list.innerHTML=markup||(stockMode&&!q?'<p class="notice">Chưa có mã khả dụng trong kho.</p>':
          `<div class="empty"><h2>${filtered?'Chưa tìm thấy kết quả':inbox?'Hộp thư đang trống':'Chưa có hồ sơ'}</h2>
          <p>${filtered?'Thử thay đổi tìm kiếm hoặc bộ lọc.':inbox?'Chọn Ghi nhanh hoặc gửi một yêu cầu từ trang khách.':'Chọn Lập hóa đơn để tạo hồ sơ đầu tiên.'}</p></div>`);
      }
      load.hidden=!page.more;
    }catch(err){
      if(!valid()||current!==sequence)return;
      if(!append){list.replaceChildren();load.hidden=true}
      error.textContent=err.message;
      error.hidden=false;
    }finally{
      if(valid()&&current===sequence){
        list.removeAttribute('aria-busy');
        load.disabled=false;
      }
    }
  }
  search.oninput=()=>{
    if(stockMode||!search.value)return refresh();
    clearTimeout(timer);
    sequence++;
    load.hidden=true;
    list.replaceChildren();
    timer=setTimeout(()=>{if(valid())refresh()},160);
  };
  if(inbox)stage.onchange=()=>refresh();
  $('#refresh').onclick=()=>location.reload();
  if($('#connect'))$('#connect').onclick=e=>working(main,e.currentTarget,pair);
  if($('#guest'))$('#guest').onclick=e=>working(main,e.currentTarget,async()=>{
    const {base,qr}=await api('connection?guest=1');
    if(!valid())return;
    dialog('Thử gửi cơ như khách',`<div class="stack">
      <p>Quét bằng điện thoại cùng Wi-Fi. Dùng trình duyệt riêng tư để xem như khách mới.</p>
      <img class="qr" src="${qr}" alt="Trang gửi cơ cho khách">
      <small>${html(base)}/#gui · Dùng thông tin mẫu cho phiên thử này.</small>
    </div>`);
  });
  load.onclick=()=>refresh(true);
  await refresh();
  if(valid()&&stockMode&&state.context.sync){
    const {syncPanel}=await import('/sync.js');
    if(valid())await syncPanel(valid,async()=>{
      const latest=await api('catalog');
      if(!valid())return;
      state.products=latest.products;
      state.catalogRevision=latest.revision;
      await refresh();
    });
  }
}
export async function pair(){
  const r=await api('pair',{});
  if(!$('#connect'))return;
  dialog('Quyền chủ cửa hàng',`<div class="stack">
    <p>Dùng Camera của iPhone cùng Wi-Fi quét mã này để mở quyền chủ cửa hàng. Mã dùng một lần trong 5 phút.</p>
    <img class="qr" src="${r.qr}" alt="Kết nối Pocket">
    <p class="minor">Chỉ dùng với dữ liệu mẫu. Để mở lại từ Màn hình chính, thêm trang bằng Safari rồi quét mã mới nếu cần.</p>
    </div>`);
}
export function quick(){
  const requestKey=key();
  main.innerHTML=`<div class="narrow stack">${back('pocket','Hộp thư')}<h1>Ghi nhanh</h1>
    <form class="stack" id="quick">
      ${textarea('note','Gõ hoặc dùng micro trên bàn phím iPhone','Anh Minh ở Bình Thạnh cần Mezz EC9 tầm 9 triệu, hẹn sau 3 ngày', '',1500)}
      <div class="line apart"><button class="btn" type="button" id="parse">Điền từ ghi chú</button>
      <button class="textlink" type="button" id="example">Thử câu mẫu</button></div>
      <small hidden id="review-quick">Kiểm tra lại thông tin trước khi lưu.</small>
      <div class="grid">${field('name','Tên khách','Tên hoặc biệt danh','','',80)}${field('contact','Liên hệ','Zalo, Messenger')}
      ${field('model','Mẫu muốn tìm','Tên mẫu hoặc loại ngọn')}${field('region','Khu vực','Quận, thành phố')}
      ${amount('min','Ngân sách từ')}${amount('max','Đến')}
      <label class="field">Ngày hẹn<input type="date" name="remind"></label></div>${errors}
      <button class="btn primary">Lưu vào Pocket</button>
    </form></div>`;
  const form=$('#quick');
  function parse(){
    const data=parseNote(form.elements.note.value,state.context.day);
    for(const name of ['name','contact','region','model','min','max','remind']){
      form.elements[name].value=data[name]?(['min','max'].includes(name)?number(data[name]):data[name]):'';
    }
    $('#review-quick').hidden=false;
  }
  $('#parse').onclick=parse;
  $('#example').onclick=()=>{
    form.elements.note.value='Khách tên Minh, ở Bình Thạnh, đang tìm Mezz EC9 màu đen, ngân sách khoảng 9 triệu, hẹn sau 3 ngày.';
    parse();
  };
  onSubmit(form,async b=>{
    const r=await api('quick',{...b,key:requestKey,min:parseMoney(b.min),max:parseMoney(b.max)});
    if(form.isConnected){flash('Đã lưu vào Pocket.');location.hash='phieu/'+r.id}
  });
}
function quotation(l){
  const form=$('#quote');
  const measures={buyout:{low:'Giá thu từ',high:'Đến, nếu có'},consign:{listPrice:'Giá đăng',fee:'Phí ký gửi'},swap:{targetPrice:'Giá cây mới',allowance:'Giá thu cây cũ'},photos:{}};
  function update(){
    const mode=form.elements.mode.value;
    const miss=Object.keys(shots).filter(k=>!l.angles.includes(k));
    $('#extras').innerHTML=mode==='photos'?
      miss.map(k=>`<label class="line"><input name="checks" type="checkbox" value="${k}" checked>${shots[k]}</label>`).join(''):
      `${mode==='swap'?field('targetName','Cây khách định đổi','Tên mẫu',l.target):''}<div class="grid">${Object.entries(measures[mode]).map(([k,label])=>amount(k,label,'',k!=='high')).join('')}</div>`;
  }
  form.elements.mode.onchange=update;
  update();
  onSubmit(form,async b=>{
    const values={...b};
    if(b.mode==='photos')values.checks=new FormData(form).getAll('checks');
    for(const k of Object.keys(measures[b.mode]))values[k]=parseMoney(b[k]);
    const response=await api('lead/'+l.id+'/quote',values);
    if(form.isConnected)setReply(response.message);
  });
}
export async function lead(id,valid){
  const l=await api('lead/'+id);
  if(!valid())return;
  const trade=l.kind==='trade';
  const actions={photos:'Xin thêm ảnh',buyout:'Giá thu',consign:'Ký gửi',swap:'Đổi bù'};
  main.innerHTML=`<div class="desk">${back('pocket','Hộp thư')}
    <div class="line apart headline"><h1>${html(title(l))} · ${formatCode(id)}</h1><small>${date(l.created)}</small></div>
    <div class="columns">
    <section class="stack compact-stack">
      <h2>${html(l.contact||l.name||'Khách mới')}</h2>
      <p>${html(about(l))}</p>
      ${column('Khu vực',l.region)}
      ${column('Ngân sách',l.budget?(l.min?money(l.min)+' – ':'Tối đa ')+money(l.budget):l.min?'Từ '+money(l.min):'')}
      ${trade?column('Mong muốn',l.wish?money(l.wish):'Chưa có giá')+column('Tình trạng',conditions[l.condition])+column('Thay đổi',l.changes)+column('Đổi sang',l.target):''}
      ${l.notes&&l.notes!==about(l)?`<p class="minor">${html(l.notes)}</p>`:''}
      ${l.codes?.map(c=>stock(c)?showProduct(stock(c)):`<p>#${html(c)} · Cần kiểm tra lại kho</p>`).join('')||''}
      ${l.photoCount?`<div class="album">${Array.from({length:l.photoCount},(_,i)=>`<button class="thumb" aria-label="Xem ảnh ${i+1}" type="button"><img src="/api/lead/${id}/photo/${i}" alt="Ảnh khách gửi ${i+1}"><small>${html(shots[l.photoAngles?.[i]]||'Ảnh '+(i+1))}</small></button>`).join('')}</div>`:''}
      ${trade?`<form id="quote" class="stack compact-stack"><h3>Soạn phản hồi</h3>
        <select aria-label="Loại phản hồi" name="mode">${options(actions,'photos')}</select><div id="extras" class="stack compact-stack"></div>
        ${errors}<button class="btn">Tạo lời nhắn</button></form>`:`<button class="btn" id="suggest">${icon('box')} Gợi ý từ kho</button>`}
    </section>
    <form id="edit" class="paper stack compact-stack">
      ${textarea('reply','Lời nhắn cho khách','Soạn sẵn để chép qua Zalo hoặc Messenger',l.reply,1500)}
      <button class="btn" id="copy" type="button">${icon('copy')} Chép lời nhắn</button>
      ${textarea('internal','Ghi chú riêng','Chỉ chủ cửa hàng xem được',l.internal,1200)}
      <div class="grid"><label class="field">Trạng thái<select name="stage">${options(stages,l.stage)}</select></label>
        <label class="field">Hẹn lại<input type="date" name="remind" value="${html(l.remind)}"></label></div>
      ${errors}<button class="btn primary">Lưu phiếu</button>
      <button type="button" class="textlink danger" id="delete">${icon('trash')} Xóa phiếu và ảnh</button>
    </form></div></div>`;
  if(trade)quotation(l);
  else $('#suggest').onclick=e=>working($('#edit'),e.currentTarget,()=>compose(l,valid));
  const form=$('#edit');
  $$('.thumb').forEach(btn=>btn.onclick=()=>zoom($('img',btn).src,'Ảnh khách gửi'));
  $('#copy').onclick=e=>{
    const reply=form.elements.reply.value.trim();
    if(reply)copy(reply,e.currentTarget);
    else form.elements.reply.focus();
  };
  $('#delete').onclick=e=>{
    if(confirm('Xóa vĩnh viễn phiếu này cùng ảnh đã gửi?'))working(form,e.currentTarget,async()=>{
      await api('lead/'+id,{remove:true,revision:l.revision});
      if(valid())location.hash='pocket';
    });
  };
  onSubmit(form,async b=>{
    await api('lead/'+id,{...b,revision:l.revision});
    if(valid()){flash('Đã lưu phiếu.');location.hash='pocket'}
  });
}

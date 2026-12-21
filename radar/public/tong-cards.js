'use strict';
(() => {
  const warningPrice=/(?<![\p{L}\d.,])(?:\d{1,3}\s?(?:m[x\d]?|tr|xtr|triệu|[.,]x triệu)|\dxxk|\d{3,5}k|\d{1,3}(?:[.,]\d{3}){1,2})(?![\p{L}\d])/iu;
  function create(state,changed) {
    const box=$('#pt_members'), cards=new Map();
    const index=m=>state.members.indexOf(m);
    const items=new Map(PO.items.map(item=>[item.id,item]));
    const banned=PO.settings.banned||['hình','video'];
    const current=m=>cards.has(m)&&cards.get(m).isConnected;
    let drag,active=0;
    const queue=[];

    function line(m) {
      const card=cards.get(m), item=items.get(m.itemId)||{name:m.itemId};
      const row=tongCaption.line(state.lineTemplate,m,item).replace(/\{([^{}|]+)\|[^{}]*\}/gu,'$1');
      card.querySelector('output').textContent=row;
      const content=[m.label,m.note].filter(Boolean).join(' ');
      const words=content.toLowerCase().split(/[^\p{L}\d]+/u);
      const bad=banned.find(w=>words.includes(w.toLowerCase()));
      card.querySelector('.pt-warning').textContent=bad?'Có chữ cấm “'+bad+'”.':
        warningPrice.test(content)?'Giá gõ tay. Dùng ô giá trong mẫu dòng để theo Kho.':'';
    }

    function renumber() {
      state.members.forEach((m,i)=>{
        m.n=i+1;
        const card=cards.get(m);
        card.querySelector('.pt-number').textContent=m.n;
        card.querySelector('[data-d="-1"]').disabled=i===0;
        card.querySelector('[data-d="1"]').disabled=i===state.members.length-1;
        line(m);
      });
      $('#pt_count').textContent=state.members.length+'/24';
      $('#pt_empty').hidden=!!state.members.length;
    }

    function move(m,to) {
      const start=performance.now(),from=index(m);
      if (to===from || to<0 || to>=state.members.length) return;
      state.members.splice(from,1);
      state.members.splice(to,0,m);
      const card=cards.get(m), next=cards.get(state.members[to+1])||null;
      box.insertBefore(card,next);
      renumber();
      changed();
      requestAnimationFrame(()=>window.tongTiming?.('move',start));
    }

    function mark(m) {
      for (const input of cards.get(m).querySelectorAll('[data-pt-photo]')) {
        const at=m.photos.indexOf(input.value);
        input.checked=at!==-1;
        if (input.checked) input.nextElementSibling.loading='eager';
        input.closest('.pt-photo').querySelector('small').textContent=at===0?'Bìa':at>0?at+1:'';
      }
    }

    function pick(m,rel,checked) {
      const start=performance.now();
      if (checked && m.photos.length>=4) flash('Mỗi món tối đa 4 ảnh.');
      else if (checked) m.photos.push(rel);
      else m.photos=m.photos.filter(p=>p!==rel);
      mark(m);
      state.preview.update();
      requestAnimationFrame(()=>window.tongTiming?.('photo',start));
    }

    function cover(m,rel) {
      if (!m.photos.includes(rel) && m.photos.length===4) return flash('Bỏ bớt một ảnh trước khi đổi bìa.');
      m.photos=[rel,...m.photos.filter(p=>p!==rel)];
      mark(m);
      state.preview.update();
    }

    function thumbnails(m,info,selectFirst,start) {
      const card=cards.get(m), list=card.querySelector('.pt-photos');
      const detail=info?.details||[];
      if (selectFirst && detail.length) m.photos=[info.dir+'/'+detail[0].name];
      const seen=new Set();
      list.replaceChildren();
      for (const photo of detail) {
        const rel=info.dir+'/'+photo.name;
        seen.add(rel);
        const tile=document.createElement('div');
        tile.className='pt-photo';
        tile.draggable=true;
        tile.innerHTML=`<label><input type="checkbox" data-pt-photo value="${esc(rel)}" aria-label="${esc(photo.name)}">
          <img loading="lazy" decoding="async" width="72" height="90" alt=""><small></small></label>
          <button type="button" class="pt-enlarge" aria-label="Phóng to ${esc(photo.name)}">⤢</button>`;
        const image=tile.querySelector('img');
        state.photos.set(rel,{...photo,image});
        const entry=state.photos.get(rel);
        image.onload=()=>{
          if (!current(m)) return;
          state.preview.loaded(entry);
          if (selectFirst && photo===detail[0]) window.tongTiming?.('add',start);
          if (state.opened && !state.awaiting && [...state.photos.values()].every(p=>p.image.loading!=='eager' || p.image.complete)) {
            window.tongTiming?.('open',state.opened);
            state.opened=0;
          }
        };
        image.onerror=()=>{image.alt='Lỗi ảnh';};
        image.src=photo.thumb;
        tile.querySelector('button').onclick=()=>tongPreview.zoom(tongPreview.zoomUrl(photo,1280),photo.name);
        tile.querySelector('input').onchange=e=>pick(m,rel,e.target.checked);
        tile.ondragstart=e=>{
          drag={m,rel};
          e.dataTransfer.setData('text/plain',photo.name);
        };
        tile.ondragover=e=>{if (drag?.m===m && drag.rel) e.preventDefault();};
        tile.ondrop=e=>{
          if (drag?.m!==m || !drag.rel) return;
          e.preventDefault();
          cover(m,drag.rel);
        };
        list.append(tile);
      }
      for (const missing of m.photos.filter(p=>!seen.has(p))) {
        const remove=document.createElement('button');
        remove.type='button';
        remove.className='btn';
        remove.textContent='Bỏ ảnh thiếu · '+missing.split('/').pop();
        remove.onclick=()=>{pick(m,missing,false);remove.remove();};
        list.append(remove);
      }
      if (!detail.length) {
        const retry=document.createElement('button');
        retry.type='button';
        retry.className='btn';
        retry.textContent='Chưa đọc được ảnh · Thử lại';
        retry.onclick=()=>load([m],!m.photos.length);
        list.append(retry);
      }
      mark(m);
    }

    async function run({members,selectFirst,start}) {
      active++;
      const query=new URLSearchParams({itemIds:members.map(m=>m.itemId).join(',')});
      // Chỉ chuẩn bị trước đúng những ảnh đã chọn, đối chiếu theo tên trong từng thư mục.
      const selected=members.map(m=>m.photos.map(rel=>rel.split('/').pop()));
      const warm=JSON.stringify(selected);
      if (!selectFirst && encodeURIComponent(warm).length<6000) query.set('warm',warm);
      try {
        const results=await api('/api/post/drive-photos?'+query,'GET',null,true).catch(()=>({}));
        for (const m of members) if (current(m)) thumbnails(m,results[m.itemId],selectFirst,start);
        if (members.some(current)) state.preview.update();
      } finally {
        state.awaiting--;
        active--;
        if (queue.length) run(queue.shift());
      }
    }
    function load(members,selectFirst) {
      for (let i=0;i<members.length;i+=6) {
        state.awaiting++;
        const task={members:members.slice(i,i+6),selectFirst,start:performance.now()};
        if (active<4) run(task);
        else queue.push(task);
      }
    }

    async function suggest(m,button,input) {
      const original=input.value;
      button.disabled=true;
      try {
        const query=new URLSearchParams({itemId:m.itemId,acc:$('#pt_acc').value});
        const result=await api('/api/post/tong-note?'+query,'GET',null,true);
        if (!current(m) || original!==input.value || !result.note) return;
        if (original && !confirm('Thay ghi chú đang viết bằng gợi ý này?\n'+result.note)) return;
        input.value=result.note;
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.focus();
      } catch(e) {
        if (current(m)) cards.get(m).querySelector('.pt-warning').textContent=e.message;
      } finally { button.disabled=false; }
    }

    function add(m) {
      const blocked=state.blocked.find(b=>b.itemId===m.itemId);
      const name=items.get(m.itemId)?.name || blocked?.name || m.itemId;
      const card=document.createElement('section');
      card.className='stat pt-card';
      card.innerHTML=`<div class="pt-head">
        <b draggable="true" title="Kéo để đổi thứ tự"><span class="pt-number"></span> ${esc(name)}</b>
        <button type="button" class="btn btn-sm" data-pt-mv data-d="-1" aria-label="Lên">▲</button>
        <button type="button" class="btn btn-sm" data-pt-mv data-d="1" aria-label="Xuống">▼</button>
        <button type="button" class="btn btn-sm" data-pt-rm>Bỏ</button></div>
        ${blocked?'<div class="warnline">'+esc(blocked.reason)+' · Bỏ món trước khi lưu lại</div>':''}
        <div class="pt-photos"><small class="mut">Đang đọc ảnh…</small></div>
        <div class="pt-fields">
          <input data-pt-label maxlength="80" aria-label="Tên hiển thị" placeholder="${esc(name)}" value="${esc(m.label)}">
          <label><input data-pt-price type="checkbox" ${m.showPrice===false?'':'checked'}> Hiện giá</label>
          <input data-pt-note aria-label="Ghi chú" maxlength="300" placeholder="Tình trạng, thông số…" value="${esc(m.note)}">
          <button class="btn btn-sm" type="button" data-pt-suggest>Gợi ý</button>
        </div><output></output><div class="pt-warning warnline" role="status"></div>`;
      cards.set(m,card);
      box.append(card);
      const note=card.querySelector('[data-pt-note]');
      card.querySelector('[data-pt-suggest]').onclick=e=>suggest(m,e.currentTarget,note);
      card.oninput=e=>{
        const d=e.target.dataset;
        if (d.ptLabel!==undefined) m.label=e.target.value.trim();
        else if (d.ptNote!==undefined) m.note=e.target.value.trim();
        else if (d.ptPrice!==undefined) m.showPrice=e.target.checked;
        else return;
        line(m);
        state.frame.edit();
      };
      card.querySelector('[data-pt-rm]').onclick=()=>{
        state.members.splice(index(m),1);
        for (const [rel,p] of state.photos) if (card.contains(p.image)) state.photos.delete(rel);
        cards.delete(m);
        card.remove();
        renumber();
        changed();
      };
      for (const btn of card.querySelectorAll('[data-pt-mv]')) btn.onclick=()=>move(m,index(m)+Number(btn.dataset.d));
      card.querySelector('b').ondragstart=e=>{
        drag={m};
        e.dataTransfer.setData('text/plain',name);
      };
      card.ondragover=e=>{if (drag && !drag.rel) e.preventDefault();};
      card.ondrop=e=>{
        if (!drag || drag.rel) return;
        e.preventDefault();
        move(drag.m,index(m));
      };
      card.ondragend=()=>{drag=null;};
    }
    function append(members,selectFirst=false) {
      members.forEach(add);
      renumber();
      load(members,selectFirst);
    }
    return {append,renumber};
  }
  window.tongCards={create};
})();

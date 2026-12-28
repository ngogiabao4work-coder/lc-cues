/* v4.3.17: 🗂 Sắp xếp thư mục Drive – xem trước danh sách đổi tên, bấm làm, hoàn tác được */
(() => {
  const dlg = () => $('#pw_dlg'), body = () => $('#pw_dBody');
  const close = () => { dlg().hidden = true; $('#pw_reorg').focus(); };
  async function open() {
    dlg().hidden = false; body().innerHTML = '<p class="mut pw-reorg">Đang xem các thư mục…</p>';
    const loading = body().firstElementChild;
    let r;
    try {
      r = await api('/api/drive/reorg');
    } catch (e) {
      if (dlg().hidden || !loading.isConnected) return;
      body().innerHTML = `<p class="warnline pw-reorg">${esc(e.message)}</p><button class="btn" data-x>Đóng</button>`; $('#pw_dBody [data-x]').onclick = close;
      $('#pw_dBody [data-x]').focus();
      return;
    }
    if (dlg().hidden || !loading.isConnected) return;
    const moves = r.ops.filter(o => o.op === 'move' && !o.file), files = r.ops.filter(o => o.file), mk = r.ops.filter(o => o.op === 'mkdir');
    const row = o => `<li style="margin:var(--s-3px) 0"><span class="mut">${esc(o.from || '')}</span>${o.from ? ' → ' : ''}<b>${esc(o.to)}</b> <span class="mut" style="font-size:var(--fs-sm)">· ${esc(o.why || '')}</span></li>`;
    body().innerHTML = `<h3 id="pw_dT" class="pw-reorg" style="margin-top:0">${svgIco('folder-tree')} Sắp xếp thư mục Drive</h3>
      <p class="mut" style="font-size:var(--fs-sm)">Thư mục món đổi thành <b>&lt;STT&gt; &lt;tên món Notion&gt;</b> (STT = cột Notion tự đánh theo thứ tự nhập). Ký gửi đánh <b>K01, K02…</b>. Chỉ đổi tên / chuyển chỗ / tạo thư mục – <b>không xoá ảnh nào</b>, làm xong có nút hoàn tác.</p>
      ${r.noStt ? '<p class="warnline">App chưa đọc được cột STT trên Notion – vào Kho → Thêm → Đồng bộ rồi mở lại.</p>' : ''}
      ${!r.ops.length ? '<p><b>Mọi thư mục đã đúng thứ tự rồi.</b></p>' : `<p><b>${moves.length}</b> thư mục đổi tên / chuyển chỗ · <b>${mk.length}</b> thư mục tạo mới${files.length ? ` · <b>${files.length}</b> ảnh gom vào thư mục con` : ''}</p>`}
      <div style="max-height:46vh;overflow:auto;font-size:var(--fs-sm);border:1px solid var(--line);border-radius:var(--r-panel);padding:var(--s-6px) var(--s-10px)">
        ${moves.length ? `<b>Đổi tên / chuyển chỗ</b><ul style="margin:var(--s1) 0 var(--s2);padding-left:var(--s-18px)">${moves.map(row).join('')}</ul>` : ''}
        ${mk.length ? `<b>Tạo mới</b><ul style="margin:var(--s1) 0 var(--s2);padding-left:var(--s-18px)">${mk.map(row).join('')}</ul>` : ''}
        ${files.length ? `<b>Gom ảnh</b><ul style="margin:var(--s1) 0 var(--s2);padding-left:var(--s-18px)">${files.slice(0, 20).map(row).join('')}${files.length > 20 ? `<li>… và ${files.length - 20} ảnh nữa</li>` : ''}</ul>` : ''}
        ${r.notes.length ? `<b>Để nguyên – em xem giúp</b><ul style="margin:var(--s1) 0;padding-left:var(--s-18px)">${r.notes.map(n => `<li>${esc(n.text)}</li>`).join('')}</ul>` : ''}
      </div>
      <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:var(--s2);margin-top:var(--s-10px)">
        <div>${r.logs.length ? `<button class="btn" data-undo="${esc(r.logs[0])}">↩️ Hoàn tác lần sắp xếp gần nhất</button>` : ''}</div>
        <div class="row" style="gap:var(--s2)"><button class="btn" data-x>Đóng</button>${r.ops.length && !r.noStt ? '<button class="btn pri" data-go>Sắp xếp ngay</button>' : ''}</div></div>`;
    $('#pw_dBody [data-x]').onclick = close;
    $('#pw_dBody [data-x]').focus();
    const go = $('#pw_dBody [data-go]');
    if (go) go.onclick = ButtonUI.action(async () => { go.disabled = true; go.textContent = 'Đang sắp xếp…';
      try { const x = await api('/api/drive/reorg', 'POST'); flash(x.error ? 'Làm được ' + x.done + '/' + x.total + ' – ' + x.error : `Đã sắp xếp ${x.done} thư mục ✓`); close(); window.pwLoad && pwLoad(); }
      catch (e) { flash('Lỗi: ' + e.message); go.disabled = false; go.textContent = 'Sắp xếp ngay'; } });
    const un = $('#pw_dBody [data-undo]');
    if (un) un.onclick = ButtonUI.action(async () => { if (!confirm('Đổi tên các thư mục về như trước lần sắp xếp gần nhất?')) return; un.disabled = true;
      try { const x = await api('/api/drive/reorg/undo', 'POST', { log: un.dataset.undo }); flash(`Đã hoàn tác ${x.undone}/${x.total}` + (x.error ? ' – ' + x.error : '')); close(); window.pwLoad && pwLoad(); }
      catch (e) { flash('Lỗi: ' + e.message); un.disabled = false; } });
  }
  const init = () => { const b = $('#pw_reorg'); if (b) b.onclick = ButtonUI.action(open); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

/* Tab Ký gửi trong Kho. Chỉ lấy danh sách khi mở đúng tab. */
window.kgPanel = (() => {
  const panel = $('#wh_kg');
  panel.classList.add('kg-panel');
  const visible = () => tab==='warehouse' && !panel.hidden;
  const dlg = document.createElement('dialog');
  dlg.className = 'kg-dialog';
  dlg.setAttribute('aria-labelledby', 'kg_title');
  document.body.append(dlg);
  const cash = n => n == null ? '—' : Number(n).toLocaleString('vi-VN') + ' đ';
  const time = t => t ? new Date(t).toLocaleString('vi-VN', {
    hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit'
  }) : '—';
  const btn = (action,id,text,style='') =>
    `<button type="button" class="btn ${style}" data-kg="${action}" data-id="${esc(id)}">${text}</button>`;
  let data, seq = 0, posted = false, query = '', busy = false, target = '';
  let shown = '', priced = false;   // món đang có ô giá trong Chi tiết, và đã lưu giá ở đó chưa
  const active = row => !!row.job?.active;
  const openItems = () => data.rows.filter(r => r.state === 'open');
  const ownerOf = r => data.owners.find(o=>o.name===r.owner)?.alias || r.owner;

  // Món đã bán mà chưa trả tiền cho chủ.
  function owed() {
    const rows = data.rows.filter(r => r.state==='sold' && r.due && !r.paidAt);
    if (!rows.length) return '';
    return `<div class="kg-owed" role="group" aria-labelledby="kg_owed">
      <h3 id="kg_owed">Chờ trả chủ <small>${rows.length} món · ${cash(rows.reduce((sum,r)=>sum+r.due,0))}</small></h3>
      ${rows.map(r=>`<div class="kg-line"><span><b>${esc(r.code)} · ${esc(r.name)}</b><small>${esc(ownerOf(r))} · Bán ${time(r.closedAt)}</small></span>
        <span class="kg-money">${cash(r.due)}</span>${btn('paid',r.id,'Đã trả chủ')}</div>`).join('')}
    </div>`;
  }

  function draw() {
    const rows = openItems();
    const count = rows.filter(active).length;
    const status = (on, label, n) => `<button type="button" class="${posted===on?'on':''}"
      data-kg="tab" data-id="${on?'posted':'wait'}" aria-pressed="${posted===on}">${label} <span class="n">${n}</span></button>`;
    panel.innerHTML = `<div class="kg-line">
      <div class="chips" role="group" aria-label="Trạng thái bài ký gửi">
        ${status(false,'Chưa đăng',rows.length-count)}${status(true,'Đã đăng',count)}
      </div>
      <div class="kg-filters">
        <input type="search" aria-label="Tìm ký gửi" placeholder="Tìm tên hoặc mã KG" value="${esc(query)}">
        ${btn('sync','','Đồng bộ Drive')}
      </div>
    </div>
    ${data.err ? `<p class="warnline" role="status">${esc(data.err)}</p>` : ''}
    ${data.notionErr ? `<p class="warnline" role="status">${esc(data.notionErr)}</p>` : ''}
    ${owed()}
    <div class="kg-content"></div>
    <div class="kg-line kg-foot">
      <small id="kg_per">Hôm nay có <b>${data.today}/${data.total}</b> lượt ký gửi · Mục tiêu 1/8</small>
      ${data.err || data.backup.err ? `<small>${esc([data.backup.err, 'Quét Drive lúc ' + time(data.at)].filter(Boolean).join(' · '))}</small>` : ''}
    </div>`;
    const input = panel.querySelector('input');
    input.oninput = () => { query = input.value; content(); };
    content();
  }

  function card(r) {
    const j = r.job;
    const info = [r.code, r.missing ? 'Chưa tìm thấy thư mục' : r.nPhotos + ' ảnh'];
    if (!r.price) info.push('Thiếu giá bán');
    if (!j?.caps) info.push('Chưa có caption');
    if (r.today) info.push(r.today + ' lượt hôm nay');
    const photo = r.photos.length ? `/drive-thumb?w=320&dir=${encodeURIComponent(r.dir)}&f=${encodeURIComponent(r.photos[0])}` : '';
    const edit = j ? `<button type="button" class="btn" data-kg="compose" data-id="${r.id}" data-kged="${j.id}">Sửa bài</button>`
      : r.nPhotos ? btn('compose',r.id,'Tạo bài','pri') : '';
    const toggle = active(r) ? btn('active',r.id,'Tạm dừng')
      : j?.caps && j.images && r.price ? btn('active',r.id,'Bật đăng','pri') : '';
    const remove = !active(r) && !r.missing ? btn('remove',r.id,'Bỏ món','danger') : '';
    return `<article class="kg-product" data-match-stock="${j ? 'kg:'+j.id : ''}">
      ${photo ? `<img loading="lazy" alt="" src="${esc(photo)}">` : '<span class="kg-nophoto">Chưa có ảnh</span>'}
      <div class="kg-main"><button type="button" data-kg="edit" data-id="${r.id}" title="Chi tiết">${esc(r.name)}</button><small>${esc(info.join(' · '))}</small></div>
      <div class="kg-money">${cash(r.price||null)}</div>
      <div class="kg-buttons">
        ${edit}
        ${toggle || remove ? `<button type="button" class="btn pw-more" popovertarget="kg_more_${r.id}">Thêm ${svgIco('chevron-down')}</button>
          <div popover class="po-menu" id="kg_more_${r.id}" role="group" aria-label="Thao tác ký gửi">${toggle}${remove}</div>` : ''}
      </div>
    </article>`;
  }

  function content() {
    const q = strip(query).trim();
    const rows = openItems().filter(r => posted===active(r) && strip(r.code+' '+r.name).includes(q));
    const empty = q ? 'Không có món khớp. Thử tên hoặc mã khác.'
      : posted ? 'Chưa có món ký gửi nào đang bật đăng.' : 'Không có món ký gửi chờ đăng.';
    panel.querySelector('.kg-content').innerHTML = rows.map(card).join('') ||
      `<p class="po-empty" role="status">${empty}</p>`;
  }

  async function removeDialog(row) {
    const p = await api('/api/consign/remove?id='+row.id, 'GET', null, true);
    if (!visible()) return;
    if (p.id!==row.id || p.dir!==row.dir || p.name!==row.name) throw Error('Món đã thay đổi. Đồng bộ Drive rồi kiểm tra lại.');
    dlg.innerHTML = `<form>
      <h3 id="kg_title">Bỏ ${esc(p.code)} · ${esc(p.name)}?</h3>
      <p>Radar sẽ cất bài và chuyển cả thư mục gồm <b>${p.count} tệp</b> vào Thùng rác qua Google Drive cho máy tính.</p>
      <p class="kg-folder">${esc(p.dir)}</p>
      <div class="kg-line">
        <button type="button" class="btn" data-kg="close" autofocus>Hủy</button>
        <button class="btn danger" type="submit">Chuyển vào Thùng rác</button>
      </div>
      <p role="alert"></p>
    </form>`;
    const form = dlg.querySelector('form');
    const cancel = form.querySelector('[data-kg=close]');
    cancel.onclick = () => dlg.close();
    form.onsubmit = e => {
      e.preventDefault();
      run(async () => {
        cancel.disabled = true;
        try {
          await api('/api/consign/remove','POST',{id:p.id,token:p.token,confirm:true},true);
        } catch (err) {
          // Phiếu chỉ dùng một lần. Xem lại đúng thư mục trước lần thử kế tiếp.
          form.querySelector('[type=submit]').hidden = true;
          throw err;
        } finally { cancel.disabled = false; }
        dlg.close();
        flash('Đã cất '+p.code+'. Drive sẽ đồng bộ Thùng rác.');
        await load();
        await loadPost();
      },e.submitter);
    };
    dlg.showModal();
  }

  const fetchRow = async test => (await api('/api/consign','GET',null,true)).rows.find(test);
  // Món đã có bài dùng ô giá chung của Kho, nên giá up được nhắc như mọi chỗ khác.
  function detail(r) {
    const input = (field,title,value,extra='') => `<label>${title}<input name="${field}" value="${esc(value)}" maxlength="160" ${extra}></label>`;
    const itemId = shown = r.job && !r.job.sold ? 'kg:'+r.job.id : '';
    priced = false;
    dlg.innerHTML = `<form>
      <div class="kg-line"><h3 id="kg_title">${esc(r.code)} · Chi tiết</h3>${btn('close','','Đóng')}</div>
      ${input('name','Tên sản phẩm',r.name)}
      ${itemId ? '<div id="kg_prices"></div>' : r.job ? `<p>Giá đăng <b>${cash(r.price||null)}</b></p>` : ''}
      <div class="kg-line">${r.job ? '' : input('price','Giá dự kiến',r.price||'')}${input('due','Hoàn về chủ',r.due||'')}</div>
      <small id="kg_margin"></small>
      ${!r.due && r.suggested ? btn('suggest','','Dùng gợi ý hoàn về '+cash(r.suggested)) : ''}
      <label>Ghi chú riêng<textarea name="note" rows="2" maxlength="1000">${esc(r.note)}</textarea></label>
      <small>${esc(r.dir)} · Lần đăng gần nhất ${time(r.last)}</small>
      <div id="kg_sell" hidden>${input('final','Giá bán thực tế','','autocomplete="off" aria-describedby="kg_sellHint"')}<small id="kg_sellHint" role="status"></small></div>
      <div class="kg-line">${btn('return',r.id,'Trả chủ')}${btn('sell',r.id,'Ghi bán')}<button type="button" class="btn" data-kg="back" hidden>Quay lại</button><button type="submit" class="btn pri">Lưu</button></div>
      <p role="alert"></p>
    </form>`;
    const form = dlg.querySelector('form'), {due,final} = form.elements;
    const button = key => form.querySelector('[data-kg='+key+']');
    const amount = field => saleInput.priceVnd(field.value);
    // Khung giá đang tải hoặc món đã đóng bài thì lấy giá đang lưu.
    const asking = () => {
      const field = form.querySelector('[name=price],[data-pr-key=dang]');
      return field ? amount(field) : r.price;
    };
    const hint = 'Nhập tiền theo đồng hoặc viết 2tr5, 950k.';
    const margin = () => {
      const a = asking(), b = amount(due), c = amount(final);
      $('#kg_margin').textContent = a && b ? 'Lãi dự kiến '+cash(a-b) : hint;
      final.setAttribute('aria-invalid',String(!!final.value && !c));
      $('#kg_sellHint').textContent = !c ? hint : b ? 'Trả chủ '+cash(b)+' · Lãi '+cash(c-b) : 'Nhập Hoàn về chủ trước khi ghi bán.';
    };
    form.oninput = margin;
    margin();
    if (itemId) pricePanel.mount($('#kg_prices'),itemId,margin);
    const suggest = button('suggest');
    if (suggest) suggest.onclick = () => { due.value=r.suggested; margin(); };
    let selling = false;
    function sellStep(on) {
      selling = on;
      $('#kg_sell').hidden = button('back').hidden = !on;
      button('sell').hidden = button('return').hidden = on;
      form.querySelector('[type=submit]').textContent = on ? 'Ghi bán' : 'Lưu';
      form.querySelector('[role=alert]').textContent = '';
      if (on) final.value = asking() || '';
      margin();
      (on ? final : button('sell')).focus();
      if (on) final.select();
    }
    async function save(action) {
      if (!form.reportValidity()) return;
      const values = Object.fromEntries(new FormData(form));
      if (action==='sell') {
        const missing = !amount(final) ? final : !amount(due) ? due : null;
        if (missing) {
          missing.focus();
          throw Error(missing===due ? 'Cần giá hoàn về trước khi bán.' : 'Giá bán thực tế không hợp lệ. Ví dụ 2tr5 hoặc 950k.');
        }
        if (!confirm('Ghi bán '+r.code+' với giá '+cash(amount(final))+' và ngừng đăng? Cần trả chủ '+cash(amount(due))+'.')) return;
      }
      if (action==='return' && !confirm('Trả '+r.code+' cho chủ và ngừng đăng? Ảnh và lịch sử vẫn được giữ.')) return;
      const keptUp = form.querySelector('[data-pr-kept] span')?.textContent;
      if (itemId && !await pricePanel.save(itemId)) throw Error('Giá chưa lưu được. Xem lại ô giá ở trên.');
      // Lưu giá cũng đổi giờ sửa của bài, nên lấy lại bản mới trước khi lưu phần còn lại.
      if (priced) r = await fetchRow(row=>row.id===r.id) || r;
      await api('/api/consign/change','POST',{action,id:r.id,rev:r.rev,expected:r.price,updatedAt:r.job?.updatedAt,...values},true);
      priced = false;
      dlg.close();
      if (action==='edit' && keptUp) flash('Đã lưu '+r.code+'. '+keptUp,6000);
      else flash('Đã lưu '+r.code);
      await load();
      await loadPost();
    }
    button('sell').onclick = () => sellStep(true);
    button('back').onclick = () => sellStep(false);
    button('return').onclick = e => run(()=>save('return'),e.currentTarget);
    button('close').onclick = () => dlg.close();
    form.onsubmit = e => { e.preventDefault(); run(()=>save(selling ? 'sell' : 'edit'),e.submitter); };
    dlg.showModal();
  }
  window.addEventListener('pricesaved',e=>{ if (e.detail.id===shown) priced = true; });
  // Chỉ lưu giá rồi đóng thì danh sách phía sau vẫn phải theo giá mới.
  dlg.onclose = () => {
    if (dlg.open) return;
    dlg.innerHTML = '';
    if (priced) {
      loadPost();
      if (visible()) load();
    }
    shown = '';
    priced = false;
  };

  async function run(fn, button) {
    if (busy) return;
    busy = true;
    try {
      if (button) await ButtonUI.run(button,fn);
      else await fn();
    } catch (e) {
      if (dlg.open) dlg.querySelector('[role=alert]').textContent = e.message;
      else flash(e.message,5000,true);
    } finally { busy = false; }
  }
  dlg.oncancel = e => { if (busy) e.preventDefault(); };
  panel.onclick = e => {
    const b = e.target.closest('button[data-kg]');
    if (!b) return;
    const {kg,id} = b.dataset;
    run(async () => {
      if (kg==='sync') return load(true);
      if (kg==='tab') {
        posted = id==='posted';
        draw();
        panel.querySelector('[aria-pressed=true]').focus({preventScroll:true});
        return;
      }
      const row = data.rows.find(r=>r.id===Number(id));
      if (kg==='edit') detail(row);
      if (kg==='remove') await removeDialog(row);
      if (kg==='paid') {
        if (!confirm(`Đã trả ${cash(row.due)} cho ${ownerOf(row)}, tiền món ${row.code} · ${row.name}?\n\nGhi rồi không hoàn tác được.`)) return;
        await api('/api/consign/change','POST',{action:'paid',id:row.id,rev:row.rev,expected:row.price},true);
        flash('Đã ghi trả chủ '+row.code);
        await load();
      }
      if (kg==='compose') {
        if (!row.job && poEd) {
          if (!poLeaveDraft()) return;
          poEdClose();
        }
        const job = row.job || await api('/api/consign/create','POST',{id:row.id},true);
        await loadPost();
        poEdit(job.id);
      }
      if (kg==='active') {
        await api('/api/post/job/active','POST',{id:row.job.id,on:!row.job.active},true);
        await load();
        flash(row.job.active ? 'Đã chuyển sang Chưa đăng' : 'Đã chuyển sang Đã đăng');
      }
    },b);
  };

  async function load(sync=false,quiet=false) {
    if (quiet && (busy || dlg.open || panel.contains(document.activeElement))) return;
    const token = ++seq;
    if (!data) panel.innerHTML = '<p class="mut" role="status">Đang đọc ký gửi…</p>';
    try {
      const result = await api(sync?'/api/consign/sync':'/api/consign', sync?'POST':'GET',sync?{}:null,true);
      if (token!==seq || panel.hidden) return;
      if (quiet && (busy || dlg.open || panel.contains(document.activeElement))) return;
      data = result;
      const id = target, found = id && openItems().find(r=>r.job && 'kg:'+r.job.id===id);
      target = '';
      if (found) {
        posted = active(found);
        query = '';
      }
      draw();
      if (!id) return;
      if (!found) return flash('Món này không còn trong Ký gửi.');
      const card = panel.querySelector(`[data-match-stock="${id}"]`);
      card.tabIndex = -1;
      card.focus({preventScroll:true});
      card.scrollIntoView({block:'center'});
    } catch (e) {
      if (token!==seq || quiet) return;
      panel.innerHTML = '<p class="mut" role="alert">Không tải được. Bấm lại Ký gửi để thử lại. '+esc(e.message)+'</p>';
    }
  }
  // Mở Chi tiết ngay từ danh sách Bài đăng, không cần chuyển sang Kho.
  window.kgDetail = async jobId => {
    const row = await fetchRow(r => r.job?.id===jobId);
    if (!row) return flash('Không tìm thấy món ký gửi của bài này.',5000,true);
    detail(row);
  };
  const refresh = () => { if (!document.hidden && visible()) load(false,true); };
  setInterval(refresh,45000);
  document.addEventListener('visibilitychange',refresh);
  // Dẫn tới đúng thẻ của một bài ký gửi, mã dạng kg:<số bài>.
  function reveal(id) {
    target = id;
    show('warehouse','kg');
  }
  return {open:() => load(),reveal};
})();

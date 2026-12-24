'use strict';

// Chuyển bài đăng từ tài khoản này sang tài khoản khác: một bài (menu Thêm) hoặc nhiều bài một lượt.
const postMove = (() => {
  const dlg = document.createElement('dialog');
  dlg.className = 'pm-dialog';
  dlg.setAttribute('aria-labelledby', 'pm_title');
  document.body.append(dlg);
  const plain = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').trim();
  const TYPE = { tong: 'Bài tổng', kygui: 'Ký gửi' };
  const open = j => j.status !== 'daban' && !j.saleOrderId;
  const has = (j, acc) => !!String(j.captions[acc] || '').trim();
  let from = '', to = '', only = 0, picked = new Set(), query = '', busy = false;

  const rows = () => PO.jobs.filter(j => open(j) && j.acc === from && (!only || j.id === only));
  const shown = () => rows().filter(j => !query || plain(j.title).includes(plain(query)));
  const chosen = () => rows().filter(j => picked.has(j.id));
  const options = (value, skip) => PO.settings.accs.filter(a => a.id !== skip)
    .map(a => `<option value="${esc(a.id)}" ${a.id === value ? 'selected' : ''}>${esc(a.name)}</option>`).join('');

  function list() {
    dlg.querySelector('.pm-list').innerHTML = shown().map(j => `<label class="pm-row"><input type="checkbox" value="${j.id}" ${picked.has(j.id) ? 'checked' : ''}>
      <span><b>${esc(j.title || '(chưa đặt tên)')}</b><small>${[TYPE[j.kind], j.active ? '' : 'Đang tắt'].filter(Boolean).join(' · ')}</small></span></label>`).join('') ||
      '<p class="mut">Không có bài phù hợp.</p>';
    foot();
  }
  function foot() {
    const jobs = chosen(), acc = PO.accs.find(a => a.id === to), view = shown();
    const copy = jobs.filter(j => !has(j, to) && Object.values(j.captions).some(t => String(t || '').trim())).length;
    const empty = jobs.filter(j => !Object.values(j.captions).some(t => String(t || '').trim())).length;
    const lines = [];
    if (acc?.pausedUntil > Date.now()) lines.push(`<b class="down">${esc(accName(to))} đang nghỉ tới ${hm(acc.pausedUntil)}.</b> Trong lúc đó bài vẫn do tài khoản khác có caption đăng.`);
    if (copy) lines.push(`${copy} bài chưa có caption cho ${esc(accName(to))}, app chép tạm caption đang có. Nên sửa lại cho khác giọng.`);
    if (empty) lines.push(`${empty} bài chưa có caption nào, cần viết trước khi đăng.`);
    if (acc) lines.push(`${esc(accName(to))} hôm nay đã đăng ${acc.today}/${acc.cap} nhóm. Mức này giữ nguyên, bài dư xếp sang ngày sau.`);
    lines.push(`Bài đã lên nhóm vẫn được up và trả lời bằng ${esc(accName(from))}.`);
    dlg.querySelector('.pm-note').innerHTML = lines.map(t => `<li>${t}</li>`).join('');
    const all = dlg.querySelector('[data-pm=all]');
    if (all) {
      all.checked = !!view.length && view.every(j => picked.has(j.id));
      all.indeterminate = !all.checked && view.some(j => picked.has(j.id));
    }
    const go = dlg.querySelector('[type=submit]');
    go.disabled = !jobs.length || !to;
    go.textContent = jobs.length ? `Chuyển ${jobs.length} bài sang ${accName(to)}` : 'Chọn bài cần chuyển';
  }
  function draw() {
    dlg.innerHTML = `<form>
      <h3 id="pm_title">Chuyển tài khoản đăng</h3>
      <div class="pm-accs"><label>Từ<select data-pm="from" ${only ? 'disabled' : ''}>${options(from)}</select></label>
        <span aria-hidden="true">→</span><label>Sang<select data-pm="to">${options(to, from)}</select></label></div>
      ${only ? '' : `<div class="pm-tools"><label class="pm-all"><input type="checkbox" data-pm="all"> Chọn hết</label>
        <input type="search" data-pm="find" placeholder="Tìm tên bài" aria-label="Tìm bài cần chuyển" value="${esc(query)}"></div>`}
      <div class="pm-list"></div>
      <ul class="pm-note"></ul>
      <p role="alert"></p>
      <div class="pm-actions"><button type="button" class="btn" data-pm="close">Huỷ</button><button type="submit" class="btn pri"></button></div>
    </form>`;
    list();
  }
  function start(id = 0) {
    const accs = PO.settings.accs;
    if (accs.length < 2) return flash('Cần ít nhất hai tài khoản để chuyển bài.', 5000, true);
    const job = id && PO.jobs.find(j => j.id === id);
    if (id && !job) return;
    only = id; query = '';
    from = job ? job.acc : document.querySelector('#po_account').value || accs[0].id;
    to = accs.find(a => a.id !== from).id;
    picked = new Set(id ? [id] : []);
    draw();
    dlg.showModal();
  }
  dlg.addEventListener('change', e => {
    const el = e.target, what = el.dataset.pm;
    if (what === 'from') {
      from = el.value; picked.clear();
      if (to === from) to = PO.settings.accs.find(a => a.id !== from).id;
      draw(); dlg.querySelector('[data-pm=from]').focus();
    } else if (what === 'to') { to = el.value; foot(); }
    else if (what === 'all') { for (const j of shown()) el.checked ? picked.add(j.id) : picked.delete(j.id); list(); }
    else if (el.closest('.pm-row')) { el.checked ? picked.add(+el.value) : picked.delete(+el.value); foot(); }
  });
  dlg.addEventListener('input', e => { if (e.target.dataset.pm === 'find') { query = e.target.value; list(); } });
  dlg.addEventListener('click', e => { if (e.target.dataset.pm === 'close' && !busy) dlg.close(); });
  dlg.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  dlg.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    try {
      await ButtonUI.run(e.submitter || dlg.querySelector('[type=submit]'), async () => {
        const r = await api('/api/post/job/acc', 'POST', { ids: chosen().map(j => j.id), to }, true);
        await loadPost();
        const left = r.skipped.map(s => `${s.title}: ${s.why}`).join(' · ');
        if (!r.moved.length) { list(); dlg.querySelector('[role=alert]').textContent = 'Chưa chuyển được. ' + left; return; }
        dlg.close();
        flash(`Đã chuyển ${r.moved.length} bài sang ${accName(to)}` + (left ? `. Còn lại: ${left}` : ''), left ? 9000 : 4000, !!left);
      });
    } catch (err) { dlg.querySelector('[role=alert]').textContent = err.message; }
    finally { busy = false; }
  });
  return { open: start };
})();

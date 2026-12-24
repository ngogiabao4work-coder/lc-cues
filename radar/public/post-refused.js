'use strict';

// Bài bị nhiều nhóm từ chối: nhóm nào, chỗ nào đáng nghi, bản sửa gợi ý. Mở từ Trang chủ và từ danh sách Bài đăng.
window.postRefused = (() => {
  const dlg = document.createElement('dialog');
  dlg.className = 'kg-dialog rf-dialog';
  dlg.setAttribute('aria-labelledby', 'rf_title');
  let items = [], first = 0, busy = false;

  const why = s => s.share === null ? 'Hay bị nhóm từ chối.' : s.share < 0.01 ? `Không bài nào trong ${s.compared} bài đang lên có điểm này.`
    : `Chỉ ${Math.round(s.share * 100)}% trong ${s.compared} bài đang lên có điểm này.`;
  const group = g => `<li>${g.link ? `<a href="${esc(g.link)}" target="_blank" rel="noopener">${esc(g.name)}</a>` : esc(g.name)}<small class="mut">${esc(g.acc)}${g.reason ? ' · ' + esc(g.reason) : g.blocked ? ' · Facebook không cho bấm Đăng' : ' · Nhóm không ghi lý do'}</small></li>`;
  function card(r) {
    const suggest = Object.entries(r.suggest);
    return `<div class="rf-item" data-id="${r.id}"><h4>${esc(r.title)}</h4>
      <p class="mut">Đã dừng riêng món này từ ${hm(r.at)}. Các món khác vẫn đăng.</p>
      <details ${r.groups.length <= 4 ? 'open' : ''}><summary>${r.groups.length} nhóm từ chối</summary><ul class="rf-groups">${r.groups.map(group).join('')}</ul></details>
      ${r.suspects.length ? `<b>Chỗ đáng nghi trong bài</b><ul class="rf-why">${r.suspects.map(s => `<li><b>${esc(s.label)}.</b> ${why(s)} ${esc(s.fix)}</li>`).join('')}</ul>`
        : `<p>Chữ trong bài giống các bài đang lên, nên chỗ đáng nghi là ${r.noPhoto ? 'bài không có ảnh' : 'ảnh hoặc loại món'}. Em mở một nhóm ở trên xem lý do trước khi đăng tiếp.</p>`}
      ${suggest.map(([acc, text]) => `<div class="rf-fix"><b>Bản sửa gợi ý${suggest.length > 1 ? ' · ' + esc(accName(acc)) : ''}</b><pre>${esc(text)}</pre></div>`).join('')}
      <div class="rf-do">${suggest.length ? `<button type="button" class="btn pri" data-rf="fix">Dùng bản sửa và đăng tiếp</button>` : ''}
        <button type="button" class="btn ${suggest.length ? '' : 'pri'}" data-rf="edit">Tự sửa bài</button>
        <button type="button" class="btn" data-rf="resume">Giữ nguyên, đăng tiếp</button></div></div>`;
  }
  function draw() {
    const rows = first ? [...items].sort((a, b) => (b.id === first) - (a.id === first)) : items;
    dlg.innerHTML = `<div class="rf-head"><h3 id="rf_title">Bài bị nhiều nhóm từ chối</h3><button type="button" class="btn" data-rf="close" aria-label="Đóng">${svgIco('x')}</button></div>
      ${rows.length ? rows.map(card).join('') : '<p>Không còn bài nào bị dừng.</p>'}`;
  }
  async function open(id = 0) {
    first = id;
    items = (await api('/api/post/refused', 'GET', null, true)).items;
    draw();
    if (!dlg.isConnected) document.body.append(dlg);
    if (!dlg.open) dlg.showModal();
  }
  async function send(button, id, fix) {
    busy = true;
    try { items = (await ButtonUI.run(button, () => api('/api/post/refused', 'POST', { id, fix }, true))).items; }
    catch (e) { return flash('Chưa lưu được: ' + e.message, 6000, true); }
    finally { busy = false; }
    flash(fix ? 'Đã đổi caption, món này được đăng lại' : 'Món này được đăng lại');
    if (items.length) { draw(); dlg.querySelector('[data-rf=close]').focus(); } else dlg.close();
    if (tab === 'home') homePanel.open(); else loadPost(true);
  }
  dlg.addEventListener('click', async e => {
    const button = e.target.closest('[data-rf]');
    if (!button || busy) return;
    const act = button.dataset.rf, id = Number(button.closest('.rf-item')?.dataset.id);
    if (act === 'close') return dlg.close();
    if (act !== 'edit') return send(button, id, act === 'fix');
    dlg.close();
    show('post', 'jobs');
    await loadPost(true);
    poEdit(id);
  });
  dlg.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  return { open: id => open(id).catch(e => flash('Chưa đọc được danh sách: ' + e.message, 6000, true)) };
})();

'use strict';

// Lịch sử gửi → Bài quá 1 tháng: xem trước bài nào sẽ bị xoá, bật hoặc tắt tự xoá, và những bài em phải tự xoá.
window.postExpire = (() => {
  const box = $('#po_expire'), body = $('#px_body');
  let seq = 0, data = null;
  const day = at => new Date(at).toLocaleDateString('vi-VN');
  const total = () => data.accounts.reduce((n, a) => n + a.waiting, 0);
  const line = (r, extra) => `<li><a href="${esc(r.link)}" target="_blank" rel="noopener">${esc(r.title || 'Bài cũ')}</a><small>${esc([r.group, r.acc, ...extra].filter(Boolean).join(' · '))}</small></li>`;

  function draw() {
    const waiting = total(), days = Math.max(0, ...data.accounts.map(a => Math.ceil(a.waiting / data.perDay)));
    const held = data.accounts.filter(a => a.waiting);
    body.innerHTML = `<p>${waiting ? `<b>${waiting} bài</b> đã lên quá ${data.days} ngày.` : `Không có bài nào quá ${data.days} ngày.`}${data.done ? ` Đã xoá ${data.done} bài trong 30 ngày qua.` : ''}</p>
      <label class="px-on"><input type="checkbox" id="px_on" ${data.on ? 'checked' : ''}> Tự xoá trên Facebook</label>
      <p class="mut">Mỗi tài khoản xoá tối đa ${data.perDay} bài một ngày, cách nhau ít nhất 25 phút, món đã bán trước.${waiting ? ` Xoá hết số đang có mất khoảng ${days} ngày.` : ''} Tài khoản bị Facebook cảnh báo thì ngừng xoá 7 ngày.</p>
      ${data.on && !data.auto ? '<p class="warnline">Đang tắt tự chạy nên chưa xoá bài nào.</p>' : ''}
      ${held.length ? `<ul>${held.map(a => `<li><b>${esc(a.name)}</b><small>${a.waiting} bài${data.on ? ` · hôm nay xoá ${a.today}/${data.perDay}` : ''}${a.why ? ' · ' + esc(a.why) : ''}</small></li>`).join('')}</ul>` : ''}
      ${data.stuck.length ? `<div><b>Radar chưa xoá được</b><ul>${data.stuck.map(r => line(r, [r.note, r.final ? 'em tự xoá giúp' : 'vài ngày nữa thử lại'])).join('')}</ul></div>` : ''}
      ${data.soon.length ? `<details><summary>Các bài sẽ xoá trước</summary><ul>${data.soon.map(r => line(r, [day(r.at), r.sold ? 'món đã bán' : ''])).join('')}</ul></details>` : ''}`;
  }
  async function load() {
    const request = ++seq;
    if (!data) body.textContent = 'Đang đọc…';
    try {
      const next = await api('/api/post/expire', 'GET', null, true);
      if (request !== seq) return;
      data = next;
      draw();
    } catch { if (request === seq && !data) body.textContent = 'Chưa đọc được. Đóng rồi mở lại mục này.'; }
  }
  body.addEventListener('change', async e => {
    if (e.target.id !== 'px_on') return;
    const input = e.target, on = input.checked;
    if (on && !confirm(`Cho Radar tự xoá bài quá ${data.days} ngày trên Facebook?\n\nĐang có ${total()} bài. Bài đã xoá không lấy lại được, bình luận của khách dưới bài cũng mất theo.`)) { input.checked = false; return; }
    input.disabled = true;
    seq++;
    try { data = await api('/api/post/expire', 'POST', { on }, true); }
    catch (err) { input.checked = !on; input.disabled = false; return flash('Chưa lưu được: ' + err.message, 6000, true); }
    draw();
    $('#px_on').focus({ preventScroll: true });
    flash(on ? 'Đã bật tự xoá bài quá 1 tháng' : 'Đã tắt tự xoá');
  });
  box.addEventListener('toggle', () => { if (box.open) load(); });
  return { load };
})();

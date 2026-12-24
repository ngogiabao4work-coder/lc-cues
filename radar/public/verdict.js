'use strict';

// Câu kết luận ở đầu Thị trường và Chấm điểm nhóm. Chỉ đọc lại số hai màn đó đã tải, không tính cách khác.
const verdict = (() => {
  const LOW = 5;   // dưới ngần này bài cần mua thì chưa kết luận
  const names = (list, text) => list.slice(0, 3).map(text).join(', ');
  const row = (label, text) => `<div><dt>${label}</dt><dd>${text}</dd></div>`;

  function market(t, days) {
    const k = t.kpi, p = t.prev, buy = p.MUA ? Math.round((k.MUA - p.MUA) / p.MUA * 100) : 0;
    const model = m => `<b>${esc(m.model)}</b> (${m.MUA} tìm, ${m.BAN} bán)`;
    const wanted = (t.mine || []).filter(m => m.MUA >= 2);
    $('#mk_verdict').innerHTML = k.MUA < LOW
      ? row('Nhu cầu', `Chưa đủ số liệu: ${days} ngày qua mới thấy ${k.MUA} bài cần mua.`)
      : row('Nhu cầu', `${k.MUA} bài cần mua, ${k.BAN} bài bán trong ${days} ngày` +
          (t.prevComplete && buy ? `. Người tìm mua ${buy > 0 ? 'tăng' : 'giảm'} ${Math.abs(buy)}% so với kỳ trước` : '') + '.') +
        row('Nên gom', t.scarce?.length ? names(t.scarce, model) : 'Chưa có model nào nhiều người tìm mà ít người bán.') +
        row('Hàng em có', wanted.length ? names(wanted, model) : 'Chưa thấy nhiều người tìm model đang có trong Kho.');
  }
  function groups(ok, min) {
    const best = [...ok].sort((a, b) => b.score - a.score), low = ok.filter(g => g.score < min).length;
    const link = g => `<a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.name)}</a> (${g.score})`;
    $('#gs_verdict').innerHTML = !ok.length ? row('Kết luận', 'Chưa nhóm nào đủ dữ liệu để chấm. Radar vẫn đang quét thêm.')
      : row('Nhiều khách nhất', names(best, link)) +
        row('Nên xem lại', low ? `<b>${low}</b> nhóm dưới ${min} điểm.` : `Không có nhóm nào dưới ${min} điểm.`);
  }
  return { market, groups };
})();

/* Hộp đổi ảnh của một món trong bài tổng: ảnh trong khung, ảnh riêng, thứ tự, cây chính.
   read() trả trạng thái mới nhất của món, act là các việc post-tong.js làm khi Long bấm. */
(() => {
  const KINDS = { frame: 'Ảnh trong khung', own: 'Ảnh riêng' };
  function open(read, act) {
    const dlg = document.createElement('dialog');
    dlg.id = 'pt_swap';
    dlg.setAttribute('aria-labelledby', 'pt_swap_title');
    function draw() {
      const s = read();
      if (!s) return dlg.close();
      const focus = document.activeElement?.dataset.do, now = s.now[s.kind];
      dlg.innerHTML = `<h3 id="pt_swap_title">${esc(s.title)}</h3>
        <div class="pt-swap-kind">${Object.entries(KINDS).map(([k, name]) => `<button type="button" class="btn ${k === s.kind ? 'pri' : ''}" data-do="kind:${k}" aria-pressed="${k === s.kind}">${name}</button>`).join('')}</div>
        <div class="pt-swap-photos">${s.photos.map((p, i) => {
          const tag = [p.rel === now && 'Đang dùng', p.rel === s.best?.[s.kind] && 'Máy chọn'].filter(Boolean).join(' · ');
          return `<button type="button" data-do="use:${i}" aria-pressed="${p.rel === now}" aria-label="Ảnh ${i + 1}"><img src="${esc(p.src)}" alt="">${tag ? `<span>${tag}</span>` : ''}</button>`;
        }).join('')}</div>
        <div class="pt-swap-do"><button type="button" class="btn" data-do="move:-1" ${s.first ? 'disabled' : ''}>Lên trước</button><button type="button" class="btn" data-do="move:1" ${s.last ? 'disabled' : ''}>Ra sau</button>
          ${s.hero === null ? '' : `<button type="button" class="btn" data-do="hero" ${s.hero ? 'disabled' : ''}>Đặt làm cây chính</button>`}
          <button type="button" class="btn danger" data-do="remove">Bỏ món</button><button type="button" class="btn pri" data-do="close">Xong</button></div>`;
      if (focus) dlg.querySelector(`[data-do="${focus}"]:enabled`)?.focus({ preventScroll: true });
    }
    dlg.onclick = e => {
      if (e.target === dlg) return dlg.close();
      const [what, value] = e.target.closest('[data-do]')?.dataset.do.split(':') || [];
      if (!what) return;
      if (what === 'close') return dlg.close();
      act[what](what === 'use' ? read().photos[value].rel : what === 'move' ? +value : value);
      draw();
    };
    dlg.onclose = () => dlg.remove();
    document.body.append(dlg);
    draw();
    dlg.showModal();
  }
  window.tongPick = { open };
})();

'use strict';

/* Caption nháp soạn theo thông tin kho, dùng chung cho Chờ lên bài và Tạo bài.
   Chỉ điền ô đang trống. Đổi món thì chỉ thay phần còn y nguyên như máy điền. */
const postDraft = (() => {
  const box = $('#pe_cap'), hint = $('#pe_draft_hint');
  let picks = 0;
  const read = acc => (acc === poCapAcc ? box.value : poEd.captions[acc]) || '';
  function write(acc, text) {
    poEd.captions[acc] = text;
    if (acc === poCapAcc) box.value = text;
  }
  function say(text = '', warn = false) {
    hint.hidden = !text;
    hint.className = warn ? 'warnline' : 'mut';
    hint.textContent = text;
  }
  // title: tên món do máy điền, để lần đổi món sau biết ô tên có phải chữ Long gõ không.
  function fill(itemId, draft, title = '') {
    const added = {};
    for (const { id } of PO.settings.accs) {
      if (read(id).trim() || !draft?.captions[id]) continue;
      write(id, added[id] = CaptionCondition.withSlot(id, draft.captions[id]));
    }
    poEd.prefilled = { itemId, title, captions: added };
    const n = Object.keys(added).length;
    say(n ? `${n} caption theo thông tin kho đã điền sẵn. ${draft.warnings.join(' ') || 'Em có thể chỉnh lại trước khi lưu.'}` : '', !!draft?.warnings.length);
  }

  async function pick() {
    const editor = poEd, turn = ++picks, itemId = $('#pe_item').value, title = $('#pe_title');
    const old = editor.prefilled, changed = !!(old?.itemId ?? editor.itemId);
    for (const [acc, text] of Object.entries(old?.captions || {})) if (read(acc) === text) write(acc, '');
    const kept = changed && PO.settings.accs.some(a => read(a.id).trim());
    const name = PO.items.find(i => i.id === itemId)?.name || '', own = title.value.trim() && title.value !== old?.title;
    if (name && !own) { title.value = name; poGroupsPrev(); }
    fill(itemId, null, own ? '' : title.value);
    poCapTab(poCapAcc);
    if (itemId) {
      const draft = await api('/api/post/draft?' + new URLSearchParams({ itemId }), 'GET', null, true).catch(() => null);
      if (editor !== poEd || turn !== picks) return;
      if (draft) fill(itemId, draft, editor.prefilled?.title);
      else say('Chưa soạn được caption nháp. Chọn lại món để thử lại.', true);
      poCapTab(poCapAcc);
    }
    if (kept) say(('Em vừa đổi món. Soát lại các caption đã sửa trước khi lưu. ' + hint.textContent).trim(), true);
  }
  return { fill, pick };
})();

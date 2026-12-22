'use strict';

window.captionMaker = (() => {
  const dialog = $('#rc_dialog'), preview = $('#rc_preview'), hint = $('#rc_hint');
  const copy = $('#rc_copy'), use = $('#rc_use'), undo = $('#rc_undo');
  const keys = ['name', 'shaft', 'pin', 'condition', 'included', 'extra', 'price', 'manual'];
  const fields = Object.fromEntries(keys.map(k => [k, $('#rc_' + k)]));
  const drafts = new WeakMap();
  let active;

  // Chỉ lưu các ô công khai đã dùng khi bài được lưu thành công trên máy này.
  const key = id => 'lc-caption-v1-' + id;
  function restored(id, source) {
    if (!id) return;
    try {
      const data = JSON.parse(localStorage.getItem(key(id)));
      if (data?.source === source) return data.fields;
    } catch { /* Vẫn soạn được khi trình duyệt không cho lưu. */ }
  }
  function saved(editor, id, source) {
    const draft = drafts.get(editor);
    if (!id || !draft?.used || draft.source !== source) return;
    try {
      localStorage.setItem(key(id), JSON.stringify({ source, fields: draft.used }));
    } catch { /* Không cản việc lưu bài. */ }
  }
  function read() {
    return Object.fromEntries(keys.map(k => [k, fields[k].value.trim()]));
  }
  function open(editor, acc, target, source, item, bundle) {
    const kg = editor.kind === 'kygui';
    const manual = !source && !kg;
    let draft = drafts.get(editor);
    if (!draft || draft.source !== source) {
      const price = kg ? editor.price : item?.price;
      const initial = { name: item?.name || '', price: bundle || (editor.currentPrice?.dang ?? price) > 0 ? 'mx' : 'none' };
      draft = { source, fields: restored(editor.id, source) || initial, next: RandomCaption.sequence(bundle), history: new Map() };
      drafts.set(editor, draft);
    }
    for (const k of keys) fields[k].value = draft.fields[k] || '';
    const noPrice = fields.price.querySelector('[value="none"]');
    noPrice.hidden = noPrice.disabled = bundle;
    if (bundle && fields.price.value === 'none') fields.price.value = 'mx';
    if (manual) fields.price.value = 'none';
    $('#rc_specs').hidden = bundle;
    $('#rc_linked').hidden = manual;
    $('#rc_custom').hidden = !manual;
    $('#rc_name_label').textContent = bundle ? 'Tiêu đề chung (tùy chọn)' : 'Tên đăng bán';
    fields.name.placeholder = bundle ? 'Ví dụ ngọn và chuôi lẻ' : 'Ví dụ ngọn carbon';
    $('#rc_target').textContent = accName(acc) + ' · ' + (bundle ? 'Bài tổng' : kg ? 'Ký gửi' : 'Bài lẻ');
    use.textContent = target.value.trim() ? 'Thay caption' : 'Dùng caption';
    const previous = draft.history.get(acc);
    undo.hidden = !previous || previous.after !== target.value;
    active = { draft, target, acc, bundle, manual, editor, kg, syntax: false, values: new Map() };
    $('#rc_results').textContent = '';
    $('#rc_suggest').disabled = false;
    if (draft.account !== acc) draft.layout = draft.next();
    draft.account = acc;
    render();
    dialog.showModal();
    fields.name.focus();
    fields.name.select();
  }

  // Một yêu cầu nội bộ cho mỗi kiểu giá. Gõ chữ và Random không gọi máy chủ.
  function sample(state, mode) {
    const { bundle, editor, kg, draft } = state;
    const token = bundle ? (mode === 'mx' ? '{ds}' : '{ds chi tiết}') : (mode === 'mx' ? '{giá mx}' : '{giá}');
    if (bundle && !editor.members.length) return { value: 'Chọn món trong bài tổng', pending: true };
    if (!state.values.has(mode)) {
      state.values.set(mode, { value: '…', pending: true });
      const request = bundle ? { kind: 'tong', members: editor.members.map(({ itemId, label, note, showPrice }) => ({ itemId, label, note, showPrice })), lineTemplate: editor.lineTemplate }
        : kg ? { kind: 'kygui', price: editor.currentPrice?.dang ?? editor.price } : { itemId: draft.source };
      api('/api/post/preview', 'POST', { ...request, caption: token }, true).then(result => {
        if (active !== state) return;
        state.values.set(mode, !bundle && !result.price ? { value: 'Chưa có giá đăng', missing: true }
          : { value: result.samples[0] });
        render();
      }).catch(() => {
        if (active !== state) return;
        state.values.set(mode, { value: 'Chưa đọc được giá', missing: true });
        render();
      });
    }
    return state.values.get(mode);
  }
  function render() {
    const state = active, { draft, manual, bundle, syntax } = state;
    const data = read();
    draft.fields = data;
    const amount = manual && data.manual ? saleInput.priceVnd(data.manual) : null;
    const invalid = manual && !!data.manual && !amount;
    fields.manual.setAttribute('aria-invalid', String(invalid));
    const value = !manual && data.price !== 'none' ? sample(state, data.price) : {};
    const raw = RandomCaption.build(amount ? { ...data, price: 'exact' } : data, draft.layout, bundle);
    state.caption = amount ? raw.replace('{giá}', amount % 1000 ? amount.toLocaleString('vi-VN') + 'đ' : saleInput.formatPrice(amount)) : raw;
    const text = syntax ? state.caption : RandomCaption.example(state.caption, value.value);
    preview.textContent = text || 'Nhập tên món để bắt đầu.';
    preview.classList.toggle('rc-empty', !text);
    preview.scrollTop = 0;
    $('#rc_plain').setAttribute('aria-pressed', String(!syntax));
    $('#rc_syntax').setAttribute('aria-pressed', String(syntax));
    use.disabled = !state.caption || invalid || !!value.missing || !!value.pending;
    copy.disabled = use.disabled;
    copy.textContent = 'Sao chép';
    hint.textContent = invalid ? 'Kiểm tra giá bán, ví dụ 2m5 hoặc 950k.'
      : value.missing ? value.value + (bundle ? '.' : '. Chọn “Không ghi giá” hoặc cập nhật giá đăng.')
      : bundle && !state.editor.members.length ? 'Thêm món vào bài tổng trước khi dùng caption.'
      : syntax ? 'Radar chọn một cách viết trong mỗi nhóm {a|b} khi đăng.'
      : 'Dùng caption sẽ chèn cả cú pháp vào ô soạn. Em vẫn có thể sửa trước khi lưu.';
  }
  function apply(revert) {
    const { draft, acc, target, caption, bundle, editor } = active;
    if (!target.isConnected || (!bundle && (poEd !== editor || poCapAcc !== acc))) return dialog.close();
    if (revert) {
      const last = draft.history.get(acc);
      if (!last || last.after !== target.value) return;
      target.value = last.before;
      if (draft.used === last.fields) draft.used = last.prior;
      draft.history.delete(acc);
    } else {
      const fields = read();
      draft.history.set(acc, { before: target.value, after: caption, fields, prior: draft.used });
      draft.used = fields;
      if (!bundle && !editor.id && !$('#pe_title').value.trim()) $('#pe_title').value = fields.name;
      target.value = caption;
    }
    dialog.close();
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.focus();
  }

  $('#rc_fields').oninput = render;
  $('#rc_plain').onclick = () => { active.syntax = false; render(); };
  $('#rc_syntax').onclick = () => { active.syntax = true; render(); };
  $('#rc_random').onclick = () => {
    const draft=active.draft, previous=draft.layout;
    do { draft.layout=draft.next(); } while (draft.layout===previous);
    $('#rc_results').textContent='';
    render();
  };
  $('#rc_suggest').onclick = async () => {
    const state=active, button=$('#rc_suggest'), results=$('#rc_results');
    button.disabled=true;
    results.textContent='Đang đọc kết quả 90 ngày…';
    const layout=state.draft.layout;
    try {
      const key=state.bundle?'caption:bundle':'caption:single';
      const {suggestion:s}=await api('/api/post/insights?days=90&key='+key,'GET',null,true);
      if(state!==active)return;
      if(!s) {
        results.textContent='Chưa có mẫu đủ 5 bài đã lên và 2 khách có mã hỏi trên ít nhất 2 bài trong 90 ngày.';
        return;
      }
      if(layout!==state.draft.layout) { results.textContent=''; return; }
      state.draft.layout=s.layout;
      results.textContent=`Mẫu gợi ý trong 90 ngày có ${s.engaged}/${s.live} bài được hỏi, ${s.buyers} khách có mã.`;
      render();
    } catch {
      if(state===active)results.textContent='Chưa tải được lượt hỏi. Bấm để thử lại.';
    } finally {
      if(state===active)button.disabled=false;
    }
  };
  $('#rc_close').onclick = () => dialog.close();
  dialog.onclose = () => { if (!dialog.open) active = null; };
  use.onclick = () => apply(false);
  undo.onclick = () => apply(true);
  copy.onclick = async () => {
    const state = active, text = preview.textContent;
    try {
      await navigator.clipboard.writeText(text);
      if (active === state && preview.textContent === text) copy.textContent = 'Đã chép';
    } catch {
      if (active === state) hint.textContent = 'Chọn nội dung rồi nhấn Ctrl+C để sao chép.';
    }
  };
  return {
    openSingle() {
      const id = $('#pe_item').value;
      open(poEd, poCapAcc, $('#pe_cap'), id, PO.items.find(i => i.id === id), false);
    },
    openBundle(editor, acc, target) { open(editor, acc, target, 'tong', null, true); },
    saved,
  };
})();

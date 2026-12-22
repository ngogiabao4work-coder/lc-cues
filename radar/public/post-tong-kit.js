/* Mẫu bài tổng theo loại hàng, và phần sửa từng dòng món. Hộp thoại chính ở post-tong.js. */
const tongKit = (() => {
  // Loại · tên nút · câu mở đầu · bố cục caption
  const TYPES = [['all', 'Tổng hợp', '', 5], ['chuoi', 'Chuôi', 'Chuôi đang có sẵn', 5], ['ngon', 'Ngọn', 'Ngọn đang có sẵn', 1], ['pha', 'Phá', 'Gậy phá đang có sẵn', 4],
    ['nhay', 'Nhảy', 'Gậy nhảy đang có sẵn', 4], ['pha nhay', 'Phá nhảy', 'Gậy phá nhảy đang có sẵn', 1], ['bao', 'Bao', 'Bao đựng gậy đang có sẵn', 5], ['nguyen bo', 'Nguyên bộ', 'Nguyên bộ đang có sẵn', 1]];
  const EMPTY = { cats: {}, captions: {}, look: {} };
  let kit = EMPTY;
  const at = type => TYPES.find(t => t[0] === type) || TYPES[0];
  const nameOf = type => at(type)[1];
  const send = async body => Object.assign(kit, await api('/api/post/tong-kit', 'POST', body, true));
  return {
    get look() { return kit.look; },
    load: async () => { kit = await api('/api/post/tong-kit', 'GET', null, true).catch(() => EMPTY); },
    nameOf,
    typeOf: id => kit.cats[id] || '',
    saved: type => !!kit.captions[type],
    caption: type => kit.captions[type] || RandomCaption.build({ name: at(type)[2], price: 'mx' }, at(type)[3], true),
    /* Các món cùng một loại thì là bài của loại đó, còn lại là bài tổng hợp. */
    guess(ids) { const found = new Set(ids.map(id => kit.cats[id])); return found.size === 1 && at([...found][0])[0] || 'all'; },
    keepCaption: (type, caption) => send({ type, caption }),
    keepLook: look => send({ look }),
    /* Chỉ hiện loại còn hàng trong Kho. */
    tabs(items, now) {
      const count = {};
      for (const i of items) if (i.status === 'Còn hàng') { count[kit.cats[i.id]] = (count[kit.cats[i.id]] || 0) + 1; }
      return TYPES.filter(([key]) => key === 'all' || count[key] || key === now).map(([key, name]) =>
        `<button type="button" class="btn btn-sm" data-pt-type="${key}" aria-pressed="${key === now}">${name}${key === 'all' ? '' : ` <small>${count[key] || 0}</small>`}</button>`).join('');
    },
    lines: (members, template, itemOf) => members.map((m, i) => `<div class="pt-line"><b>${i + 1}</b><textarea rows="1" maxlength="400" data-pt-line="${esc(m.itemId)}" aria-label="Dòng món ${i + 1}">${esc(m.line || tongCaption.draft(template, m, itemOf(m)))}</textarea>
      <button type="button" class="btn btn-sm" data-pt-unline="${esc(m.itemId)}" ${m.line ? '' : 'hidden'}>Về mẫu</button></div>`).join('')
  };
})();

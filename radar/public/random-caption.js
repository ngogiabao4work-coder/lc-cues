'use strict';

// Chỉ các mẫu dưới đây tạo cú pháp. Mỗi ô người dùng nhập là văn bản thuần.
const RandomCaption = (() => {
  const clean = value => String(value ?? '').normalize('NFC').replace(/[{}|]/g, c =>
    ({ '{': '(', '}': ')', '|': '·' })[c]).replace(/\s+/gu, ' ').trim();
  const lines = (...parts) => parts.filter(Boolean).join('\n');
  const group = (...parts) => parts.filter(Boolean).join(' · ');
  const single = [
    ({ name, specs, price, more }) => lines(
      '{🎱|✨|📌} ' + name, specs, more, price && '{Em để|Giá} ' + price,
      '{Anh em cần thêm thông tin cứ nhắn em nhé.|Anh nào cần thì nhắn em ạ.}'),
    ({ name, compact, price, more }) => lines(
      '{Em pass|Em để lại} ' + name + (price ? ' • ' + price : ''), compact, more,
      '{Quan tâm thì nhắn em nha.|Cần xem kỹ chỗ nào anh cứ nhắn em.}'),
    ({ name, specs, price, more }) => lines(
      '{Anh nào đang tìm|Có anh em nào đang kiếm} ' + name + ' không ạ?',
      price && 'Em để ' + price + '.', more, specs, '{Nhắn em nhé.|Anh em hỏi thêm cứ nhắn em.}'),
    ({ name, compact, price, more }) => lines(
      (price ? price + '  /  ' : '') + name, more, compact,
      '{📩 Nhắn em nếu anh cần thêm thông tin.|📩 Anh em muốn xem kỹ cứ nhắn em.}'),
    ({ name, specs, price, more }) => lines(
      '{Em có|Bên em có} ' + name + (price ? ', giá ' + price : '') + '.',
      specs, more, '{Anh em cần gì cứ hỏi em ạ.|Anh cần thêm chi tiết thì nhắn em nha.}'),
    ({ name, compact, price, more }) => lines(
      name + ' {⚜️|🎱|✨}', compact, price && '🏷️ ' + price, more,
      '{Anh nào muốn xem thêm thì nhắn em.|Anh em quan tâm nhắn em nhé.}'),
  ];
  const bundles = [
    '{Em gửi danh sách|Em lên bài} cho anh em tham khảo.',
    '{Anh em đang tìm món nào ạ?|Anh em xem thử có món nào hợp không nha.}',
    '{🎱|📌} Danh sách em đang bán',
    '{Em gom lại một bài cho anh em dễ xem.|Em tổng hợp lại cho anh em tiện chọn.}',
    '{Anh em xem theo số giúp em nhé.|Anh em chọn theo số bên dưới nha.}',
    '{Mời anh em xem qua|Anh em tham khảo} danh sách bên em.',
  ];

  function build(input, layout, bundle = false) {
    const name = clean(input.name), extra = clean(input.extra);
    if (bundle) {
      const list = input.price === 'exact' ? '{ds chi tiết}' : '{ds}';
      const end = '{Ưng số nào anh nhắn em số đó nhé.|Anh em cần thêm thông tin cứ gửi em số món nha.}';
      return lines(name, bundles[layout], layout % 2 && extra, list, layout % 2 === 0 && extra, end);
    }
    if (!name) return '';
    const pin = clean(input.pin).replace(/^ren\s+/iu, '');
    const shaft = clean(input.shaft).replace(/^ngọn\s+/iu, '');
    const condition = clean(input.condition), included = clean(input.included);
    const specs = [shaft && 'Ngọn ' + shaft, pin && 'Ren ' + pin, condition && 'Tình trạng: ' + condition];
    const more = lines(included && 'Kèm ' + included, extra);
    const price = input.price === 'mx' ? '{giá mx}' : input.price === 'exact' ? '{giá}' : '';
    return single[layout]({ name, specs: lines(...specs), compact: group(...specs), price, more });
  }

  // Không lặp bố cục trước khi đi hết một vòng, kể cả tại ranh giới hai vòng.
  function sequence(bundle = false, random = Math.random) {
    const templates = bundle ? bundles : single;
    let bag = [], last;
    return () => {
      if (!bag.length) bag = templates.map((_, i) => i);
      const choices = bag.filter(i => i !== last);
      last = choices[Math.floor(random() * choices.length)];
      bag.splice(bag.indexOf(last), 1);
      return last;
    };
  }
  // Các mẫu chỉ có một cấp lựa chọn. Bản xem thử chọn nhánh đầu, như /post/preview.
  function example(syntax, value) {
    return syntax.replace(/\{([^{}]+)\}/gu, (_, field) => field.includes('|') ? field.split('|')[0] : value);
  }

  // Nhận mẫu qua câu kết riêng của bài lẻ hoặc tiêu đề và câu kết của bài tổng.
  const variants = line => {
    const match = line.match(/\{([^{}]+)\}/u);
    return match ? match[1].split('|').map(v=>line.replace(match[0],v)) : [line];
  };
  const endings = single.map((_,i) => variants(build({name:'x'}, i).split('\n').at(-1)));
  const headings = bundles.map(variants);
  const bundleEnd = variants(build({},0,true).split('\n').at(-1));
  function identify(text, bundle=false) {
    const parts = String(text || '').trim().split(/\r?\n/u);
    if (parts.length<2) return -1;
    if (!bundle) return endings.findIndex(list=>list.includes(parts.at(-1)));
    if (!bundleEnd.includes(parts.at(-1))) return -1;
    return headings.findIndex(list=>list.includes(parts[0]) || list.includes(parts[1]));
  }
  return { build, sequence, example, identify };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = RandomCaption;

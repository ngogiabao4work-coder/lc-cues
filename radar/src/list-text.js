'use strict';
/* Khung soạn của Facebook đổi "4. " ở đầu dòng thành danh sách tự đánh số khi dấu cách là chữ vừa gõ.
   Gõ liền dấu đầu dòng với chữ sau nó thì không bị đổi. */
const {normalizedCaption} = require('./publication-review');
const MARK = /^\s*(?:\d+[.)]|[-*+>]|#+)\s+/u;

/* Cắt dòng thành từng cụm để gõ. Cụm đầu luôn ôm hết dấu đầu dòng và ít nhất 2 chữ sau. Không cắt đôi emoji. */
function chunks(line, size) {
  const out = [], first = Array.from(line.match(MARK)?.[0] || '').length;
  for (let rest = Array.from(line), least = first && first + 2; rest.length; least = 0) out.push(rest.splice(0, Math.max(least, size())).join(''));
  return out;
}

const numbered = text => String(text || '').split(/\r?\n/).map(line => ({line, rest:line.replace(/^\s*\d+[.)]\s+/u, '')}));
/* Bài đang hiện còn chữ của món nhưng mất số đứng trước, tức là Facebook đã đổi thành danh sách. */
function lostNumber(shown, text) {
  const rows = String(shown || '').split(/\r?\n/).map(normalizedCaption);
  return numbered(text).some(({line, rest}) => {
    const all = normalizedCaption(line), words = normalizedCaption(rest);
    return line !== rest && words.length > 3 && rows.some(row => row.replace(/^\d+/, '').startsWith(words)) && !rows.some(row => row.includes(all));
  });
}
/* Caption đã chuẩn hoá, kèm các dạng thiếu một số, để đối soát vẫn nhận ra bài bị lỗi này. */
function shownForms(text) {
  const rows = numbered(text), join = skip => normalizedCaption(rows.map(({line, rest}, i) => i === skip ? rest : line).join('\n'));
  return [join(-1), ...rows.flatMap(({line, rest}, i) => line === rest ? [] : [join(i)])];
}
const FIX_NOTE = 'Sai số thứ tự: Facebook đã đổi dòng đánh số thành danh sách. Mở bài, bấm Chỉnh sửa rồi dán lại caption gốc. Nếu em đã tự đánh số lại thì bỏ qua.';
module.exports = {chunks, lostNumber, shownForms, FIX_NOTE};

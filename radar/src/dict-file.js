'use strict';
/* Đọc Cây sản phẩm (data/taxonomy.json). Tệp hỏng (mất điện, sửa tay sai) từng làm Kênh Facebook, Thị trường và Khám app cùng báo lỗi.
   Tệp hỏng được giữ lại với tên khác, rồi lấy bản lưu gần nhất còn đọc được, không có thì dùng bản gốc. */
const fs = require('node:fs');
const path = require('node:path');
const DEFAULT = path.join(__dirname, 'taxonomy.default.json');

function readDict(file) {
  const dict = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));   // Notepad có thể thêm BOM ở đầu tệp
  if (!dict || typeof dict !== 'object') throw new SyntaxError('Cây sản phẩm trống');
  return dict;
}
function lastGood(dir, validate) {
  const saved = path.join(dir, 'taxonomy-cu');
  const names = fs.existsSync(saved) ? fs.readdirSync(saved).filter(n => /^taxonomy-\d+-.*\.json$/.test(n)).sort().reverse() : [];
  for (const name of names) {
    try { const dict = readDict(path.join(saved, name)); validate(dict); return { dict, from: 'bản lưu gần nhất' }; } catch { }
  }
  return { dict: readDict(DEFAULT), from: 'bản gốc của app' };
}
function loadDict(dir, validate, log) {
  const file = path.join(dir, 'taxonomy.json');
  if (!fs.existsSync(file)) fs.copyFileSync(DEFAULT, file);
  try { return readDict(file); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; }   // tệp đang bận thì lần sau đọc lại, không thay
  const { dict, from } = lastGood(dir, validate), broken = 'taxonomy-hong-' + Date.now() + '.json', temp = file + '.moi';
  fs.writeFileSync(temp, JSON.stringify(dict, null, 1));
  fs.copyFileSync(file, path.join(dir, broken));
  fs.renameSync(temp, file);
  log('warn', `Cây sản phẩm bị hỏng nên Radar dùng ${from}. Tệp hỏng giữ ở ${broken}`);
  return dict;
}
module.exports = { readDict, loadDict };

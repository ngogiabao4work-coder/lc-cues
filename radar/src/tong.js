'use strict';
/* Chữ của từng món trong bài tổng: tên hiển thị, ghi chú, ẩn giá, mẫu dòng của {ds}. */
const caption = require('../public/tong-caption');
const prices = require('./price-sync');
const {readCaptionNote} = require('./caption-note');
const {specs} = require('./web/validate');

function invalid(message) {
  throw Object.assign(Error(message),{http:400});
}

function lineTemplate(value,issues) {
  const template = value || caption.standard, error = caption.check(template);
  if (error) invalid(error);
  const errors = issues(template);
  if (errors.length || prices.textHasPrice(template))
    invalid('Kiểm tra mẫu dòng. '+(errors.join(', ') || 'Dùng ô giá thay cho giá gõ tay.'));
  return template;
}

/* Dòng sửa riêng còn vướng gì. Tên món có thể chứa số giống giá nên bỏ tên ra trước khi dò. */
function lineIssue(line,names,issues) {
  const wrong = caption.checkLine(line), errors = wrong ? [wrong] : issues(line);
  if (errors.length) return errors.join(', ');
  const rest = names.filter(Boolean).reduce((text,name)=>text.replaceAll(name,''),line);
  return prices.textHasPrice(rest) ? 'có giá gõ tay. Dùng {giá mx} hoặc {giá} để app lấy giá từ Kho' : '';
}

function fields(raw,n,issues,name='') {
  const result = {};
  for (const [field,label,length] of [['label','Tên',80],['note','Ghi chú',300]]) {
    const value = String(raw[field]??'').trim();
    if (!value) continue;
    const message = label+' món '+n+' ';
    if (Array.from(value).length>length || /[\r\n]/.test(value))
      invalid(message+'tối đa '+length+' ký tự trên một dòng.');
    const errors = issues(value);
    if (errors.length) invalid(message+errors.join(', '));
    if (prices.textHasPrice(value) || prices.hasPriceSlot(value))
      invalid(message+'có giá gõ tay. Xoá giá đó, app tự lấy giá từ Kho.');
    result[field]=value;
  }
  if (raw.showPrice===false) result.showPrice=false;
  if (raw.keepTone===true) result.keepTone=true;
  const line = String(raw.line??'').normalize('NFC').trim();
  if (line) {
    const error = lineIssue(line,[name,result.label],issues);
    if (error) invalid('Dòng món '+n+' '+error+'.');
    result.line=line;
  }
  return result;
}

function previewMembers(members) {
  return members.slice(0,24).map((m,i)=>({
    n:i+1,itemId:String(m.itemId),photos:m.photos||[],own:String(m.own||''),
    label:String(m.label||'').trim(),note:String(m.note||'').trim(),showPrice:m.showPrice!==false,line:String(m.line||'').normalize('NFC').trim(),keepTone:m.keepTone===true
  }));
}

/* Chỉ món, số và ảnh mới làm đổi ảnh ghép. Sửa chữ thì dùng lại ảnh cũ. */
const pictures = members => (members||[]).map(({itemId,n,photos,own,keepTone})=>({itemId,n,photos,own:own||'',keepTone:!!keepTone}));
/* Ảnh riêng của món. Chưa chọn thì lấy ảnh đầu trong khung. */
const ownPhoto = m => m.own || m.photos[0];

async function suggest(db,root,params) {
  const item=db.db.prepare('SELECT id,status,price,webSpec FROM items WHERE id=?').get(params.get('itemId'));
  if (!item) throw Object.assign(Error('Chọn một món trong Kho.'),{http:404});
  let info;
  try { info=specs(JSON.parse(item.webSpec)); } catch { info={}; }
  const parts=[info.condition && info.condition+'%',info.conditionNote,info.joint,
    info.tipMm && info.tipMm+' mm',info.tip,info.material,info.size].filter(Boolean);
  let note=parts.join(' · ');
  if (!note) {
    const {captions}=await readCaptionNote(root,item);
    note=captions[params.get('acc')] || Object.values(captions).find(Boolean) || '';
  }
  return {note:note.replace(/\s+/g,' ').trim().slice(0,300)};
}

module.exports={lineTemplate,lineIssue,fields,previewMembers,pictures,ownPhoto,suggest};

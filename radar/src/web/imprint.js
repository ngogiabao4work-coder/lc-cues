'use strict';
const path = require('node:path');
const { createHash } = require('node:crypto');
const { specs, clean } = require('./validate');
const { webPrice } = require('./price');
const { VIDEO } = require('./video');

const VERSION = 1; // Đổi cách tính bên dưới thì tăng số này, dấu cũ thành "chưa rõ" thay vì báo cả kho lệch.
const labels = {code:'Đổi mã', name:'Đổi tên', specs:'Đổi thông số', photos:'Đổi ảnh', photoFiles:'Đổi ảnh',
  videos:'Đổi video', videoFiles:'Đổi video', profile:'Đổi hồ sơ kiểm tra', held:'Đổi tình trạng giữ cọc'};
const short = value => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0,12);
const money = price => price ? price.toLocaleString('vi-VN') : 'Hỏi giá';

// Điều kiện chung để một món có mặt trên web, dùng cho lúc dựng, link so sánh và Kho.
const publishable = row => !row.prefs.hidden && !!row.code && row.photos.length > 0;
const publicClips = row => row.sold ? [] : (row.clips || [])
  .filter(name => VIDEO.test(name) && !/[\\/:]/.test(name) && !row.prefs.excluded.includes(name)).slice(0,2);

const filesOf = (row, root) => [...row.photos, ...publicClips(row)].map(name => path.join(root,row.dir,name));

// Dấu của một món, tính thẳng từ dòng Kho. mark: cỡ và giờ sửa của tệp, để nhận ra ảnh thay cùng tên.
// Còn tệp chưa có thì phần đó là null, lúc so bỏ qua. Không tính updatedAt: sửa ô nội bộ
// trên Notion cũng đổi mốc này nhưng khách không thấy gì khác.
function imprint(row, root, mark) {
  const name = clean(row.name);
  if (row.sold) return {code:row.code, name, sold:true};
  const clips = publicClips(row);
  const contents = names => {
    const marks = names.map(file => [file,mark(path.join(root,row.dir,file))]);
    return marks.every(m => m[1]) ? short(marks) : null;
  };
  return {
    code:row.code, name, price:row.priceWeb || webPrice(row.price) || 0, specs:short(specs(row.specs)),
    photos:short([row.photos,Math.max(0,row.photos.indexOf(row.prefs.gridCover))]), photoFiles:contents(row.photos),
    videos:short([clips,row.prefs.videos]), videoFiles:contents(clips), profile:short(row.prefs.profile), held:row.held ? 1 : 0
  };
}

const imprints = (rows, root, mark) => Object.fromEntries(rows.filter(publishable).map(row => [row.id,imprint(row,root,mark)]));
const watched = (rows, root) => rows.filter(row => !row.sold && publishable(row)).flatMap(row => filesOf(row,root));

// Lúc đăng: gọi với đúng danh sách đem dựng, trước khi dựng, và luôn đọc lại tệp trên ổ.
async function capture(rows, root, marks) {
  const found = await marks.read(watched(rows,root));
  return imprints(rows,root,file => found.get(file));
}

// Lúc mở Kho: trả ngay theo những gì đã biết, phần tệp đọc tiếp ở nền.
function glance(rows, root, marks) {
  const checking = marks.check(watched(rows,root));
  return {checking, items:imprints(rows,root,marks.get)};
}

// Chỉ gọi sau khi bản đăng được xác nhận. Gắn với mã bản đăng để dấu của lần khác không bị dùng nhầm.
// Cây bị giữ lại máy thì ghi riêng lý do, kèm dấu lúc đó để sửa xong là hết báo.
function record(settings, items, problems = []) {
  const kept = {...items}, blocked = {};
  for (const {id,why} of problems) if (kept[id]) { blocked[id] = {why, mark:kept[id]}; delete kept[id]; }
  settings.set('publishedItems', {version:VERSION, hash:settings.get('published').hash, items:kept, blocked});
}
function saved(settings) {
  const last = settings.get('publishedItems');
  return last?.version === VERSION && last.hash === settings.get('published')?.hash ? last : null;
}
const recorded = settings => saved(settings)?.items || null;
const withheld = settings => saved(settings)?.blocked || {};

function difference(old, now) {
  if (old.sold) return 'Web còn ghi đã bán';
  const changes = new Set(old.price === now.price ? [] : ['Giá '+money(old.price)+' → '+money(now.price)]);
  for (const [key,text] of Object.entries(labels)) {
    if (old[key] != null && now[key] != null && old[key] !== now[key]) changes.add(text);
  }
  return [...changes].join(' · ');
}

// So cả Kho với bản đăng gần nhất. current: dấu hiện tại, null khi chưa đọc được Drive
// nên chỉ so tên và giá, không kết luận gì từ ảnh. unsure: lần đăng gần nhất chưa rõ kết quả.
function compare(rows, saved, current, unsure = '', blocked = {}) {
  const states = new Map(), gone = [], counts = {changed:0, new:0, hidden:0, gone:0}, sharing = new Map();
  for (const row of rows) if (publishable(row)) sharing.set(row.code,[...(sharing.get(row.code) || []),row]);
  const left = new Map(Object.entries(saved || {}));
  for (const row of rows) {
    // Đối chiếu bằng id: mã được dùng lại cho món khác không nhận nhầm dấu của món cũ.
    const old = left.get(row.id);
    left.delete(row.id);
    if (row.sold) {
      if (old && (!old.sold || row.prefs.hidden || current && !publishable(row))) gone.push({code:old.code, name:old.name});
      continue;
    }
    // live là 0 khi món đang trên web nhưng ghi Hỏi giá, null khi web không bán món này.
    const live = old && !old.sold ? old.price : null, next = row.priceWeb || webPrice(row.price) || null;
    const set = (state, why = '', price = next) => states.set(row.id,{state,live,next:price,why});
    const twins = (sharing.get(row.code) || []).filter(r => r !== row).map(r => r.name+(r.sold ? ' (đã bán)' : ''));
    const clash = twins.length ? 'Trùng mã #'+row.code+' với '+twins.join(', ') : '';
    if (row.prefs.hidden) {
      if (old) counts.hidden++;
      set('hidden', old ? unsure || 'Đã ẩn, web còn hiện' : '', null);
    } else if (current && !publishable(row)) {
      const lack = [!row.photos.length && 'ảnh', !row.code && 'mã'].filter(Boolean).join(' và ');
      if (old) counts.changed++;
      set(old ? 'changed' : 'blocked', (old ? 'Đăng lại sẽ gỡ khỏi web vì thiếu ' : 'Thiếu ')+lack+(clash && ' · '+clash), null);
    } else if (current && clash) {
      set('blocked',clash,null);
    } else if (unsure || !saved) {
      set('unknown', unsure || 'Chưa có lần đăng để so');
    } else if (current && !old && blocked[row.id] && !difference(blocked[row.id].mark,current[row.id])) {
      set('blocked','Chưa lên web: '+blocked[row.id].why,null);
    } else if (current && !old) {
      counts.new++;
      set('new');
    } else {
      const now = current?.[row.id] || {name:clean(row.name), price:next || 0};
      const why = old ? difference(old,now) : '';
      if (why) counts.changed++;
      set(why ? 'changed' : current ? 'live' : 'unknown', why || (current ? '' : 'Chưa đọc được thư mục ảnh'));
    }
  }
  for (const {code,name} of left.values()) gone.push({code,name});
  counts.gone = gone.length;
  return {states, gone, counts, pending:Object.values(counts).reduce((a,b) => a+b,0),
    duplicates:current ? [...sharing].filter(([,list]) => list.length > 1).map(([code]) => code) : []};
}
module.exports = { publishable, publicClips, capture, glance, record, recorded, withheld, compare };

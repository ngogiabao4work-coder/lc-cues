'use strict';
const fs = require('node:fs/promises'), path = require('node:path');
const { createHash } = require('node:crypto');
const { specs, clean } = require('./validate');
const { webPrice } = require('./price');
const { VIDEO } = require('./video');

const VERSION = 1; // Đổi cách tính bên dưới thì tăng số này, dấu cũ thành "chưa rõ" thay vì báo cả kho lệch.
const labels = {code:'Đổi mã', name:'Đổi tên', specs:'Đổi thông số', photos:'Đổi ảnh', videos:'Đổi video', profile:'Đổi hồ sơ kiểm tra'};
const short = value => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0,12);
const money = price => price ? price.toLocaleString('vi-VN') : 'Hỏi giá';

// Điều kiện chung để một món có mặt trên web, dùng cho lúc dựng, link so sánh và Kho.
const publishable = row => !row.prefs.hidden && !!row.code && row.photos.length > 0;
const publicClips = row => row.sold ? [] : (row.clips || [])
  .filter(name => VIDEO.test(name) && !/[\\/:]/.test(name) && !row.prefs.excluded.includes(name)).slice(0,2);

// Cỡ và giờ sửa để nhận ra ảnh thay cùng tên. null khi có tệp chưa đọc được, lúc đó không kết luận.
async function files(root, row, names) {
  try {
    return await Promise.all(names.map(async name => {
      const {size,mtimeMs} = await fs.stat(path.join(root,row.dir,name));
      return [name,size,Math.round(mtimeMs)];
    }));
  } catch { return null; }
}

// Dấu của một món, tính thẳng từ dòng Kho. Không tính updatedAt: sửa ô nội bộ
// trên Notion cũng đổi mốc này nhưng khách không thấy gì khác.
async function imprint(row, root) {
  const name = clean(row.name);
  if (row.sold) return {code:row.code, name, sold:true};
  const photos = await files(root,row,row.photos), clips = await files(root,row,publicClips(row));
  return {
    code:row.code, name, price:row.priceWeb || webPrice(row.price) || 0, specs:short(specs(row.specs)),
    photos:photos && short([photos,Math.max(0,row.photos.indexOf(row.prefs.gridCover))]),
    videos:clips && short([clips,row.prefs.videos]), profile:short(row.prefs.profile)
  };
}

// Dấu của mọi món đủ điều kiện lên web. Lúc đăng, gọi với đúng danh sách đem dựng và trước khi dựng.
async function capture(rows, root) {
  return Object.fromEntries(await Promise.all(rows.filter(publishable).map(async row => [row.id,await imprint(row,root)])));
}

// Chỉ gọi sau khi bản đăng được xác nhận. Gắn với mã bản đăng để dấu của lần khác không bị dùng nhầm.
function record(settings, items) {
  settings.set('publishedItems', {version:VERSION, hash:settings.get('published').hash, items});
}
function recorded(settings) {
  const saved = settings.get('publishedItems');
  return saved?.version === VERSION && saved.hash === settings.get('published')?.hash ? saved.items : null;
}

function difference(old, now) {
  if (old.sold) return 'Web còn ghi đã bán';
  const changes = old.price === now.price ? [] : ['Giá '+money(old.price)+' → '+money(now.price)];
  for (const [key,text] of Object.entries(labels)) if (now[key] != null && old[key] !== now[key]) changes.push(text);
  return changes.join(' · ');
}

// So cả Kho với bản đăng gần nhất. current: dấu hiện tại, null khi chưa đọc được Drive
// nên chỉ so tên và giá, không kết luận gì từ ảnh. unsure: lần đăng gần nhất chưa rõ kết quả.
function compare(rows, saved, current, unsure = '') {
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
module.exports = { publishable, publicClips, capture, record, recorded, compare };

'use strict';

const {readCaptionNote} = require('./caption-note');
const {specs} = require('./web/validate');
const tasks = new Map();

function progress(key) {
  return tasks.get(key) || {done:0,total:0};
}

async function save(store,b,root,report) {
  const key=b.progressKey;
  delete b.onProgress;
  if (!/^[a-f0-9-]{36}$/.test(key||'')) return store.saveTong(b,root,report);
  if (tasks.has(key)) throw Object.assign(Error('Bài tổng đang được lưu.'),{http:409});
  tasks.set(key,{done:0,total:0});
  try {
    const onProgress=(done,total)=>tasks.set(key,{done,total});
    return await store.saveTong({...b,onProgress},root,report);
  } finally { tasks.delete(key); }
}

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

module.exports={save,progress,suggest};

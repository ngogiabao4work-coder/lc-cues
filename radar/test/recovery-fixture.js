'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const root = fs.realpathSync(os.tmpdir());
const dir = process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(root,'lc-update-'));
test.after(() => {
  if (path.dirname(fs.realpathSync(dir)) === root) fs.rmSync(dir, {recursive:true, force:true});
});
const { DB } = require('../src/db');
const { PostEngine, dayKey } = require('../src/poster');
const { createAppExit } = require('../src/app-exit');

async function until(condition) {
  for (let i=0; i<200; i++) {
    if (condition()) return;
    await sleep(10);
  }
  assert.fail('Hết thời gian chờ ' + condition);
}

function fixture(t) {
  // Đứng ở giữa trưa: phiên "hôm nay" không được sang ngày khác khi bộ test chạy sát nửa đêm.
  t.mock.timers.enable({apis:['Date'], now:new Date(2026,11,20,12).getTime()});
  const file = path.join(dir, Math.random().toString(36).slice(2)+'.db');
  const sent = [];
  function boot() {
    const db = new DB(file);
    const e = new PostEngine(db, {recover:false});
    clearInterval(e.timer);
    const st = e.store, x = st.x;
    t.after(() => { if (x.isOpen) x.close(); });
    const exits = [];
    let clock = Date.now();
    const exit = createAppExit({poster:e, db, shutdown:code=>exits.push(code), version:'test', now:()=>clock});
    function poll() { clock+=500; exit.poll(); }
    const ba = e.runner('ba'), gb = e.runner('gb');
    for (const r of [ba,gb]) {
      r.launch = async () => {};
      r.postOne = async (j,g,{runId,dry}) => {
        assert.ok(g.url);
        sent.push([r.acc.id, runId, g.gid]);
        return {status:dry?'thu':'ok'};
      };
      r.gapBetween = async () => {};
    }
    return {db,e,x,st,ba,gb,exit,poll,exits,sent,boot};
  }
  const f = boot();
  const {db,x,st} = f;
  db.saveSettings({postAuto:true,postShuffle:false,postSkipDead:false,postWindow:['00:00','23:59']});
  db.upsertItems([{id:'stock',name:'Món thử',price:8000000,status:'Còn hàng'}], {replace:true});
  const gids = ['a','b','c'].map(s=>'test-'+s);
  const list = st.saveList({name:'Test', groups:gids.map(gid=>({gid,name:gid,url:'https://www.facebook.com/groups/'+gid}))});
  function job(acc='ba') {
    return st.job(st.saveJob({itemId:'stock', title:'Món thử', acc, captions:{[acc]:'Caption riêng'},
      lists:[list], groupMode:'list', timeMode:'auto'}));
  }
  function run(j,kind='ngay') {
    const id = Number(x.prepare("INSERT INTO prun(jobId,acc,kind,status,createdAt) VALUES(?,?,?,'cho',?)")
      .run(j.id,j.acc,kind,Date.now()).lastInsertRowid);
    return {kind:'run',id};
  }
  function plan(j) {
    const id = Number(x.prepare("INSERT INTO pplan(acc,day,at,size,status,tasks) VALUES(?,?,?,3,'cho',?)")
      .run(j.acc,dayKey(Date.now()),Date.now(),JSON.stringify(gids.map(gid=>({jobId:j.id,gid})))).lastInsertRowid);
    return {kind:'plan',id};
  }
  return {...f,job,run,plan,gids};
}

module.exports={fixture,until,dayKey};

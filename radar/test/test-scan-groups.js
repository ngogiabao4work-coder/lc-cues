'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-scan-'));
const { DB } = require('../src/db');
const { applyPreset, shareOf, PRESETS } = require('../src/scanner');
const db = new DB(), x = db.db;
const day = new Date().toISOString().slice(0, 10);
const stat = (gid, o) => x.prepare(`INSERT INTO groupstats(day, gid, visits, read, uniq, mua, ban, dealer, rac) VALUES (?,?,?,?,?,?,?,?,?)`).run(day, gid, o.visits ?? 3, o.uniq ?? 0, o.uniq ?? 0, o.mua ?? 0, o.ban ?? 0, o.dealer ?? 0, o.rac ?? 0);
const grp = (id, removed = '') => x.prepare(`INSERT INTO groups(id, name, url, active, removed) VALUES (?,?,?,?,?)`).run(id, 'Nhóm ' + id, 'https://www.facebook.com/groups/' + id, removed ? 0 : 1, removed);

test('nhóm bị loại oan (vẫn bán gậy) được đưa lại; nhóm không liên quan, nhóm chết và nhóm em tự loại thì giữ nguyên', () => {
  grp('ban', 'Tự loại: dưới 1 điểm / nhóm chết'); stat('ban', { uniq: 100, ban: 60, mua: 2 });
  grp('rac', 'Điểm dưới 1 / nhóm chết (Mít loại 21/11)'); stat('rac', { uniq: 100, ban: 5, rac: 90 });
  grp('chet', 'Tự loại: dưới 1 điểm / nhóm chết'); stat('chet', { uniq: 0, visits: 5 });
  grp('emloai', 'Em loại'); stat('emloai', { uniq: 100, ban: 80 });
  assert.equal(db.restoreRelevantGroups(), 1);
  const g = id => x.prepare('SELECT active, removed FROM groups WHERE id = ?').get(id);
  assert.deepEqual({ ...g('ban') }, { active: 1, removed: '' });
  assert.equal(g('rac').active, 0); assert.equal(g('chet').active, 0); assert.equal(g('emloai').active, 0);
  const rel = db.groupRelevance();
  assert.equal(rel.get('rac').irrelevant, true); assert.equal(rel.get('ban').irrelevant, false); assert.equal(rel.get('chet').dead, true);
});

test('bật lại nhóm đã loại trong Cài đặt thì nhóm được quét thật; tắt thì chỉ ngưng quét', t => {
  const sample = new DB(':memory:');
  t.after(() => sample.db.close());
  sample.importGroups([{id:'a'}, {id:'b'}]);
  sample.removeGroups(['a']);
  sample.setGroupActive('a', true);
  sample.setGroupActive('b', false);
  const g = id => { const {active, removed, removedAt} = sample.listGroups().find(r => r.id === id); return {active, removed, removedAt}; };
  assert.deepEqual(g('a'), {active:1, removed:'', removedAt:0});
  assert.deepEqual(g('b'), {active:0, removed:'', removedAt:0});
});

test('chấm điểm tự loại chỉ nhóm chết / không liên quan; nhóm ít bài cần mua nhưng bán nhiều vẫn giữ', () => {
  grp('ban2'); stat('ban2', { uniq: 80, ban: 50 });   // điểm thấp (ít MUA) nhưng liên quan
  grp('rac2'); stat('rac2', { uniq: 80, rac: 78, ban: 2 });
  db.scoreSnapshot('test');
  const g = id => x.prepare('SELECT active, removed FROM groups WHERE id = ?').get(id);
  assert.equal(g('ban2').active, 1);
  assert.equal(g('rac2').active, 0); assert.match(g('rac2').removed, /không liên quan/);
});

test('Đổi riêng một ô tài khoản giữ giới hạn cũ và chỉnh sửa từ cửa sổ khác', t => {
  const { ScannerPool } = require('../src/pool');
  const sample = new DB(':memory:');
  const pool = new ScannerPool(sample);
  t.after(() => { clearInterval(pool.timer); sample.db.close(); });
  const limits = {groupsPerRound:17, maxPostsPerSource:50, repeatEveryMinutes:0, homeMinutes:1.5};
  sample.saveSettings({accounts:[{id:'a1', ...limits}, {id:'a2', name:'Mới',enabled:true}]});
  pool.saveAccount({id:'a1', key:'name', value:'Đã sửa'});
  pool.saveAccount({id:'a2', key:'speed', value:'5'});
  const [first, second] = pool.accounts();
  assert.equal(first.name, 'Đã sửa');
  for (const [k,v] of Object.entries(limits)) assert.equal(first[k], v);
  assert.deepEqual([second.name, second.enabled, second.speed], ['Mới',true,5]);
  const before = pool.accounts();
  for (const edit of [{id:'a7',key:'name',value:'sai'}, {key:'speed',value:7}, {key:'enabled',value:'false'},
    {key:'mode',value:'sai'}, {key:'profile',value:'đổi'}, {key:'name',value:' '}]) {
    assert.throws(() => pool.saveAccount({id:'a1',...edit}), {http:400});
  }
  assert.deepEqual(pool.accounts(), before);
});

test('Dừng tài khoản đang chờ cho phép chạy lại ngay, bộ hẹn cũ không khởi động lần hai', async t => {
  const { ScannerPool } = require('../src/pool');
  const sample = new DB(':memory:');
  sample.saveSettings({accounts:[{id:'a1',enabled:true}, {id:'a2',enabled:true}]});
  const pool = new ScannerPool(sample);
  t.after(() => { clearInterval(pool.timer); sample.db.close(); });
  t.mock.timers.enable({apis:['setTimeout']});
  const runs = [];
  let finish;
  const busy = new Promise(resolve => { finish = resolve; });
  for (const sc of pool.all()) sc.run = async () => { runs.push(sc.acc.id); await busy; };
  pool.start();
  t.mock.timers.tick(1);
  assert.deepEqual(runs, ['a1']);
  assert.equal(pool.status.accounts[1].waiting, true);
  pool.stop('a2');
  assert.equal(pool.status.accounts[1].running, false);
  assert.equal(pool.status.accounts[1].phase, 'Đang nghỉ');
  assert.equal(pool.status.accounts[0].running, true);
  pool.start('a2');
  t.mock.timers.tick(60000);
  assert.deepEqual(runs, ['a1','a2']);
  assert.equal(pool.status.accounts[1].running, true);
  await assert.rejects(pool.openLogin('a1'), {http:409});
  await assert.rejects(pool.closeBrowser('a1'), {http:409});
  assert.equal(pool.status.accounts[0].stopping, false);
  pool.stop('a1');
  assert.deepEqual([pool.status.accounts[0].stopping, pool.status.accounts[1].stopping], [true, false]);
  finish();
  await new Promise(resolve => setImmediate(resolve));
  pool.start();
  pool.stop();
  assert.equal(pool.status.running, false);
  t.mock.timers.tick(60000);
  assert.deepEqual(runs, ['a1','a2']);
});

test('Lệnh trình duyệt kiểm tra tài khoản và tránh tranh lượt mở, đóng hoặc quét', async t => {
  const { ScannerPool } = require('../src/pool');
  const sample = new DB(':memory:');
  const pool = new ScannerPool(sample);
  t.after(() => { clearInterval(pool.timer); sample.db.close(); });
  let finish, closed = 0;
  const first = pool.get('a1');
  first.openForLogin = () => new Promise(resolve => { finish = resolve; });
  first.closeBrowser = async () => { closed++; };
  await assert.rejects(pool.closeBrowser('sai-id'), {http:400});
  const opening = pool.openLogin('a1');
  await assert.rejects(pool.closeBrowser('a1'), {http:409});
  assert.throws(() => pool.start('a1'), {http:409});
  assert.equal(closed, 0);
  finish();
  await opening;
  await pool.closeBrowser('a1');
  assert.equal(closed, 1);
});

test('Loại theo điểm kiểm lại đúng nhóm đã xác nhận, kể cả khi số lượng vẫn bằng nhau', t => {
  const sample = new DB(':memory:');
  t.after(() => sample.db.close());
  sample.importGroups([{id:'a'}, {id:'b'}, {id:'new'}]);
  for (const id of ['a','b']) sample.gstat(id, Date.now(), {visits:3});
  sample.removeGroups(['b']);
  assert.equal(sample.removeGroupsBelow(0, []), 0);
  for (const min of [101, -1, Infinity, null, '', ' ', 'x', true]) {
    assert.throws(() => sample.removeGroupsBelow(min, ['a']), {http:400});
  }
  sample.restoreGroup('b');
  sample.removeGroups(['a']);
  assert.throws(() => sample.removeGroupsBelow(15, ['a']), {http:409});
  assert.deepEqual(sample.listGroups().filter(g => g.removed).map(g => g.id), ['a']);
  assert.equal(sample.removeGroupsBelow(15, ['b']), 1);
  assert.throws(() => sample.removeGroupsBelow(15, ['b']), {http:409});
  assert.equal(sample.listGroups().find(g => g.id === 'new').active, 1);
});

test('Lỗi khi loại nhóm giữ nguyên lịch sử, số vòng và các nhóm đã xử lý trước đó', t => {
  const sample = new DB(':memory:'), sql = sample.db;
  t.after(() => sql.close());
  sample.importGroups([{id:'a'}, {id:'b'}]);
  for (const id of ['a','b']) sample.gstat(id, Date.now(), {visits:3});
  const before = sample.getSettings();
  sql.exec(`CREATE TRIGGER fail BEFORE UPDATE OF active ON groups WHEN NEW.id='b'
    BEGIN SELECT RAISE(ABORT,'lỗi ghi nhóm'); END`);
  for (const change of [() => sample.removeGroups(['a','b']), () => sample.scoreSnapshot()]) {
    assert.throws(change, /lỗi ghi nhóm/);
    assert.equal(sql.isTransaction, false);
    assert.ok(sample.listGroups().every(g => g.active && !g.removed));
    assert.deepEqual(sample.scoreHistory('a'), []);
    assert.equal(sample.getSettings().scoreRounds, before.scoreRounds);
    assert.equal(sample.getSettings().lastScoreAt, before.lastScoreAt);
  }
  sql.exec('DROP TRIGGER fail');
  sample.saveSettings({autoRemoveGroups:false});
  const first = sample.scoreSnapshot();
  const second = sample.scoreSnapshot();
  assert.ok(second.t > first.t);
  assert.equal(sample.prevScores().get('a'), 0);
  assert.equal(sample.scoreHistory('a').length, 2);
});

test('tự thêm nhóm Trang chủ thấy ≥ 3 bài mua bán gậy, không thêm nhóm ít bài', () => {
  const ins = (id, gid, intent) => x.prepare(`INSERT INTO posts (id, groupId, groupName, text, intent, capturedAt, own) VALUES (?,?,?,?,?,?,0)`).run(id, gid, 'Chợ cơ ' + gid, 'pass ngọn', intent, Date.now());
  for (let i = 0; i < 4; i++) ins('n' + i, 'moi', i % 2 ? 'MUA' : 'BAN');
  ins('m1', 'it', 'BAN'); ins('m2', 'it', 'BAN');
  assert.equal(db.autoAddGroups(), 1);
  assert.equal(x.prepare('SELECT name FROM groups WHERE id = ?').get('moi').name, 'Chợ cơ moi');
  assert.equal(x.prepare('SELECT 1 FROM groups WHERE id = ?').get('it'), undefined);
});

test('chế độ quét: Chấm điểm / Săn khách đè lên cài riêng của acc, Tuỳ chỉnh giữ nguyên', () => {
  const acc = { mode: 'home', speed: 2, knownLimit: 10 };
  assert.equal(applyPreset({ ...acc, scanPreset: 'cham' }).mode, 'groups');
  assert.equal(applyPreset({ ...acc, scanPreset: 'cham' }).speed, 5);
  assert.equal(applyPreset({ ...acc, scanPreset: 'san' }).knownLimit, 5);
  assert.equal(applyPreset({ ...acc, scanPreset: '' }).mode, 'home');
  assert.equal(PRESETS.cham.hotOn, false);
});

test('Chấm điểm: chia nhóm cố định cho các acc, không trùng, không sót', () => {
  const ids = Array.from({ length: 300 }, (_, i) => String(1e15 + i * 7919));
  const parts = [0, 1, 2].map(k => ids.filter(id => shareOf(id, 3) === k));
  assert.equal(parts.flat().length, 300);
  for (const p of parts) assert.ok(p.length > 60, 'chia tương đối đều: ' + p.length);
  assert.deepEqual(ids.map(id => shareOf(id, 3)), ids.map(id => shareOf(id, 3)), 'cố định giữa các lần');
});

test('gộp trùng: người khác đăng y chữ → không gộp, ghi chép caption; cùng người thì gộp', () => {
  const s = db.getSettings();
  const text = 'Pass ngọn JF mộc 11.75 tình trạng đẹp 98% trục thẳng, ren nối uni-loc, giá 2tr5 có fix nhẹ, ib mình nha anh em';
  const save = (id, author, authorId) => db.savePost({ id, author, authorId, text, groupId: 'g1', capturedAt: Date.now(), images: 2 }, s);
  assert.equal(save('a1', 'Trần Văn A', '1001'), 'new');
  assert.equal(save('a2', 'Lê Văn B', '1002'), 'new');
  assert.equal(x.prepare('SELECT copyOf, dupOf FROM posts WHERE id = ?').get('a2').copyOf, 'a1');
  assert.equal(save('a3', 'Trần Văn A', '1001'), 'dup');
  assert.equal(x.prepare('SELECT dupOf FROM posts WHERE id = ?').get('a3').dupOf, 'a1');
});

test('tỉ lệ hữu ích hôm nay = bài mới / lượt đọc', () => {
  for (let i = 0; i < 9; i++) db.accStat('a2', 'known');
  db.accStat('a2', 'new', 'BAN');
  const y = db.scanYield();
  const a = y.accs.find(r => r.acc === 'a2');
  assert.equal(a.read, 10); assert.equal(a.new, 1); assert.equal(a.pct, 10);
});

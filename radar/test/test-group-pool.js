'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const pool = require('../src/group-pool');
const { ask, PROVIDERS } = require('../src/ai');

const DAY = 86400e3;
function shop() {
  const db = new DB(':memory:'), st = new PostStore(db), x = db.db;
  for (const l of st.lists()) st.delList(l.id);
  const group = (id, name, { visits = 5, uniq = 60, mua = 0, ban = 0, removed = '' } = {}) => {
    x.prepare('INSERT INTO groups (id, name, url, active, removed) VALUES (?, ?, ?, ?, ?)').run(id, name, '', removed ? 0 : 1, removed);
    if (visits) x.prepare("INSERT INTO groupstats (day, gid, visits, uniq, mua, ban) VALUES ('2026-12-01', ?, ?, ?, ?, ?)").run(id, visits, uniq, mua, ban);
  };
  const job = (title, more = {}) => st.saveJob({ title, acc: 'ba', captions: { ba: title }, images: [], active: true, timeMode: 'auto', groupMode: 'auto', lists: [], ...more });
  const sent = (gid, acc, status, n) => { for (let i = 0; i < n; i++) x.prepare('INSERT INTO ppost (jobId, acc, gid, groupName, status, link, postedAt, reviewedAt, reason) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)').run(acc, gid, gid, status, status === 'ok' ? 'https://www.facebook.com/groups/' + gid + '/posts/' + acc + i : '', Date.now() - (i + 5) * DAY, Date.now(), ''); };
  const row = gid => pool.read(st).find(g => g.gid === gid), gids = j => st.groupsOf(st.job(j)).map(g => g.gid).sort();
  return { db, st, x, group, job, sent, row, gids };
}

test('nhãn nhóm đọc từ tên: hãng riêng, hãng chung, chợ, phá nhảy, bao, líp', () => {
  const cx = new DB(':memory:').cdict(), key = (name, stat) => pool.byName(name, cx, stat).join(',');
  assert.equal(key('Hội Mua Bán Gậy Predator Việt Nam'), 'hang:Predator');
  assert.equal(key('Mezz & Exceed Cues Fans Vietnam'), 'hang:Mezz');
  assert.equal(key('Predator, Cuetec & Mezz Việt Nam'), 'chung');
  assert.equal(key('CHỢ THANH LÝ GẬY BI-A ĐÃ QUA SỬ DỤNG'), 'cho');
  assert.equal(key('Mua Bán Cơ - Phụ Kiện Bida Nha Trang'), 'cho');
  assert.equal(key('Thanh Lý cơ bida Phá & Nhảy cũ mới'), 'phanhay');
  assert.equal(key('Bao Cơ Bi-a (Predator - Mezz - Cuetec - Fury)'), 'bao');
  assert.equal(key('Hội cơ líp 3 băng miền Nam'), 'lip');
  assert.equal(key('Chợ gậy bida phá giá'), 'cho');
  assert.equal(key('Gia Bảo Billiards'), '');
  assert.equal(key('Bàn bi-a cũ mới toàn quốc'), '');
  assert.equal(key('Gia Bảo mua bán gậy'), 'cho');
  assert.equal(key('mua ban gay bida gia re'), 'cho');
  assert.equal(key('BAO CO BIDA'), 'bao');
  assert.equal(key('Anh em Dĩ An'), '');
  assert.equal(key('Anh em Dĩ An', { read: 100, trade: 60 }), 'cho');
  assert.equal(key('Anh em Dĩ An', { read: 100, trade: 5 }), 'khac');
});

test('nhóm bị điểm quét loại vẫn dùng để đăng, nhóm Long tự loại hoặc không có bài thì hỏi lại', () => {
  const { group, row } = shop();
  group('thap', 'Chợ mua bán gậy bida lướt', { ban: 55, removed: 'Điểm dưới 5' });
  group('tuloai', 'Hội Mua Bán Gậy Peri', { ban: 30, removed: 'Tự loại: nhóm chết hoặc chưa đọc được (có thể cần tham gia)' });
  group('tay', 'Mua bán gậy bi-a Huế', { ban: 30, removed: 'Em loại' });
  group('trong', 'Mua bán gậy bi-a Vinh', { uniq: 0 });
  group('giai', 'Giải đấu bida phong trào', { mua: 1, ban: 1 });
  group('la', 'Anh em cơ thủ Dĩ An', { uniq: 5 });
  assert.equal(row('thap').status, 'used');
  assert.equal(row('tuloai').status, 'used');
  assert.equal(row('tay').status, 'ask');
  assert.match(row('trong').why, /chưa đọc được bài nào/);
  assert.equal(row('giai').status, 'off');
  assert.equal(row('la').why, 'Chưa rõ loại');
});

test('nhóm đăng hoài không lên thì nghỉ, nhưng một acc bị hạn chế thì chưa đủ để kết luận', () => {
  const { group, sent, row } = shop();
  group('mot', 'Mua bán gậy bida A', { ban: 30 }); group('hai', 'Mua bán gậy bida B', { ban: 30 }); group('tot', 'Mua bán gậy bida C', { ban: 30 });
  sent('mot', 'ba', 'khong_len', 8);
  sent('hai', 'ba', 'khong_len', 5); sent('hai', 'gb', 'khong_len', 5);
  sent('tot', 'ba', 'khong_len', 5); sent('tot', 'gb', 'ok', 5);
  assert.equal(row('mot').status, 'used');
  assert.equal(row('hai').status, 'off');
  assert.match(row('hai').why, /2 acc gửi 10 bài, chưa lên bài nào/);
  assert.equal(row('tot').status, 'used');
});

test('bật cách chia mới: món lấy nhóm riêng của hãng và nhóm chung, quay lại được danh sách cũ', () => {
  const { st, x, group, job, gids } = shop();
  group('pre1', 'Predator Cues Fans Vietnam', { ban: 30, removed: 'Điểm dưới 5' }); group('mezz1', 'Hội Mua Bán Mezz Cues', { ban: 30 });
  group('chung1', 'Mua bán gậy Predator - Mezz - Cuetec', { ban: 30 }); group('cho1', 'Chợ mua bán cơ bida', { ban: 30 });
  group('pha1', 'Cơ phá nhảy cũ mới', { ban: 30 }); group('bao1', 'Mua Bán Bao Cơ', { ban: 30 });
  const old = st.saveList({ name: 'Predator', note: 'cũ', groups: [{ gid: 'pre1', url: 'https://www.facebook.com/groups/pre1', name: 'Predator Cues Fans Vietnam' }] });
  const auto = job('Predator Revo 12.4'), picked = job('Mezz EX Pro', { groupMode: 'list', lists: [old] }), cue = job('Phá Predator BK Rush'), bag = job('Bao Predator Roadline 2x4');
  assert.deepEqual(gids(picked), ['pre1']);

  pool.apply(st);
  assert.deepEqual(st.lists().map(l => l.name), ['Bao và phụ kiện', 'Chung · chợ gậy', 'Chung · nhiều hãng', 'Phá và nhảy', 'Riêng · Mezz', 'Riêng · Predator']);
  assert.deepEqual(gids(auto), ['cho1', 'chung1', 'pre1']);
  assert.deepEqual(gids(picked), ['cho1', 'chung1', 'mezz1']);
  assert.deepEqual(gids(cue), ['cho1', 'chung1', 'pha1', 'pre1']);
  assert.deepEqual(gids(bag), ['bao1', 'cho1', 'chung1']);

  const later = job('Peri P20', { groupMode: 'list', lists: [st.lists()[1].id] });
  pool.undo(st);
  assert.deepEqual(st.lists().map(l => [l.name, l.note, l.n]), [['Predator', 'cũ', 1]]);
  assert.deepEqual(gids(picked), ['pre1']);
  assert.equal(st.job(later).groupMode, 'auto');
  assert.throws(() => pool.undo(st), /Không có cách chia cũ/);
  assert.equal(x.prepare('SELECT COUNT(*) n FROM plist_backup').get().n, 0);
});

test('nhóm chỉ có trong danh sách cũ, Radar chưa quét bao giờ, vẫn còn sau khi chia, tắt đi rồi vẫn bật lại được', () => {
  const st = new PostStore(new DB(':memory:'));   // 8 danh sách có sẵn
  const before = new Set(st.lists().flatMap(l => l.groups.map(g => g.gid)));
  pool.apply(st);
  assert.deepEqual(new Set(st.lists().flatMap(l => l.groups.map(g => g.gid))), before);
  const gid = [...before][0];
  pool.setGroup(st, gid, 'off');
  assert.equal(pool.read(st).find(g => g.gid === gid).status, 'off');
  assert.equal(pool.report(st).known, before.size);
  pool.setGroup(st, gid, 'auto');
  assert.ok(st.lists().some(l => l.groups.some(g => g.gid === gid)));
  pool.undo(st);
  assert.deepEqual([st.lists().length, new Set(st.lists().flatMap(l => l.groups.map(g => g.gid))).size], [8, before.size]);
});

test('bài tổng lấy nhóm riêng của mọi hãng trong bài', () => {
  const { st, x, group } = shop();
  group('pre1', 'Predator Cues Fans', { ban: 30 }); group('peri1', 'Hội Peri Việt Nam', { ban: 30 }); group('fury1', 'Fury Việt Nam', { ban: 30 }); group('cho1', 'Chợ mua bán cơ bida', { ban: 30 });
  pool.apply(st);
  for (const [id, name] of [['i1', 'Predator SP2'], ['i2', 'Peri P20']]) x.prepare("INSERT INTO items (id, name, status, price) VALUES (?, ?, 'Còn hàng', 1000000)").run(id, name);
  const names = new Map(st.lists().map(l => [l.id, l.name]));
  assert.deepEqual(pool.listsFor(st, { kind: 'tong', title: 'Xả gậy', members: [{ itemId: 'i1' }, { itemId: 'i2' }] }).map(id => names.get(id)).sort(), ['Chung · chợ gậy', 'Riêng · Peri', 'Riêng · Predator']);
});

test('nhóm Long đã chọn hoặc từng lên bài thì vẫn đăng dù tên mơ hồ, AI vẫn được xếp lại cho đúng hãng', async () => {
  const { st, x, group, sent, row } = shop();
  for (const id of ['cu', 'len', 'la']) group(id, 'Anh em cơ thủ ' + id, { uniq: 90 });   // đọc 90 bài không thấy mua bán
  st.saveList({ name: 'cũ', groups: [{ gid: 'cu', name: 'Anh em cơ thủ cu' }] }); sent('len', 'ba', 'ok', 2);
  assert.deepEqual(['cu', 'len', 'la'].map(id => row(id).status), ['used', 'used', 'off']);
  pool.apply(st);
  assert.deepEqual(row('cu').keys, ['cho']);   // danh sách cũ đã cất, nhóm vẫn còn
  x.exec("UPDATE groups SET name = 'Tên mơ hồ' WHERE id = 'cu'; UPDATE plist_groups SET name = 'Tên mơ hồ' WHERE gid = 'cu'; UPDATE groupstats SET uniq = 5 WHERE gid = 'cu'");
  assert.equal(pool.report(st).unsure, 1);
  await pool.sort(st, async (message, read) => read('{"nhom":[{"i":1,"loai":"Peri"}]}'));
  assert.deepEqual([row('cu').keys, row('cu').status], [['hang:Peri'], 'used']);
  pool.setGroup(st, 'cu', 'off'); pool.setGroup(st, 'cu', 'auto');
  assert.deepEqual([row('cu').keys, row('cu').status], [['cho'], 'used']);
});

test('đủ số nhóm thì phần dư là dự phòng, nhóm đang dùng bị tắt thì dự phòng vào thay', () => {
  const { db, st, group, row } = shop();
  for (let i = 0; i < 8; i++) group('g' + i, 'Mua bán gậy bida ' + i, { ban: 30 });
  db.saveSettings({ postAutoGroupsMax: 5 });
  pool.apply(st);
  assert.equal(st.lists()[0].n, 5);
  const spare = pool.read(st).filter(g => g.status === 'spare');
  assert.equal(spare.length, 3);
  const used = st.lists()[0].groups[0].gid;
  pool.setGroup(st, used, 'off');
  assert.equal(row(used).why, 'Em đã tắt');
  assert.equal(st.lists()[0].n, 5);
  assert.ok(!st.lists()[0].groups.some(g => g.gid === used));
  pool.setGroup(st, used, 'hang:Predator');
  assert.deepEqual(row(used).keys, ['hang:Predator']);
  assert.throws(() => pool.setGroup(st, used, 'hang:Khong co'), /Chọn loại nhóm/);
  assert.throws(() => pool.setGroup(st, 'khongco', 'cho'), /Không còn nhóm/);
});

test('một nửa nhóm đăng thường xuyên, lượt gửi theo tỷ lệ 2:1, em đổi được từng nhóm', () => {
  const { st, x, group, row } = shop();
  for (let i = 0; i < 40; i++) group('g' + String(i).padStart(2, '0'), 'Mua bán gậy bida ' + i, { ban: 30 });
  pool.apply(st);
  const often = () => new Set(pool.members(st).filter(g => g.often).map(g => g.gid));
  assert.equal(often().size, 20);
  for (let i = 0; i < 3; i++) {
    x.prepare("INSERT INTO items (id, name, status, price) VALUES (?, ?, 'Còn hàng', 1000000)").run('i' + i, 'Predator mẫu ' + i);
    st.saveJob({ itemId: 'i' + i, title: 'Predator mẫu ' + i, acc: 'ba', captions: { ba: 'a' }, images: [], active: true, timeMode: 'auto', groupMode: 'auto', lists: [] });
  }
  const order = st.dueTasks('ba').map(t => often().has(t.g.gid));
  assert.equal(order.length, 40);   // mỗi nhóm một lượt, không mất nhóm nào
  for (const n of [6, 9, 15, 30]) assert.equal(order.slice(0, n).filter(Boolean).length, n * 2 / 3);
  assert.ok(order.slice(30).every(v => !v));   // hết nhóm thường xuyên thì nhóm thỉnh thoảng lấp chỗ

  const gid = [...often()][0];
  pool.setTier(st, gid, 'rare');
  assert.equal(row(gid).often, false);
  assert.equal(often().has(gid), false);
  pool.setTier(st, gid, 'often');
  assert.equal(often().has(gid), true);
  assert.throws(() => pool.setTier(st, gid, 'abc'), /thường xuyên/);
});

test('món đặt giờ cố định chỉ lấy tối đa 30 nhóm một lượt, món tự xếp giờ thì lấy hết', () => {
  const { st, group, job } = shop();
  for (let i = 0; i < 60; i++) group('g' + i, 'Mua bán gậy bida ' + i, { ban: 30 });
  pool.apply(st);
  const lists = st.lists().map(l => l.id), n = more => st.groupsOf(st.job(job('Predator SP2', more))).length;
  assert.deepEqual([n({}), n({ timeMode: 'manual' }), n({ timeMode: 'manual', groupMode: 'list', lists }), n({ groupMode: 'list', lists })], [60, 30, 30, 60]);
});

test('AI chỉ được hỏi tên chưa rõ, nhãn lạ thì để Long xếp, không đè lựa chọn của Long', async () => {
  const { st, group, row } = shop();
  for (const [id, name] of [['a', 'Anh em cơ thủ Dĩ An'], ['b', 'Hội Cuelees'], ['c', 'Phòng bida Sao'], ['d', 'Tên lạ']]) group(id, name, { uniq: 5 });
  group('ro', 'Mua bán gậy bida', { ban: 30 });
  let asked = '';
  const reply = text => async (message, read) => { asked = message; return read(text); };
  const r = await pool.sort(st, reply('```json\n{"nhom":[{"i":1,"loai":"cho"},{"i":2,"loai":"Predator"},{"i":3,"loai":"khac"},{"i":4,"loai":"nhãn bịa"},{"i":99,"loai":"cho"}]}\n```'));
  assert.deepEqual(r, { asked: 4, sorted: 3, error: '' });
  assert.ok(!asked.includes('Mua bán gậy bida |'));
  const got = ['Anh em cơ thủ Dĩ An', 'Hội Cuelees', 'Phòng bida Sao', 'Tên lạ'].map(name => asked.match(new RegExp('(\\d)\\. ' + name))[1]);
  const byIndex = i => ['a', 'b', 'c', 'd'][got.indexOf(String(i))];
  assert.deepEqual(row(byIndex(1)).keys, ['cho']);
  assert.deepEqual(row(byIndex(2)).keys, ['hang:Predator']);
  assert.equal(row(byIndex(3)).status, 'off');
  assert.equal(row(byIndex(4)).why, 'AI cũng chưa rõ loại');
  // chạy nền không hỏi lại tên AI đã chịu thua, bấm tay thì hỏi lại
  assert.equal((await pool.sort(st, reply('{}'))).asked, 0);
  pool.setGroup(st, byIndex(4), 'cho');
  assert.equal((await pool.sort(st, reply('{}'), { again: true })).asked, 0);
  assert.equal(row(byIndex(4)).by, 'em');
});

test('AI lỗi thì phần đã xếp theo tên vẫn dùng được', async () => {
  const { st, group } = shop();
  group('a', 'Anh em cơ thủ', { uniq: 5 }); group('ro', 'Mua bán gậy bida', { ban: 30 });
  const r = await pool.sort(st, async () => { throw new Error('hết lượt'); });
  assert.deepEqual(r, { asked: 1, sorted: 0, error: 'hết lượt' });
  pool.apply(st);
  assert.equal(st.lists().length, 1);
});

test('chạy nền: chưa bật thì đứng yên, bật rồi thì nhóm mới tự vào danh sách', async () => {
  const { st, group } = shop();
  group('a', 'Mua bán gậy bida', { ban: 30 });
  const no = async () => { throw new Error('không có AI'); };
  assert.equal(await pool.refresh(st, no), false);
  pool.apply(st);
  assert.equal(await pool.refresh(st, no), false);   // không đổi gì thì không xếp lịch lại
  group('moi', 'Predator Cues Sài Gòn', { ban: 30 });
  assert.equal(await pool.refresh(st, no), true);
  assert.deepEqual(st.lists().map(l => l.name), ['Chung · chợ gậy', 'Riêng · Predator']);
});

test('báo số nhóm: biết, đang dùng, đã gửi, và nhóm acc chưa tham gia', () => {
  const { st, group, job, sent } = shop();
  group('a', 'Mua bán gậy bida', { ban: 30 }); group('b', 'Hội Mezz Việt Nam', { ban: 30 }); group('c', 'Giải đấu', { mua: 1 });
  job('Predator SP2'); sent('a', 'ba', 'ok', 2); sent('b', 'ba', 'loi', 1);
  st.setGstate('gb', 'a', 'chua_vao', 72); st.setGstate('gb', 'b', 'pending_limit', 24);
  pool.apply(st);
  const r = pool.report(st), gb = r.accs.find(a => a.acc === 'gb');
  assert.deepEqual([r.known, r.inUse, r.sent7, r.managed], [3, 1, 1, true]);
  assert.deepEqual([gb.ready, gb.resting, gb.join.map(g => g.gid)], [0, 1, ['a']]);
});

test('mức mới 140 lượt và 200 nhóm: acc bình thường lên ngay, acc đang nghỉ hoặc vừa bị cảnh báo giữ mức đã hạ', () => {
  const db = new DB(':memory:'), now = Date.now();
  new PostStore(db);
  db.saveSettings({ postPool565: false, postRampStart: 120, postRampMax: 150, postAutoGroupsMax: 30, postAccTargets: { ba: 100, gb: 0 }, postPausedUntil: { gb: now + DAY },
    postRamp: { ba: { cap: 120, since: now, lastWarn: 0 }, gb: { cap: 48, since: now, lastWarn: 0 }, er: { cap: 50, since: now, lastWarn: now - 3 * DAY } } });
  const st = new PostStore(db), s = st.settings();
  assert.deepEqual([s.rampStart, s.rampMax, s.autoGroups], [140, 140, 200]);
  assert.deepEqual(['ba', 'gb', 'er'].map(a => s.ramp[a].cap), [140, 48, 50]);
  assert.equal(st.limitFor('ba'), 140);
  for (let d = 0; d < 40; d++) assert.ok(st.capFor('er', s, now + d * DAY).cap <= 140);
  db.saveSettings({ postRampMax: 90 });
  assert.equal(new PostStore(db).settings().rampMax, 90);   // chỉ đổi một lần, sau đó theo ý Long
});

test('hỏi AI: bên đầu lỗi thì sang bên kế, bên đang nghỉ thì bỏ qua', async () => {
  const s = { geminiKey: 'k', geminiModel: 'm', groqKey: 'k', groqModel: 'm' }, saved = PROVIDERS.map(p => p.send), used = [];
  try {
    PROVIDERS[0].send = async () => { used.push('gemini'); return 'không phải JSON'; };
    PROVIDERS[1].send = async () => { used.push('groq'); return '{"a":1}'; };
    assert.deepEqual(await ask(s, 'hỏi', JSON.parse), { a: 1 });
    assert.deepEqual(await ask(s, 'hỏi', JSON.parse, { paused: { gemini: Date.now() + 1e6 } }), { a: 1 });
    assert.deepEqual(used, ['gemini', 'groq', 'groq']);
    await assert.rejects(ask({}, 'hỏi', JSON.parse), /Chưa có khoá AI/);
  } finally { PROVIDERS.forEach((p, i) => { p.send = saved[i]; }); }
});

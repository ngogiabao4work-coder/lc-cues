'use strict';
// v4.3: xếp lịch tự động – mục tiêu chung chia cho acc, mức 120–150/acc, đăng lại 24–36h, khung 06:00–24:00, xếp khít
process.env.LCR_TEST = '1';
const { mock } = require('node:test');
// Lịch giả cố định ngày và dãy bốc giờ để kiểm tra hồi quy có thể chạy lại.
mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 8, 9).getTime() });
let seed = 433;
Math.random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
const fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr43-')); process.env.LCR_DATA_DIR = path.join(tmp, 'data');
const { DB } = require('../src/db');
const { PostEngine } = require('../src/poster');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const db = new DB(path.join(tmp, 'radar.db'));
const eng = new PostEngine(db); clearInterval(eng.timer); const st = eng.store, x = st.x;
const s0 = st.settings();
console.log('Cài đặt v4.3');
ok(s0.rampStart === 120 && s0.rampMax === 150 && s0.repostMin === 24 && s0.repostMax === 36 && s0.winTxt[0] === '06:00' && s0.winTxt[1] === '23:59', 'mặc định: 120→150/acc, đăng lại 24–36h, 06:00–24:00');
st.capFor('gb');
ok(st.settings().ramp.gb && st.settings().ramp.gb.since > 0, 'mức tăng dần được lưu mốc (trước đây không lưu → kẹt ở mức đầu)');
// 80 nhóm, 3 acc: ba 4 món, gb 2 món, er 1 món
const L = st.saveList({ name: 'Lớn', groups: Array.from({ length: 80 }, (_, i) => ({ url: 'https://www.facebook.com/groups/n' + i, name: 'Chợ gậy ' + i })) });
const titles = ['Revo 12.4', 'Peri PS05', 'Mezz EC9', 'BK Rush', 'Bao Crical', 'Cuetec AVID', 'Fury DL', 'Predator P3'];
db.upsertItems(titles.map((t, i) => ({ id: 'it' + i, name: t, status: 'Còn hàng', price: 1800000 })));
const mk = (title, acc) => st.saveJob({ title, acc, itemId: 'it' + titles.indexOf(title), captions: { [acc]: 'Pass ' + title + ' giá 1m8 ib em nha' }, lists: [L], groupMode: 'list', timeMode: 'auto' });
['Revo 12.4', 'Peri PS05', 'Mezz EC9', 'BK Rush'].forEach(t => mk(t, 'ba')); ['Bao Crical', 'Cuetec AVID'].forEach(t => mk(t, 'gb')); mk('Fury DL', 'er');
const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(0, 0, 0, 0);
const dk = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = dk(tomorrow);
const sum = acc => x.prepare(`SELECT COALESCE(SUM(size),0) n FROM pplan WHERE day = ? AND (? = '' OR acc = ?) AND status = 'cho'`).get(day, acc, acc).n;
console.log('Mục tiêu 100 lượt/ngày');
db.saveSettings({ postDailyTarget: 100, postPeakFocus: false });
eng.replan();
const n100 = sum('');
ok(n100 >= 95 && n100 <= 100, `ngày mai xếp được ${n100}/100`);
ok(sum('gb') > 0 && sum('er') > 0, `chia cho cả 3 acc: ba ${sum('ba')} · gb ${sum('gb')} · er ${sum('er')}`);
const plans = x.prepare(`SELECT acc, at, size FROM pplan WHERE day = ? ORDER BY acc, at`).all(day);
ok(plans.every(p => { const d = new Date(p.at); return d.getHours() >= 6; }), 'mọi phiên bắt đầu từ 06:00');
const tasks = x.prepare(`SELECT tasks FROM pplan WHERE day = ?`).all(day).flatMap(r => JSON.parse(r.tasks));
ok(new Set(tasks.map(t => t.jobId + '|' + t.gid)).size === tasks.length, 'không (món, nhóm) nào xếp 2 lần trong ngày');
console.log('Mục tiêu 300 (vượt sức) → xếp khít + báo thiếu');
db.saveSettings({ postDailyTarget: 300, postPeakFocus: false });
eng.replan();
const rep = eng.planReport(tomorrow);
const n300 = sum('');
const ba = plans.length ? x.prepare(`SELECT at, size FROM pplan WHERE day = ? AND acc = 'ba' ORDER BY at`).all(day) : [];
const gaps = ba.slice(1).map((p, i) => (p.at - ba[i].at) / 60e3);
ok(n300 > n100, `tăng mục tiêu → xếp thêm: ${n300}`);
// Từ 5.32.1, trần 3 bài/nhóm/ngày tính riêng từng tài khoản (trước đó cộng chung cả ba).
const byGroup = new Map(), byAccGroup = new Map();
for (const row of x.prepare("SELECT acc, tasks FROM pplan WHERE day = ? AND status = 'cho'").all(day)) {
  for (const {gid} of JSON.parse(row.tasks)) {
    byGroup.set(gid,(byGroup.get(gid) || 0) + 1);
    byAccGroup.set(row.acc + '|' + gid,(byAccGroup.get(row.acc + '|' + gid) || 0) + 1);
  }
}
ok(byGroup.size === 80 && Math.max(...byAccGroup.values()) <= 3, 'cả 80 nhóm đều có bài và không acc nào quá 3 lượt trong một nhóm');
ok(n300 > 240 && ['ba','gb','er'].every(acc => sum(acc) > 0 && sum(acc) <= 120),
  `vượt trần chung cũ 240 vì mỗi acc có 3 lượt/nhóm riêng, cả ba tài khoản trong giới hạn: ${n300}`);
ok(gaps.length > 5 && Math.max(...gaps) < 240, `phiên ba nối tiếp nhau (khoảng cách lớn nhất ${Math.round(Math.max(...gaps))} phút)`);
ok(rep.target === 300 && rep.short === 300 - n300 && rep.reasons.length > 0, 'báo "mục tiêu 300 → xếp được Y, thiếu Z vì…": ' + rep.reasons.join(' · '));
console.log('Giữ giờ phiên khi lưu món / đối soát');
db.saveSettings({ postDailyTarget: 100 }); eng.replan(undefined, { fresh: true });
const times = () => x.prepare(`SELECT acc, at FROM pplan WHERE day = ? AND status = 'cho' ORDER BY acc, at`).all(day).map(r => r.acc + '@' + r.at).join(',');
const t1 = times(); eng.markReplan(); eng.replan(); const t2 = times();
if (t1 !== t2) { const f = v => new Date(+v.split('@')[1]).toTimeString().slice(0, 5) + v[0]; console.log(t1.split(',').length, t2.split(',').length, t1.split(',').filter(v => !t2.includes(v)).map(f).join(' '), '|', t2.split(',').filter(v => !t1.includes(v)).map(f).join(' ')); }
ok(t1 === t2 && t1.length > 0, 'xếp lại ngầm (lưu món, đối soát…) → giờ các phiên giữ nguyên');
eng.replan(undefined, { fresh: true });
ok(times() !== t1, 'em bấm Xếp lại → bốc giờ mới');
const before = times().split(',').length; mk('Predator P3', 'gb'); eng.replan(); const after = times();
ok(after.split(',').length >= before - 1, 'thêm món → phiên cũ vẫn giữ giờ, chỉ đổi danh sách nhóm');
console.log('Đăng lại cùng nhóm sau 24–36 giờ');
const j = st.jobs()[0], g = 'n1';
ok(st.repostGap(j, g, Date.now(), st.settings()) >= 24 * 3600e3 && st.repostGap(j, g, Date.now(), st.settings()) <= 36 * 3600e3, 'khoảng đăng lại nằm trong 24–36 giờ');
console.log('Radar ↔ Đăng bài');
{
  const j = st.jobs()[0], now = Date.now(), M = 60e3, H = 3600e3;
  const add = (acc, gid, text, t, status = 'khong_ro') => Number(x.prepare(`INSERT INTO ppost (jobId, itemId, acc, gid, groupName, status, text, postedAt, hour, title) VALUES (?, ?, ?, ?, 'G', ?, ?, ?, 10, 't')`).run(j.id, j.itemId, acc, gid, status, text, t, ).lastInsertRowid);
  const seen = (id, gid, author, text, posted) => x.prepare(`INSERT INTO posts (id, link, groupId, author, text, capturedAt, postedApprox, own) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`).run(id, `https://www.facebook.com/groups/${gid}/posts/${id}`, gid, author, text, posted + 30 * M, posted);
  const cap = 'Pass ngọn Revo 12.4 carbon tình trạng đẹp 98% giá 4m5 ib em';
  const a1 = add('ba', 'r1', cap, now - 5 * H), a2 = add('ba', 'r1', cap, now - 40 * H, 'khong_thay'), a3 = add('gb', 'r2', 'Gia Bảo ra đi bao Crical 2x4 còn mới giá 5xx', now - 3 * H), a4 = add('ba', 'r3', cap, now - 2 * H);
  seen('9001', 'r1', 'Bá Long', cap, now - 5 * H + 1 * M);           // khớp a1 (giờ + chữ)
  seen('9002', 'r1', 'Bá Long', cap, now - 40 * H + 2 * M);          // khớp a2 (lượt bị đánh "Không tìm thấy")
  seen('9003', 'r2', 'Gia Bao', 'Gia Bảo ra đi bao Crical 2x4 còn mới giá 5xx', now - 3 * H);   // tên không dấu vẫn ra acc gb
  seen('9004', 'r3', 'Eric Ngô', cap, now - 2 * H);                 // khác acc → không lấy
  const n = st.matchRadar();
  const g = id => x.prepare('SELECT status, link FROM ppost WHERE id = ?').get(id);
  ok(n === 3 && g(a1).link.endsWith('/posts/9001') && g(a2).link.endsWith('/posts/9002') && g(a3).link.endsWith('/posts/9003'), 'Radar thấy bài của mình → lượt gửi thành Đã lên + có link (cả lượt lỡ đánh Không tìm thấy)');
  ok(g(a4).status === 'khong_ro', 'bài của acc khác không bị gán nhầm');
  ok(st.matchRadar() === 0, 'mỗi bài Radar chỉ gán 1 lần');
}
console.log('Up bài + bình luận đầu');
{
  const { chooseComment } = require('../src/poster');
  db.saveSettings({ postUpDelay: [3, 5], postUpCount: [2, 3], postUpGap: [10, 12] });
  const s = st.settings();
  ok(s.upDelay[0] === 3 && s.upCount[1] === 3 && s.upGap[0] === 10, 'đọc cài đặt up mới (giờ up, số lần, khoảng cách)');
  const j = st.jobs()[0], now = Date.now();
  const id = Number(x.prepare(`INSERT INTO ppost (jobId, itemId, acc, gid, groupName, status, text, postedAt, hour, title, link) VALUES (?, ?, 'ba', 'u1', 'G', 'ok', 'abc', ?, 10, 't', 'https://www.facebook.com/groups/u1/posts/77')`).run(j.id, j.itemId, now).lastInsertRowid);
  st.liveFollowUp(id, {}, s);
  const p = x.prepare('SELECT * FROM ppost WHERE id = ?').get(id);
  const slots = x.prepare('SELECT at FROM pup WHERE postId = ? ORDER BY at').all(id);
  const counts = new Map();
  for (const {at} of slots) {
    const date = dk(new Date(at));
    counts.set(date,(counts.get(date) || 0) + 1);
  }
  ok(p.upsMax === 14 && slots.length === 14 && p.nextUpAt === slots[0].at && slots[0].at > now &&
    [...counts.values()].join(',') === '4,5,5', 'lịch up 5.9.2: bình luận đầu và 4, 5, 5 lần up, giờ tiếp theo khớp');
  const T = st.settings().firstTexts.length ? st.settings().firstTexts : ['Giá {giá} có fix nhẹ, ib em nha', '{giá} ạ, ib em gửi thêm ảnh thật', 'Ai cần ib em nha, giá mềm'];
  const seen = new Set(); for (let i = 0; i < 40; i++) seen.add(st.commentText({ ...p, acc: 'ba', firstText: '' }, 'first', st.settings(), ''));
  ok(seen.size >= 3, `món chưa có giá vẫn có ${seen.size} câu bình luận đầu khác nhau (trước đây chỉ 1 câu)`);
  const c = {}; for (let i = 0; i < 300; i++) { const t = chooseComment(['up', 'Up ạ', 'up nha', 'còn nha'], { price: '', banned: [], history: [], samePost: [] }); c[t] = (c[t] || 0) + 1; }
  ok(Object.keys(c).length === 4 && Math.min(...Object.values(c)) > 40, 'câu up bốc ngẫu nhiên đều: ' + JSON.stringify(c));
}
console.log('Radar ghé kiểm nhóm vừa gửi + tỷ lệ lên theo nhóm');
{
  st.askRadarCheck('n5', 'Chợ gậy 5', Date.now() - 40 * 60e3);
  const { Scanner } = require('../src/scanner');
  const sc = Object.create(Scanner.prototype); sc.db = db; sc.acc = { id: 'q1' };
  const src = sc.pickCheck({ mode: 'groups' });
  ok(src && src.groupId === 'n5' && src.check && /sorting_setting=CHRONOLOGICAL/.test(src.url), 'gửi chưa có link → Radar ghé nhóm đó trước');
  ok(!sc.pickCheck({ mode: 'groups' }), 'ghé rồi thì 1,5 giờ sau mới ghé lần 2');
  const j = st.jobs()[0], old = Date.now() - 10 * 3600e3;
  for (let i = 0; i < 4; i++) x.prepare(`INSERT INTO ppost (jobId, itemId, acc, gid, groupName, status, text, postedAt, hour, title) VALUES (?, ?, 'ba', 'dead1', 'G', 'khong_thay', 'x', ?, 10, 't')`).run(j.id, j.itemId, old - i * 60e3);
  st._lr = null;
  ok(st.livePenalty('dead1') === -15 && st.livePenalty('n7') === 0, 'nhóm gửi 4 lần không lên lần nào → xếp sau (−15 điểm)');
}
{ // v4.3.22: ưu tiên giờ đông – có bài Radar đọc dồn vào 18–21h thì lịch nghiêng về chiều tối, không dồn 6h
  console.log('v4.3.22 giờ đông');
  const base = Date.now() - 2 * 864e5;
  const ins = x.prepare(`INSERT INTO posts (id, own, postedApprox, intent) VALUES (?, 0, ?, ?)`);
  try { for (let i = 0; i < 1200; i++) { const d = new Date(base - (i % 20) * 864e5); const h = i % 3 ? 18 + (i % 4) : 6 + (i % 14); d.setHours(h, i % 60, 0, 0); ins.run('pk' + i, d.getTime(), i % 2 ? 'MUA' : 'BAN'); } } catch (e) { console.log('  (bỏ qua chèn posts: ' + e.message + ')'); }
  st._hw = null; st._hwAt = 0;
  db.saveSettings({ postDailyTarget: 100, postPeakFocus: true }); eng.replan(undefined, { fresh: true });
  const ps = x.prepare(`SELECT at, size FROM pplan WHERE day = ?`).all(day);
  const by = h => ps.filter(p => new Date(p.at).getHours() === h).reduce((a, p) => a + p.size, 0);
  const early = by(6) + by(7), eve = [17, 18, 19, 20, 21].reduce((a, h) => a + by(h), 0);
  ok(ps.length > 0 && eve > early, `ưu tiên giờ đông: 6–7h ${early} lượt · 17–21h ${eve} lượt`);
  db.saveSettings({ postPeakFocus: false });
}
{ // v4.3.24: thống kê món theo acc
  const { itemStats } = require('../src/post-report');
  const a = itemStats(st, 'ba'), all = itemStats(st, 'all');
  ok(all.rows.length === 0 && a.rows.length > 0 && a.rows.every(r => r.sends >= r.live && r.days >= 0), `thống kê món acc ba: ${a.rows.length} món, chọn "Tất cả" thì trống`);
}
console.log(`\n${pass}/${pass + fail} đạt`); process.exit(fail ? 1 : 0);

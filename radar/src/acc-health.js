'use strict';
/* SỨC KHOẺ ACC: chỉ đọc số đã lưu, không mở thêm trang Facebook nào.
   Facebook thường bóp acc mà không hiện chữ gì, nên ngoài chữ cảnh báo (fb-warning.js) còn xem:
   · bài có thật sự lên không, tính theo kết quả SAU đối soát chứ không phải lúc vừa bấm Đăng
   · trong cùng một nhóm, acc khác lên mà acc này không lên → lỗi ở acc, không phải do nhóm duyệt bài
   · nhiều nhóm khác nhau liền nhau không cho đăng */
const { APPROVED } = require('./post-report');

const HOUR = 3600000, DAY = 24 * HOUR;
const SPAN = 5 * DAY;          // xét bài gửi trong 5 ngày gần nhất
const PEER_SPAN = 7 * DAY;     // acc khác trong cùng nhóm: xem rộng hơn một chút
const HELD = 12 * HOUR;        // chờ duyệt từ 12 giờ mới tính là chưa lên
const REST = 72;               // giờ nghỉ khi tự dừng
const SAME = { posts: 8, groups: 4, rate: 0.5 };        // so trong cùng nhóm: chắc hơn nên cần ít bài
const ALL = { posts: 20, groups: 8, rate: 0.35 };       // chưa có acc để so: cần nhiều bài và thấp hẳn
const WATCH = { posts: 10, rate: 0.6 };
const REFUSED_GROUPS = 4;
const UP_REST = [6, 24, 72];   // up không xác nhận được lặp lại trong 3 ngày thì nghỉ lâu dần
const REFUSED = /^Không thấy ô "Bạn viết gì đi|Nút Đăng không sáng|khung đăng chưa đóng/;
const ACCEPTED = /Facebook đã nhận bài/;
const WHY = { facebook: 'Facebook cảnh báo', login: 'cần đăng nhập lại hoặc xác minh', low: 'nhiều bài không lên', refused: 'nhiều nhóm không cho đăng', manual: 'Facebook hạn chế' };

function table(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS acc_event (id INTEGER PRIMARY KEY AUTOINCREMENT, acc TEXT, t INTEGER, kind TEXT, text TEXT DEFAULT '', shot TEXT DEFAULT '', until INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS acc_event_acc ON acc_event (acc, t)`);
}
function record(x, acc, { kind, text = '', shot = '', until = 0 }, now = Date.now()) {
  x.prepare('INSERT INTO acc_event (acc, t, kind, text, shot, until) VALUES (?, ?, ?, ?, ?, ?)').run(acc, now, kind, String(text).slice(0, 400), shot, until);
}
/* Lần dừng hoặc cho chạy lại gần nhất. Sau mốc until của nó thì đếm lại từ đầu, kẻo bài cũ làm acc bị dừng hoài. */
const lastStop = (x, acc) => x.prepare("SELECT kind, text, shot, t, until FROM acc_event WHERE acc = ? AND kind NOT IN ('up','probe') ORDER BY id DESC LIMIT 1").get(acc);
const pauseWhy = (x, acc) => WHY[lastStop(x, acc)?.kind] || WHY.facebook;

/* 1 = đã lên, 0 = chưa lên, null = chưa biết. Lượt app chưa kiểm được thì không tính là xấu. */
const RESULT = `CASE WHEN p.status = 'da_go' THEN 0 WHEN ${APPROVED} THEN 1 WHEN p.status = 'tu_choi' THEN 0
  WHEN p.status = 'cho_duyet' AND p.reviewedAt - p.postedAt >= ${HELD} THEN 0
  WHEN p.status = 'khong_thay' AND p.reason LIKE 'Không tìm thấy bài trên Facebook%' THEN 0 END`;
const pct = (n, of) => Math.round(100 * n / of);

function visibility(x, acc, now = Date.now()) {
  const from = Math.max(now - SPAN, lastStop(x, acc)?.until || 0);
  const mine = x.prepare(`SELECT gid, SUM(r) live, COUNT(*) n FROM (SELECT p.gid, ${RESULT} r FROM ppost p WHERE p.acc = ? AND p.postedAt >= ? AND p.postedAt <= ?)
    WHERE r IS NOT NULL GROUP BY gid`).all(acc, from, now);
  const peers = new Map(x.prepare(`SELECT gid, SUM(r) live, COUNT(*) n FROM (SELECT p.gid, ${RESULT} r FROM ppost p WHERE p.acc != ? AND p.postedAt >= ? AND p.postedAt <= ?)
    WHERE r IS NOT NULL GROUP BY gid`).all(acc, now - PEER_SPAN, now).map(r => [r.gid, r]));
  const out = { sent: 0, live: 0, same: { posts: 0, live: 0, groups: 0 }, strict: { posts: 0, groups: 0 }, rest: { posts: 0, live: 0, groups: 0 } };
  for (const g of mine) {
    const p = peers.get(g.gid);
    out.sent += g.n; out.live += g.live;
    if (p && p.live >= 2 && p.live / p.n >= 2 / 3) { out.same.posts += g.n; out.same.live += g.live; out.same.groups++; }
    // Cả acc này lẫn acc khác đều không lên: nhiều khả năng nhóm duyệt mọi người, không tính lỗi cho riêng acc này.
    if (p && p.n >= 3 && p.live / p.n <= 1 / 3 && g.live / g.n <= 1 / 3) { out.strict.posts += g.n; out.strict.groups++; continue; }
    out.rest.posts += g.n; out.rest.live += g.live; out.rest.groups++;
  }
  return out;
}
/* level: stop = nên dừng, watch = cần để ý, ok, few = chưa đủ số để kết luận */
function judge(x, acc, now = Date.now()) {
  const v = visibility(x, acc, now), { same, rest, strict } = v, out = (level, text) => ({ level, text, sent: v.sent, live: v.live });
  if (same.posts >= SAME.posts && same.groups >= SAME.groups && same.live / same.posts < SAME.rate)
    return out('stop', `Ở ${same.groups} nhóm mà acc khác lên bình thường, acc này gửi ${same.posts} bài chỉ lên ${same.live}. Nhiều khả năng Facebook hoặc admin đang chặn riêng acc này.`);
  if (rest.posts >= ALL.posts && rest.groups >= ALL.groups && rest.live / rest.posts < ALL.rate)
    return out('stop', `${rest.posts} bài ở ${rest.groups} nhóm chỉ lên ${rest.live} (${pct(rest.live, rest.posts)}%). Chưa đủ số của acc khác để so nên có thể do Facebook, cũng có thể do nhóm duyệt bài.`);
  if (v.sent < WATCH.posts) return out('few', v.sent ? `Mới có ${v.sent} bài biết kết quả, cần ${WATCH.posts} bài để đánh giá.` : 'Chưa có bài nào biết kết quả.');
  if (strict.posts > rest.posts && strict.groups >= ALL.groups)
    return out('watch', `Ở ${strict.groups} nhóm, acc nào gửi cũng không lên. Có thể do nhóm duyệt bài, cũng có thể các acc cùng bị hạn chế. Em mở Facebook xem thử vài nhóm.`);
  if (rest.posts < WATCH.posts) return out('few', `Mới có ${rest.posts} bài ở nhóm không duyệt chặt, cần ${WATCH.posts} bài để đánh giá.`);
  if (rest.live / rest.posts < WATCH.rate)
    return out('watch', `Chỉ ${pct(rest.live, rest.posts)}% bài lên được. Nên giảm số bài và xem lại các nhóm đang chờ duyệt.`);
  return out('ok', strict.posts ? `Lên bình thường. ${strict.posts} bài còn lại nằm ở nhóm duyệt mọi người.` : 'Bài lên bình thường.');
}
/* Nhiều nhóm KHÁC NHAU liền nhau không cho đăng, chưa có bài nào lọt. Một nhóm lỗi nhiều lần không tính.
   Phải từ 2 món khác nhau: chỉ một món bị từ chối thì lỗi ở bài đó (post-refused.js), không phạt acc. */
function refusedText(x, acc, now = Date.now()) {
  const groups = new Set(), jobs = new Set();
  for (const r of x.prepare('SELECT jobId, gid, status, msg FROM plog WHERE acc = ? AND t > ? ORDER BY t DESC, id DESC LIMIT 60').iterate(acc, Math.max(now - DAY, lastStop(x, acc)?.until || 0))) {
    if (['ok', 'cho_duyet'].includes(r.status) || ACCEPTED.test(r.msg || '')) break;
    if (REFUSED.test(r.msg || '')) { groups.add(r.gid); jobs.add(r.jobId); }
    if (groups.size >= REFUSED_GROUPS && jobs.size > 1) return `${groups.size} nhóm khác nhau liền nhau không cho acc này đăng, ở ${jobs.size} món khác nhau.`;
  }
  return '';
}
/* Số giờ nghỉ up sau khi up không xác nhận được 3 lần liền. */
function upRest(x, acc, now = Date.now()) {
  const before = x.prepare("SELECT COUNT(*) n FROM acc_event WHERE acc = ? AND kind = 'up' AND t > ?").get(acc, now - 3 * DAY).n;
  const hours = UP_REST[Math.min(before, UP_REST.length - 1)];
  record(x, acc, { kind: 'up', text: `Up không xác nhận được 3 lần liền, nghỉ up ${hours} giờ`, until: now + hours * HOUR }, now);
  return hours;
}

/* Chữ chụp từ trang Facebook dính cả nút bấm xung quanh. Nói lại bằng một câu dễ hiểu, câu lạ thì giữ nguyên. */
const MEANING = [
  [/giới hạn (tần suất|số lần)|limit how often|tạm thời|temporarily blocked/i, 'Facebook giới hạn tần suất: acc đăng bài, bình luận quá nhiều trong thời gian ngắn.'],
  [/danh tính|confirm your identity/i, 'Facebook đòi xác minh danh tính.'],
  [/đi ngược lại|goes against/i, 'Facebook báo bài trái Tiêu chuẩn cộng đồng.'],
  [/lạm dụng|misusing/i, 'Facebook cho là acc dùng tính năng này quá mức.'],
  [/hạn chế|restricted/i, 'Facebook đã hạn chế tài khoản này.']
];
const plain = (kind, text) => ['facebook', 'login'].includes(kind) && MEANING.find(([re]) => re.test(text))?.[1] || text;

/* Em xem Trạng thái tài khoản rồi ghi lại: acc nghỉ hết ngày đó. */
function restrictUntil(day, now = Date.now()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || '')), d = m && new Date(+m[1], m[2] - 1, +m[3], 23, 59);
  const bad = text => Object.assign(new Error(text), { http: 400 });
  if (!d || d.getMonth() !== m[2] - 1) throw bad('Chọn ngày hết hạn chế');
  if (d.getTime() <= now) throw bad('Ngày hết hạn chế phải từ hôm nay trở đi');
  if (d.getTime() > now + 366 * DAY) throw bad('Ngày hết hạn chế xa quá 1 năm, em kiểm tra lại');
  return d.getTime();
}
function report(store, now = Date.now()) {
  const x = store.x, s = store.settings();
  return { accounts: s.accs.map(a => {
    const until = Number(s.pausedUntil[a.id] || 0), stop = until > now ? lastStop(x, a.id) : null;
    return { acc: a.id, name: a.name, ...judge(x, a.id, now), pausedUntil: until > now ? until : 0, pauseText: stop ? plain(stop.kind, stop.text) : '',
      events: x.prepare("SELECT t, kind, text, until FROM acc_event WHERE acc = ? AND kind != 'resume' AND t > ? ORDER BY id DESC LIMIT 5").all(a.id, now - 60 * DAY).map(e => ({ ...e, text: plain(e.kind, e.text) })) };
  }) };
}
module.exports = { table, record, lastStop, judge, refusedText, upRest, restrictUntil, report, pauseWhy, RESULT, REFUSED, REST, WHY };

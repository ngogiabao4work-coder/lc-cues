'use strict';
/* MỘT MÓN BỊ NHIỀU NHÓM TỪ CHỐI: lỗi nằm ở bài, không phải ở acc.
   Từ 3 nhóm khác nhau từ chối, nhiều hơn số nhóm cho lên, trong khi món khác của cùng acc vẫn lên → dừng gửi riêng món đó.
   So chữ trong bài với các bài đang lên để chỉ ra chỗ đáng nghi. Long sửa bài hoặc bấm Đăng tiếp thì đếm lại từ đầu. */
const crypto = require('node:crypto');
const { APPROVED } = require('./post-report');

const DAY = 86400000;
const GROUPS = 3, SPAN = 7 * DAY, TEXTS = 30 * DAY;
// Đã soạn xong mà Facebook không cho gửi. Khác với nhóm không có ô viết bài: chưa đụng tới nội dung.
const BLOCKED = "(msg LIKE 'Nút Đăng không sáng%' OR msg LIKE '%khung đăng chưa đóng%')";
const REFUSED = "p.status IN ('tu_choi','da_go')";
const LINK = /(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:com|vn|net|me|ly)\b\S*/gi;
const PHONE = /(?:\+?84|0)(?:[ .-]?\d){9}(?!\d)/g;
const EMOJI = /\p{Extended_Pictographic}/gu;
const count = (text, re) => (text.match(re) || []).length;
const lettersOf = text => text.replace(/[^\p{L}]/gu, '');
const caps = text => { const l = lettersOf(text); return l.length >= 40 && lettersOf(l.replace(/[^\p{Lu}]/gu, '')).length / l.length > 0.5; };
// [tên, có trong bài không, cách sửa, sửa tự động]. Bản sửa giữ nguyên {giá} và {câu|câu}.
const SIGNS = [
  ['Có link trong bài', t => count(t, LINK) > 0, 'Bỏ link, khách hỏi thì gửi sau.', t => t.replace(LINK, '')],
  ['Có số điện thoại', t => count(t, PHONE) > 0, 'Bỏ số điện thoại, để khách nhắn tin.', t => t.replace(PHONE, '')],
  ['Viết hoa gần hết bài', caps, 'Viết thường lại, chỉ hoa tên gậy.', t => t.toLowerCase().replace(/(^|[\n.!?]\s*)(\p{Ll})/gu, (_, a, b) => a + b.toUpperCase())],
  ['Quá nhiều biểu tượng', t => count(t, EMOJI) > 8, 'Bớt còn vài biểu tượng.', t => { let n = 0; return t.replace(/\p{Extended_Pictographic}\uFE0F?/gu, e => ++n > 4 ? '' : e); }],
  ['Có chữ dễ bị hiểu là hàng giả', t => /(?<![\p{L}\d])(fake|super|rep|replica|nhái|1:1)(?![\p{L}\d])/iu.test(t), 'Ghi rõ hãng và tình trạng, bỏ chữ dễ hiểu lầm.', null],
  ['Bài dài', t => t.length > 900, 'Rút gọn còn tên, tình trạng, giá và chỗ xem.', null]
];
// Bỏ số và link xong mà dòng chỉ còn "LH:" thì bỏ luôn dòng đó.
const CONTACT = /^[ \t]*(?:(?:lh|liên hệ|zalo|sđt|sdt|đt|call|hotline|phone|ib)(?!\p{L})|[:·,.\/|()-]|[ \t])+$\n?/gimu;
const tidy = text => text.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, '').replace(CONTACT, '').replace(/\n{3,}/g, '\n\n').trim();

function table(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS post_refused (jobId INTEGER PRIMARY KEY, sig TEXT DEFAULT '', since INTEGER DEFAULT 0, heldAt INTEGER DEFAULT 0, groups INTEGER DEFAULT 0)`);
}
const signature = j => crypto.createHash('sha1').update(JSON.stringify([j.captions, j.images, j.collage?.key || '', (j.members || []).length])).digest('hex');
const row = (x, id) => x.prepare('SELECT * FROM post_refused WHERE jobId = ?').get(id);
/* Câu báo khi món đang dừng, rỗng là gửi được. Sửa bài xong thì gửi lại được ngay. */
function holdText(store, j) {
  const r = store.statement('refusedHold', 'SELECT sig, groups FROM post_refused WHERE jobId = ? AND heldAt > 0').get(j.id);
  return r && r.sig === signature(j) ? `${r.groups} nhóm từ chối bài này, chờ em sửa` : '';
}

/* Mỗi nhóm một dòng, lần từ chối mới nhất. */
function refusals(x, jobId, since) {
  const rows = x.prepare(`SELECT p.gid, p.groupName name, p.acc, p.reason, p.text, p.link, p.postedAt t FROM ppost p WHERE p.jobId = ? AND p.postedAt > ? AND ${REFUSED}
    UNION ALL SELECT gid, name, acc, msg, text, url, t FROM plog WHERE jobId = ? AND t > ? AND status = 'loi' AND ${BLOCKED} ORDER BY t DESC`).all(jobId, since, jobId, since);
  return [...new Map(rows.reverse().map(r => [r.gid, r])).values()].reverse();
}
/* Món khác của các acc này cũng bị từ chối nhiều thì lỗi ở acc hoặc nhóm, để phần Sức khoẻ tài khoản lo. */
function othersFine(x, jobId, accs, since) {
  const r = x.prepare(`SELECT COALESCE(SUM(${APPROVED}),0) live, COALESCE(SUM(${REFUSED}),0) bad FROM ppost p
    WHERE p.jobId != ? AND p.postedAt > ? AND p.acc IN (SELECT value FROM json_each(?))`).get(jobId, since, JSON.stringify(accs));
  const blocked = x.prepare(`SELECT COUNT(*) n FROM plog WHERE jobId != ? AND t > ? AND status = 'loi' AND ${BLOCKED} AND acc IN (SELECT value FROM json_each(?))`).get(jobId, since, JSON.stringify(accs)).n;
  return r.bad + blocked < 3 || r.live > r.bad + blocked;
}
/* Soát mọi món đang bật. Trả về các món vừa bị dừng. */
function check(store, now = Date.now()) {
  const x = store.x, stopped = [];
  const save = x.prepare('INSERT INTO post_refused (jobId, sig, since, heldAt, groups) VALUES (?, ?, ?, ?, ?) ON CONFLICT(jobId) DO UPDATE SET sig = excluded.sig, since = excluded.since, heldAt = excluded.heldAt, groups = excluded.groups');
  for (const j of store.jobs()) {
    if (!j.active || j.status === 'daban') continue;
    const old = row(x, j.id), sig = signature(j);
    if (old && old.sig !== sig) { save.run(j.id, sig, now, 0, 0); continue; }   // Long đã sửa bài: đếm lại
    if (old?.heldAt) continue;
    const since = Math.max(old?.since || 0, now - SPAN), bad = refusals(x, j.id, since);
    if (!old) save.run(j.id, sig, 0, 0, 0);
    if (bad.length < GROUPS) continue;
    const live = x.prepare(`SELECT COUNT(DISTINCT gid) n FROM ppost p WHERE p.jobId = ? AND p.postedAt > ? AND ${APPROVED}`).get(j.id, since).n;
    if (bad.length <= live || !othersFine(x, j.id, [...new Set(bad.map(r => r.acc))], since)) continue;
    save.run(j.id, sig, old?.since || 0, now, bad.length);
    stopped.push({ id: j.id, title: j.title, acc: bad[0].acc, groups: bad.length });
  }
  return stopped;
}
/* Long bấm Đăng tiếp: giữ nguyên bài và đếm lại từ đầu. */
function resume(store, id, now = Date.now()) {
  const j = store.job(id);
  if (!j) throw Object.assign(new Error('Không còn bài này'), { http: 404 });
  store.x.prepare('UPDATE post_refused SET sig = ?, since = ?, heldAt = 0, groups = 0 WHERE jobId = ?').run(signature(j), now, j.id);
}
/* Chỗ khác với các bài đang lên. Càng ít bài lên có dấu đó thì càng đáng nghi. */
function suspects(store, jobId, text, now = Date.now()) {
  const good = store.x.prepare(`SELECT p.text FROM ppost p WHERE p.jobId != ? AND p.postedAt > ? AND p.text != '' AND ${APPROVED} ORDER BY p.postedAt DESC LIMIT 200`).all(jobId, now - TEXTS).map(r => r.text);
  const out = [];
  for (const [label, test, fix] of SIGNS) {
    if (!test(text)) continue;
    const share = good.length >= 10 ? good.filter(test).length / good.length : null;
    if (share !== null && share >= 0.3) continue;
    out.push({ label, fix, share, compared: good.length });
  }
  return out.sort((a, b) => (a.share ?? 1) - (b.share ?? 1));
}
const NO_REASON = /Chưa thấy lý do|^Nút Đăng không sáng|khung đăng chưa đóng/;
/* Danh sách món đang dừng, kèm chỗ đáng nghi và bản sửa gợi ý cho từng acc. */
function list(store, now = Date.now()) {
  const x = store.x, s = store.settings();
  return x.prepare('SELECT * FROM post_refused WHERE heldAt > 0 ORDER BY heldAt DESC').all().flatMap(r => {
    const j = store.job(r.jobId);
    if (!j || !j.active || j.status === 'daban' || !holdText(store, j)) return [];
    const bad = refusals(x, j.id, Math.max(r.since, r.heldAt - SPAN)), acc = bad[0]?.acc || j.acc;
    const text = j.captions[acc] || '', found = suspects(store, j.id, text, now);
    const fixes = SIGNS.filter(([label, , , fix]) => fix && found.some(f => f.label === label));
    const suggest = {};
    for (const [id, caption] of Object.entries(j.captions)) {
      const next = tidy(fixes.reduce((t, [, test, , fix]) => test(t) ? fix(t) : t, caption));
      if (next && next !== tidy(caption)) suggest[id] = next;
    }
    return [{ id: j.id, title: j.title, kind: j.kind, acc, accName: store.accName(acc, s), at: r.heldAt, text, suspects: found, suggest, noPhoto: !j.images.length,
      groups: bad.map(b => ({ gid: b.gid, name: b.name || b.gid, acc: store.accName(b.acc, s), link: b.link, reason: NO_REASON.test(b.reason || '') ? '' : b.reason || '', blocked: /^Nút Đăng|khung đăng/.test(b.reason || '') })) }];
  });
}
const total = store => store.x.prepare('SELECT jobId FROM post_refused WHERE heldAt > 0').all()
  .filter(r => { const j = store.job(r.jobId); return j?.active && j.status !== 'daban' && holdText(store, j); }).length;
/* Dùng bản sửa gợi ý: chỉ đổi chữ, giữ mọi cài đặt khác của bài. */
function apply(store, id, now = Date.now()) {
  const item = list(store, now).find(r => r.id === Number(id)), j = item && store.job(id);
  if (!item) throw Object.assign(new Error('Bài này không còn bị dừng'), { http: 409 });
  if (!Object.keys(item.suggest).length) throw Object.assign(new Error('Chưa có bản sửa gợi ý cho bài này'), { http: 409 });
  const captions = { ...j.captions, ...item.suggest };
  store.x.prepare('UPDATE pjob SET captions = ?, caption = ?, updatedAt = MAX(updatedAt + 1, ?) WHERE id = ?').run(JSON.stringify(captions), captions[j.acc] || Object.values(captions)[0], now, j.id);
  resume(store, id, now);
}
module.exports = { table, check, resume, apply, list, total, holdText, suspects, GROUPS };

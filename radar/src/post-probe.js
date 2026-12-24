'use strict';
/* ĐĂNG DÒ: acc đang nghỉ vì Facebook hạn chế thì mỗi ngày gửi đúng MỘT bài tới hạn để xem đã hết hạn chế chưa.
   Bài lên được → cho acc chạy lại với mức đã hạ. Facebook cảnh báo → nghỉ tiếp.
   Một nhóm không nhận bài thì chưa nói được gì về acc: hôm sau thử nhóm khác, hai nhóm liền nhau không nhận mới nghỉ tiếp.
   Acc cần đăng nhập hoặc xác minh thì không dò. Lượt dò vẫn qua mọi kiểm tra trước khi gửi, chỉ bỏ qua đúng chữ "đang nghỉ". */
const accHealth = require('./acc-health');
const { REVIEW_WAIT } = require('./publication-review');

const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const COOL = 12 * HOUR;       // vừa bị dừng thì đợi ít nhất nửa ngày, và phải sang ngày khác
const GIVE_UP = 20 * HOUR;    // quá mốc này mà chưa rõ thì thôi, hôm sau dò bài khác
const HOLD = 36 * HOUR;       // chưa lên thì nghỉ tới sau lượt dò kế tiếp
const STREAK = 4 * DAY;       // hai lượt dò cách nhau quá mốc này thì không tính là liền nhau
const RETRY = 10 * MINUTE;    // chưa có bài tới hạn thì lát nữa tìm lại
const dayKey = t => { const d = new Date(t); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
const minuteOf = t => new Date(t).getHours() * 60 + new Date(t).getMinutes();
const spread = text => { let h = 7; for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h % 1000) / 1000; };

function table(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS post_probe (acc TEXT, day TEXT, at INTEGER, runId INTEGER DEFAULT 0, postId INTEGER DEFAULT 0,
    gid TEXT DEFAULT '', groupName TEXT DEFAULT '', title TEXT DEFAULT '', result TEXT DEFAULT '', doneAt INTEGER DEFAULT 0, PRIMARY KEY (acc, day))`);
}
const last = (x, acc) => x.prepare('SELECT * FROM post_probe WHERE acc = ? ORDER BY at DESC LIMIT 1').get(acc);

/* Lần dừng đang có hiệu lực, hoặc null khi acc không cần dò. */
function restriction(st, acc, s) {
  if (!s.probeOn || !st.paused(acc, s)) return null;
  const stop = accHealth.lastStop(st.x, acc) || { kind: 'facebook', t: 0 };
  return stop.kind === 'login' ? null : stop;
}
/* Mỗi ngày một giờ khác nhau, trong nửa đầu khung giờ đăng để còn kịp đối soát trong ngày. */
function planned(acc, t, s) {
  const [from, to] = s.win, room = Math.max(0, (to - from) / 2 - 30), d = new Date(t);
  return d.setHours(0, from + 30 + Math.round(spread(acc + dayKey(t)) * room), 0, 0);
}
/* Mốc được dò kế tiếp. */
function nextAt(st, acc, s, now) {
  const stop = restriction(st, acc, s);
  if (!stop) return 0;
  const prior = last(st.x, acc);
  for (let k = 0; k < 4; k++) {
    const d = new Date(now); d.setDate(d.getDate() + k);
    const at = planned(acc, d.getTime(), s), key = dayKey(at);
    if (prior?.day === key || dayKey(stop.t) === key) continue;
    const ready = Math.max(at, stop.t + COOL);
    if (dayKey(ready) !== key || minuteOf(ready) > s.win[1] || (k === 0 && minuteOf(now) > s.win[1])) continue;
    return ready;
  }
  return 0;
}
/* Ưu tiên nhóm gần đây bài thật sự lên, kẻo nhóm chờ duyệt làm tưởng acc còn bị chặn. Không dùng bài tổng và ký gửi. */
function pick(st, acc, s, now) {
  const rates = st.liveRates(now), found = [];
  const tried = new Set(st.x.prepare("SELECT gid FROM post_probe WHERE acc = ? AND at > ? AND result IN ('nhom', 'chua', 'khong_ro')").all(acc, now - 7 * DAY).map(r => r.gid));
  for (const j of st.jobs()) {
    if (j.kind === 'tong' || j.kind === 'kygui' || st.stockIssue(j) || !String(j.captions[acc] || '').trim()) continue;
    for (const g of st.dueGroups(j, acc, s, now)) {
      const r = rates.get(g.gid);
      if (r && r.sent >= 3 && !r.live) continue;
      found.push({ j, g, score: (r ? r.live / r.sent * Math.min(1, r.sent / 3) : 0) * 10 + (j.acc === acc ? 1 : 0) - (tried.has(g.gid) ? 20 : 0) });
    }
  }
  return found.sort((a, b) => b.score - a.score)[0] || null;
}

const finish = (x, probe, result, now) => x.prepare("UPDATE post_probe SET result = ?, doneAt = ? WHERE acc = ? AND day = ? AND result = ''").run(result, now, probe.acc, probe.day).changes;
/* Chưa lên: nghỉ tới sau lượt dò kế tiếp. Em đã tự bỏ nghỉ sau lúc dò thì để yên. */
function stillBlocked(eng, probe, text, now) {
  const st = eng.store, s = st.settings(), stop = accHealth.lastStop(st.x, probe.acc);
  finish(st.x, probe, 'chua', now);
  accHealth.record(st.x, probe.acc, { kind: 'probe', text }, now);
  eng.db.log('info', `[Đăng · ${st.accName(probe.acc)}] ${text}`);
  if (stop?.kind === 'login' || (stop?.kind === 'resume' && stop.t > probe.at)) return;
  st.db.saveSettings({ postPausedUntil: { ...s.pausedUntil, [probe.acc]: Math.max(Number(s.pausedUntil[probe.acc] || 0), now + HOLD) } });
  eng.markReplan();
}
/* Bài dò không lên ở một nhóm. Lượt dò liền trước cũng không lên ở nhóm khác thì mới coi là acc còn bị hạn chế. */
function notUp(eng, probe, text, now) {
  const x = eng.store.x, prior = x.prepare('SELECT gid, at, result FROM post_probe WHERE acc = ? AND at < ? ORDER BY at DESC LIMIT 1').get(probe.acc, probe.at);
  if (prior && ['nhom', 'chua'].includes(prior.result) && prior.gid !== probe.gid && probe.at - prior.at < STREAK)
    return stillBlocked(eng, probe, `${text} Hai nhóm liền nhau đều vậy nên acc nghỉ tiếp, mai thử lại.`, now);
  finish(x, probe, 'nhom', now);
  accHealth.record(x, probe.acc, { kind: 'probe', text: `${text} Một nhóm chưa đủ để kết luận, mai thử nhóm khác.` }, now);
}
/* Đọc kết quả của lượt dò sau khi Radar hoặc phần đối soát đã xác nhận. */
function settle(eng, acc, now) {
  const st = eng.store, x = st.x, probe = last(x, acc);
  if (!probe || probe.result) return;
  if (!probe.postId) { if (now - probe.at > HOUR) finish(x, probe, 'khong_gui', now); return; }   // app tắt giữa lúc dò
  const post = x.prepare(`SELECT status, ${accHealth.RESULT} live FROM ppost p WHERE id = ?`).get(probe.postId), live = post?.live;
  const where = `"${probe.title}" ở nhóm ${probe.groupName || probe.gid}`;
  // Nhóm chưa từng thấy bài lên thì chờ duyệt lâu không nói được gì về acc.
  if (live === 0 && post.status === 'cho_duyet' && !st.liveRates(now).get(probe.gid)?.live) { finish(x, probe, 'khong_ro', now); return; }
  if (live === 0) return notUp(eng, probe, `Đăng dò ${where}: bài chưa lên.`, now);
  if (live !== 1) { if (now - probe.at > GIVE_UP) finish(x, probe, 'khong_ro', now); return; }
  finish(x, probe, 'len', now);
  const stop = accHealth.lastStop(x, acc);
  if (!st.paused(acc) || stop?.kind === 'login' || stop?.t > probe.at) return;   // vừa có cảnh báo mới sau lượt dò
  st.unpause(acc);
  eng.markReplan();
  const text = `Đăng dò ${where}: bài đã lên. Cho acc chạy lại với mức đã hạ.`;
  accHealth.record(x, acc, { kind: 'probe', text }, now);
  eng.db.log('alert', `[Đăng · ${st.accName(acc)}] ✅ ${text}`);
  return text;
}

/* Gọi trong nhịp chung của máy đăng khi acc rảnh. Trả lời acc này vừa được cho chạy lại hay chưa. */
function tick(eng, r, s, now = Date.now()) {
  const st = eng.store, acc = r.acc.id, freed = settle(eng, acc, now);
  if (freed || r.busy || r.queue.length || minuteOf(now) < s.win[0] || minuteOf(now) > s.win[1]) return freed;
  const probe = last(st.x, acc);
  if (probe && !probe.result && probe.postId) {
    const p = st.x.prepare('SELECT id, MAX(nextReviewAt, postedAt + ?) dueAt FROM ppost WHERE id = ?').get(REVIEW_WAIT, probe.postId);
    if (p?.id && st.paused(acc, s) && p.dueAt <= now && (r.nextReview || 0) <= now) r.enqueue({ kind: 'review', id: p.id });
    return;
  }
  const at = nextAt(st, acc, s, now);
  if (!at || at > now || now < (r.nextProbe || 0)) return;
  r.nextProbe = now + RETRY;
  if (pick(st, acc, s, now)) r.enqueue({ kind: 'probe', id: 0 });
}
/* Bài dò đang chờ kết quả ở nhóm này thì được mở nhóm để đối soát dù acc đang nghỉ. */
const waiting = (x, acc, gid) => { const p = last(x, acc); return !!p && !p.result && !!p.postId && p.gid === String(gid); };

async function run(r) {
  const eng = r.eng, st = r.st, x = st.x, s = st.settings(), acc = r.acc.id, now = Date.now();
  const open = last(x, acc);
  if (open && !open.result && open.postId) return;
  const at = nextAt(st, acc, s, now), task = at && at <= now && s.on && pick(st, acc, s, now);
  if (!task) return;
  const { j, g } = task, probe = { acc, day: dayKey(now), at: now };
  const runId = Number(x.prepare("INSERT INTO prun (jobId, acc, slot, kind, status, total, createdAt, startedAt) VALUES (?, ?, ?, 'do', 'dang', 1, ?, ?)")
    .run(j.id, acc, new Date(now).toISOString(), now, now).lastInsertRowid);
  x.prepare('INSERT INTO post_probe (acc, day, at, runId, gid, groupName, title) VALUES (?, ?, ?, ?, ?, ?, ?)').run(acc, probe.day, now, runId, g.gid, g.name || '', j.title || '');
  const end = (status, count, msg = '') => x.prepare(`UPDATE prun SET status = ?, ${count} = 1, msg = ?, endedAt = ? WHERE id = ?`).run(status, msg, Date.now(), runId);
  const sent = () => x.prepare('SELECT MAX(publicationId) id FROM plog WHERE runId = ?').get(runId).id || 0;
  r.cur = { runId, jobId: j.id, title: j.title, i: 1, n: 1, group: g.name || g.gid };
  r.phase = `Đăng dò "${j.title}" – nhóm ${g.name || g.gid}`;
  let res;
  try { res = await r.postOne(j, g, { runId, scheduled: true, probe: true }); }
  catch (e) {
    end(e.blocked ? 'chan' : 'loi', 'fail', e.message);
    if (e.blocked && !e.login) stillBlocked(eng, probe, `Đăng dò "${j.title}": Facebook vẫn cảnh báo, acc nghỉ tiếp.`, Date.now());
    else finish(x, probe, 'khong_gui', Date.now());
    throw e;
  }
  const postId = sent();
  x.prepare('UPDATE post_probe SET postId = ? WHERE acc = ? AND day = ?').run(postId, acc, probe.day);
  end('xong', { ok: 'ok', cho_duyet: 'pending', khong_ro: 'uncertain' }[res.status] || 'fail', res.msg || '');
  if (!postId) {
    if (accHealth.REFUSED.test(res.msg || '')) notUp(eng, { ...probe, gid: g.gid }, `Đăng dò "${j.title}": nhóm ${g.name || g.gid} không cho đăng.`, Date.now());
    else finish(x, probe, 'khong_gui', Date.now());
  }
}

/* Phần Sức khoẻ tài khoản: trạng thái chung và lượt dò của từng acc. */
function report(store, now = Date.now()) {
  const s = store.settings(), out = accHealth.report(store, now);
  return { ...out, probeOn: s.probeOn, accounts: out.accounts.map(a => {
    const p = last(store.x, a.acc), stop = restriction(store, a.acc, s);
    return { ...a, probe: stop && s.on ? { next: nextAt(store, a.acc, s, now),
      last: p && p.at > stop.t - DAY ? { at: p.at, title: p.title, group: p.groupName || p.gid, result: p.result } : null } : null };
  }) };
}
module.exports = { table, tick, run, waiting, report, nextAt, pick, settle, last };

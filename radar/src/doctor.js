'use strict';
/* v5.35.0: KHÁM TỔNG QUÁT – quét dữ liệu thật của Radar, liệt kê lỗi, mâu thuẫn và điểm nghẽn.
   Chỉ đọc. Gọi qua GET /api/app/kham (app đang chạy) hoặc `npm run kham` (in ra màn hình và lưu data/kham-*.txt).
   Mỗi phát hiện: { level: 'loi' | 'mau_thuan' | 'nghen', area, title, detail[], fix } */
const fs = require('node:fs');
const path = require('node:path');

const DAY = 864e5, H = 36e5;
const short = (s, n = 90) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

function dirSize(dir, depth = 0) {
  let n = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isFile()) n += fs.statSync(p).size;
      else if (e.isDirectory() && depth < 6) n += dirSize(p, depth + 1);
    }
  } catch { }
  return n;
}
const mb = n => Math.round(n / 1e6) + ' MB';

function runDoctor({ engine, db, dataDir, version, now = Date.now(), drive = null, inventory = null, deep = true }) {
  const st = engine.store, x = st.x, s = st.settings(), out = [];
  const add = (level, area, title, detail = [], fix = '') => out.push({ level, area, title, detail: [].concat(detail).filter(Boolean).slice(0, 12), fix });
  const q = (sql, ...a) => { try { return x.prepare(sql).all(...a); } catch { return []; } };
  const one = (sql, ...a) => { try { return x.prepare(sql).get(...a); } catch { return null; } };
  const accName = id => (s.accs.find(a => a.id === id) || {}).name || id;
  const jobs = st.jobs();

  /* ---------------- LỖI ---------------- */
  const errs = q(`SELECT substr(msg,1,70) m, COUNT(*) n, COUNT(DISTINCT gid) g FROM plog WHERE t > ? AND status = 'loi' GROUP BY m ORDER BY n DESC LIMIT 8`, now - 7 * DAY);
  if (errs.length) add('loi', 'Đăng bài', `Lỗi khi đăng 7 ngày qua: ${errs.reduce((a, r) => a + r.n, 0)} lượt`,
    errs.map(r => `${r.n}× (${r.g} nhóm) ${short(r.m.replace(/ · ảnh:.*/, ''))}`), 'Bấm vào phiên trong Lịch đăng để xem ảnh chụp lỗi; lỗi lặp ở cùng nhóm thì gỡ nhóm khỏi list.');

  const loudGroups = q(`SELECT acc, gid, MAX(name) name, COUNT(*) n FROM plog WHERE t > ? AND status = 'loi' GROUP BY acc, gid HAVING n >= 3 ORDER BY n DESC LIMIT 10`, now - 7 * DAY);
  if (loudGroups.length) add('loi', 'Nhóm', `${loudGroups.length} nhóm lỗi từ 3 lần trở lên trong 7 ngày`,
    loudGroups.map(r => `${accName(r.acc)} · ${short(r.name || r.gid, 50)} (${r.gid}): ${r.n} lần`), 'Kiểm tra acc còn trong nhóm, nhóm còn cho đăng; gỡ khỏi list nếu hỏng hẳn.');

  const appErrs = q(`SELECT level, substr(msg,1,80) m, COUNT(*) n FROM logs WHERE t > ? AND level IN ('error','alert') AND msg NOT LIKE '%Khách hỏi%' GROUP BY m ORDER BY n DESC LIMIT 8`, now - DAY);
  if (appErrs.length) add('loi', 'Ứng dụng', `Cảnh báo nghiêm trọng 24 giờ qua`, appErrs.map(r => `${r.n}× ${short(r.m)}`));

  const warns = q(`SELECT substr(msg,1,60) m, COUNT(*) n FROM logs WHERE t > ? AND level = 'warn' AND msg NOT LIKE 'Chậm%' AND msg NOT LIKE '%Kiểm tra trước phiên%' GROUP BY m HAVING n >= 5 ORDER BY n DESC LIMIT 8`, now - DAY);
  if (warns.length) add('loi', 'Ứng dụng', 'Cảnh báo lặp lại nhiều trong 24 giờ', warns.map(r => `${r.n}× ${short(r.m)}`));

  try {
    const f = path.join(dataDir, 'loi-khoi-dong.txt');
    const lines = fs.readFileSync(f, 'utf8').trim().split(/\r?\n/).filter(l => /^\[/.test(l)).slice(-30);
    const recent = lines.filter(l => { const m = l.match(/\[(\d\d)\/(\d\d)\/(\d{4})/); return m && now - new Date(+m[3], +m[2] - 1, +m[1]).getTime() < 3 * DAY; });
    if (recent.length) add('loi', 'Khởi động', `${recent.length} lần app không mở được / dừng bất thường trong 3 ngày`, recent.slice(-6).map(l => short(l, 110)));
  } catch { }

  const stuckRuns = q(`SELECT id, acc, startedAt FROM prun WHERE status = 'dang' AND startedAt < ?`, now - 3 * H);
  if (stuckRuns.length) add('loi', 'Đăng bài', `${stuckRuns.length} lượt đăng "đang chạy" quá 3 giờ`, stuckRuns.map(r => `#${r.id} ${accName(r.acc)} từ ${new Date(r.startedAt).toLocaleString('vi-VN')}`), 'Mở Lịch đăng, dừng hoặc huỷ phiên kẹt.');

  const noCaption = jobs.filter(j => j.active && j.status !== 'daban' && j.timeMode === 'auto' && !st.stockIssue(j) && !st.accFor(j, s));
  if (noCaption.length) add('loi', 'Bài đăng', `${noCaption.length} bài đang bật nhưng không acc nào đăng được (thiếu caption hoặc acc bị chặn)`,
    noCaption.map(j => `#${j.id} ${short(j.title, 50)}`), 'Viết caption cho acc chính của bài.');

  /* ---------------- MÂU THUẪN ---------------- */
  const stockBad = [];
  for (const j of jobs) {
    if (!j.active || j.status === 'daban') continue;
    const issue = st.stockIssue(j);
    if (issue && !/tắt đăng/.test(issue)) stockBad.push(`#${j.id} ${short(j.title, 45)}: ${issue}`);
  }
  if (stockBad.length) add('mau_thuan', 'Bài đăng ↔ Kho', `${stockBad.length} bài đang bật nhưng Kho nói không đăng được`, stockBad, 'Tắt bài hoặc sửa trạng thái món trong Kho Notion.');

  const priceIssues = [];
  for (const j of jobs) {
    if (!j.active || j.status === 'daban') continue;
    try { const r = st.priceTextReport(j, s); for (const u of r.unsure.slice(0, 2)) priceIssues.push(`#${j.id} ${short(j.title, 35)} · ${u.where}: "${short(u.text, 30)}" (${u.why})`); } catch { }
  }
  if (priceIssues.length) add('mau_thuan', 'Giá', `${priceIssues.length} chỗ giá gõ tay khác giá Kho`, priceIssues, 'Đổi sang {giá} / {giá mx}, hoặc khai báo giá phụ nếu là giá món khác.');

  const noPrice = q(`SELECT i.id, i.name FROM items i WHERE i.status = 'Còn hàng' AND (i.price IS NULL OR i.price <= 0) AND i.id NOT LIKE 'trade:%'`);
  if (noPrice.length) add('mau_thuan', 'Kho', `${noPrice.length} món Còn hàng chưa có giá bán`, noPrice.map(r => short(r.name, 60)), 'Điền "Giá bán đề xuất" trong Kho Notion.');

  const noDir = q(`SELECT i.id, i.name FROM items i LEFT JOIN itemdir d ON d.itemId = i.id WHERE i.status = 'Còn hàng' AND d.itemId IS NULL AND i.id NOT LIKE 'trade:%'`);
  if (noDir.length) add('mau_thuan', 'Kho ↔ Drive', `${noDir.length} món Còn hàng chưa nối thư mục ảnh Drive`, noDir.map(r => short(r.name, 60)));

  if (drive) {
    const soldDir = q(`SELECT i.id, i.name FROM items i JOIN itemdir m ON m.itemId = i.id JOIN drivedirs d ON d.dir = m.dir WHERE i.status = 'Còn hàng' AND d.place = 'ban'`);
    if (soldDir.length) add('mau_thuan', 'Kho ↔ Drive', `${soldDir.length} món Kho ghi Còn hàng nhưng ảnh đã nằm trong Đã Bán`, soldDir.map(r => short(r.name, 60)), 'Xác nhận lại trạng thái trong Kho Notion.');
    const keptDir = q(`SELECT i.id, i.name FROM items i JOIN itemdir m ON m.itemId = i.id JOIN drivedirs d ON d.dir = m.dir WHERE i.status = 'Đã bán' AND d.place = 'kho'`);
    if (keptDir.length) add('mau_thuan', 'Kho ↔ Drive', `${keptDir.length} món đã bán nhưng ảnh vẫn ở thư mục Kho`, keptDir.map(r => short(r.name, 60)));
  }

  if (Number(s.dailyTarget) || Object.keys(s.accTargets || {}).length) {
    const lines = [];
    for (const a of s.accs) {
      const t = st.targetOf(a.id, s), cap = st.capFor ? st.capFor(a.id, s, now).base : 0;
      if (t && cap && t > cap) lines.push(`${a.name}: mục tiêu ${t} > mức an toàn tuần ${cap}`);
    }
    if (lines.length) add('mau_thuan', 'Cài đặt', 'Mục tiêu gửi cao hơn mức an toàn tuần', lines);
  }
  if (s.win && s.win[0] < 6 * 60) add('mau_thuan', 'Cài đặt', `Khung giờ đăng bắt đầu ${s.winTxt?.[0]} – sớm hơn 6h sáng, ít người lướt và dễ bị chú ý`);

  try {
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const ui = html.match(/const UI_VERSION\s*=\s*'([^']+)'/)?.[1];
    if (ui && ui !== version) add('mau_thuan', 'Phiên bản', `Giao diện ${ui} khác máy chủ ${version}`, [], 'Khởi động lại Radar.');
  } catch { }

  /* ---------------- ĐIỂM NGHẼN ---------------- */
  try {
    const rep = engine.planReport(new Date(now));
    const short3 = rep.accs.filter(a => a.target && a.planned < a.target);
    if (short3.length) add('nghen', 'Lịch đăng', 'Hôm nay chưa đủ mục tiêu', short3.map(a => `${a.name}: ${a.planned}/${a.target} – ${a.why}${a.dueLeft ? ` (còn ${a.dueLeft} cặp tới hạn)` : ''}`));
    const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1);
    const rep2 = engine.planReport(tomorrow).accs.filter(a => a.target && a.planned < a.target);
    if (rep2.length) add('nghen', 'Lịch đăng', 'Ngày mai đã xếp chưa đủ mục tiêu', rep2.map(a => `${a.name}: ${a.planned}/${a.target} – ${a.why}`));
  } catch { }

  const missed = q(`SELECT msg, COUNT(*) c, SUM(size) n FROM pplan WHERE at > ? AND at < ? AND status = 'bo' GROUP BY msg ORDER BY n DESC`, now - 7 * DAY, now);
  if (missed.length) add('nghen', 'Lịch đăng', `Bị bỏ ${missed.reduce((a, r) => a + (r.n || 0), 0)} lượt trong 7 ngày`, missed.map(r => `${r.n} lượt (${r.c} phiên): ${short(r.msg, 60)}`));

  const skip = q(`SELECT substr(msg,1,60) m, COUNT(*) n FROM plog WHERE t > ? AND status = 'bo' GROUP BY m ORDER BY n DESC LIMIT 6`, now - 7 * DAY);
  if (skip.length) add('nghen', 'Đăng bài', 'Lượt bị bỏ qua lúc chạy (7 ngày)', skip.map(r => `${r.n}× ${short(r.m)}`));

  const slow = {};
  for (const r of q(`SELECT msg FROM logs WHERE t > ? AND msg LIKE 'Chậm%'`, now - 7 * DAY)) {
    const m = r.msg.match(/^(Chậm[^:]*: [^ ]+) (\d+) ms/); if (!m) continue;
    const e = slow[m[1]] ||= { n: 0, sum: 0, max: 0 }; e.n++; e.sum += +m[2]; e.max = Math.max(e.max, +m[2]);
  }
  const slowTop = Object.entries(slow).sort((a, b) => b[1].sum - a[1].sum).slice(0, 6);
  if (slowTop.length) add('nghen', 'Hiệu năng', 'Tác vụ chậm nhất 7 ngày', slowTop.map(([k, v]) => `${k}: ${v.n} lần, tổng ${Math.round(v.sum / 1000)} giây, lâu nhất ${(v.max / 1000).toFixed(1)} giây`));

  const unresolved = one(`SELECT COUNT(*) n FROM ppost WHERE postedAt > ? AND (status IN ('gui','cho_duyet','khong_ro') OR (status = 'ok' AND COALESCE(link,'') = ''))`, now - 7 * DAY)?.n || 0;
  const oldPending = one(`SELECT COUNT(*) n FROM ppost WHERE postedAt < ? AND postedAt > ? AND status = 'cho_duyet'`, now - 3 * DAY, now - 7 * DAY)?.n || 0;
  if (unresolved > 30) add('nghen', 'Đối soát', `${unresolved} bài chờ duyệt / chưa rõ đang khoá cặp món–nhóm`, [oldPending ? `${oldPending} bài chờ duyệt quá 3 ngày` : ''], 'Nhóm duyệt chậm nên gỡ khỏi list; bấm Đối soát để giải phóng.');

  const gstates = q(`SELECT acc, state, COUNT(*) n FROM pgstate WHERE until > ? GROUP BY acc, state`, now);
  if (gstates.length) add('nghen', 'Nhóm', 'Nhóm đang tạm nghỉ theo acc', gstates.map(r => `${accName(r.acc)}: ${r.n} nhóm (${r.state})`));

  const groupsPerAcc = {};
  for (const j of jobs) {
    if (!j.active || j.status === 'daban' || j.timeMode !== 'auto' || st.stockIssue(j)) continue;
    const a = st.accFor(j, s); if (!a) continue;
    for (const g of st.groupsOf(j, s)) (groupsPerAcc[a] ||= new Set()).add(g.gid);
  }
  const thin = s.accs.filter(a => st.targetOf(a.id, s) && (groupsPerAcc[a.id]?.size || 0) * (s.groupDayMax || 3) < st.targetOf(a.id, s));
  if (thin.length) add('nghen', 'Nhóm', 'Không đủ nhóm cho mục tiêu', thin.map(a => `${a.name}: ${groupsPerAcc[a.id]?.size || 0} nhóm × ${s.groupDayMax || 3} bài < mục tiêu ${st.targetOf(a.id, s)}`), 'Thêm nhóm vào list của acc này.');

  /* ---------------- DUNG LƯỢNG ---------------- */
  if (deep) {
    const dbSize = (() => { try { return fs.statSync(path.join(dataDir, 'radar.db')).size; } catch { return 0; } })();
    const posts = one('SELECT COUNT(*) n FROM posts')?.n || 0, logs = one('SELECT COUNT(*) n FROM logs')?.n || 0;
    const sizes = ['backup', 'post-shots', 'media', 'web-dist', 'web-cache'].map(d => [d, dirSize(path.join(dataDir, d))]).filter(([, n]) => n > 50e6);
    const extra = fs.existsSync(dataDir) ? fs.readdirSync(dataDir).filter(n => /^(backup-|_backup|backups$|catalog-|mau-facebook)/.test(n)) : [];
    if (dbSize > 300e6 || sizes.length || extra.length) add('nghen', 'Dung lượng', 'Dữ liệu trên máy', [
      `radar.db ${mb(dbSize)} · ${posts} bài Radar · ${logs} dòng nhật ký`, ...sizes.map(([d, n]) => `${d}/ ${mb(n)}`),
      extra.length ? `Thư mục/tệp cũ có thể xoá: ${extra.slice(0, 6).join(', ')}${extra.length > 6 ? '…' : ''}` : '']);
  }

  if (inventory) {
    const lastAt = s.notionSyncAt || one(`SELECT v FROM settings WHERE k = 'notionSyncAt'`)?.v;
    if (inventory.notions?.error) add('loi', 'Notion', 'Đồng bộ Kho Notion đang lỗi', [short(inventory.notions.error, 120)]);
    else if (lastAt && now - Number(lastAt) > 2 * H) add('loi', 'Notion', `Kho Notion chưa đồng bộ ${Math.round((now - Number(lastAt)) / H)} giờ`);
  }
  if (drive?.err) add('loi', 'Drive', 'Quét Drive đang lỗi', [short(drive.err, 120)]);

  const order = { loi: 0, mau_thuan: 1, nghen: 2 };
  return { at: now, version, counts: { loi: out.filter(f => f.level === 'loi').length, mau_thuan: out.filter(f => f.level === 'mau_thuan').length, nghen: out.filter(f => f.level === 'nghen').length },
    findings: out.sort((a, b) => order[a.level] - order[b.level]) };
}

const LABEL = { loi: 'LỖI', mau_thuan: 'MÂU THUẪN', nghen: 'ĐIỂM NGHẼN' };
function formatReport(r) {
  const lines = [`KHÁM LC RADAR ${r.version} · ${new Date(r.at).toLocaleString('vi-VN')}`,
    `${r.counts.loi} lỗi · ${r.counts.mau_thuan} mâu thuẫn · ${r.counts.nghen} điểm nghẽn`, ''];
  r.findings.forEach((f, i) => {
    lines.push(`${i + 1}. [${LABEL[f.level]}] ${f.area} – ${f.title}`);
    for (const d of f.detail) lines.push('   · ' + d);
    if (f.fix) lines.push('   → ' + f.fix);
  });
  if (!r.findings.length) lines.push('Không thấy vấn đề nào.');
  return lines.join('\n');
}
module.exports = { runDoctor, formatReport };

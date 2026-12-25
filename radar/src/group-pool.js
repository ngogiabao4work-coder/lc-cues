'use strict';
/* NHÓM ĐỂ ĐĂNG BÀI, tách khỏi điểm quét.
   Điểm quét đo số người HỎI MUA nên nhóm chợ toàn bài bán bị điểm thấp rồi bị loại, dù vẫn đáng đăng.
   Ở đây nhóm chỉ bị nghỉ vì: Long tắt, không liên quan gậy, không có bài nào, hoặc đăng nhiều mà không lên.
   Mỗi nhóm có nhãn: hang:<Hãng> (riêng), chung (từ 3 hãng), cho (chợ gậy), phanhay, bao, lip, khac (không đăng).
   Một nửa số nhóm dùng để đăng là nhóm thường xuyên, nửa kia thỉnh thoảng. Xếp lịch theo tỷ lệ lượt 2:1.
   Radar viết các danh sách nhóm (plist có key) từ nhãn, nên phần chọn nhóm và xếp lịch cũ dùng tiếp như thường. */
const C = require('./core');
const { groupApproval } = require('./group-approval');
const Topic = require('./group-topic');

const DAY = 86400e3, BATCH = 40;
const NAMES = { chung: 'Chung · nhiều hãng', cho: 'Chung · chợ gậy', phanhay: 'Phá và nhảy', bao: 'Bao và phụ kiện', lip: 'Líp và carom' };
const SAME = { Exceed: 'Mezz' };   // Exceed là dòng của Mezz, nhóm luôn ghi chung
// Tên có dấu thì so đúng dấu ("bán" khác "bàn", "bao" khác "Bảo"). Tên viết không dấu mới so chữ không dấu.
const word = (viet, plain) => {
  const re = list => new RegExp(`(?<!\\p{L})(?:${list})(?!\\p{L})`, 'u'), exact = re(viet), loose = re(viet + '|' + plain);
  return name => (/[à-ỹđ]/.test(name) ? exact : loose).test(name);
};
const LIP = word('líp|lip|3c|libre|carom|3 băng|ba băng', '3 bang|ba bang'), PHA = word('phá(?! giá)|nhảy|break|jump', 'pha(?! gia)|nhay');
const TRADE = word('mua|bán|chợ|thanh lý|trao đổi|k[ýí] gửi|pass|sale|buy|trade', 'ban|cho|thanh ly|trao doi|ky gui');
const CUE = word('gậy|cơ|cues?|bi ?-?a|bida|billiards?|phụ kiện', 'gay|co|phu kien'), STICK = word('gậy|cơ', 'gay|co'), CASE = word('bao', 'bao');

const nameOf = key => NAMES[key] || 'Riêng · ' + key.slice(5);
const bad = text => Object.assign(new Error(text), { http: 400 });

function table(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS pgroup (gid TEXT PRIMARY KEY, name TEXT DEFAULT '', keys TEXT DEFAULT '', by TEXT DEFAULT '', off INTEGER DEFAULT 0, old INTEGER DEFAULT 0, tier TEXT DEFAULT '', t INTEGER);   -- old: Long từng chọn nhóm này vào danh sách cũ
    CREATE TABLE IF NOT EXISTS plist_backup (id INTEGER PRIMARY KEY CHECK (id = 1), t INTEGER, data TEXT)`);
  const column = (name, col, type) => { if (!x.prepare(`PRAGMA table_info(${name})`).all().some(c => c.name === col)) x.exec(`ALTER TABLE ${name} ADD COLUMN ${col} ${type}`); };
  column('plist', 'key', "TEXT DEFAULT ''");
  column('pgroup', 'tier', "TEXT DEFAULT ''");   // 'often' | 'rare' do Long chọn, trống thì Radar tự xếp
  column('plist_groups', 'often', 'INTEGER DEFAULT 0');
}
const managed = store => !!store.x.prepare("SELECT 1 FROM plist WHERE key != '' LIMIT 1").get();
const brandsOf = (text, cx) => [...new Set(C.brandsIn(text, cx).map(b => SAME[b] || b))];

/* Nhãn đọc từ tên nhóm và số bài Radar đã đọc. Không chắc thì trả [] để hỏi AI hoặc hỏi Long. */
function byName(name, cx, { read = 0, trade = 0 } = {}) {
  const full = String(name || '').normalize('NFKC'), t = full.toLowerCase(), brands = brandsOf(full, cx);
  if (CASE(t) && !STICK(t.replace(/bao (đựng |da )?c[ơo]/g, ''))) return ['bao'];
  if (LIP(t)) return ['lip'];
  if (PHA(t)) return ['phanhay'];
  if (brands.length) return brands.length > 2 ? ['chung'] : brands.map(b => 'hang:' + b);
  if (TRADE(t) && CUE(t)) return ['cho'];
  if (read < 40) return [];
  return trade / read >= 0.15 ? ['cho'] : ['khac'];
}

/* Mọi nhóm Radar biết, kèm nhãn và lý do dùng hay không dùng để đăng. */
function read(store, now = Date.now()) {
  const x = store.x, s = store.settings(), cx = store.db.cdict(), all = new Map();
  const add = (gid, name, more = {}) => {
    gid = String(gid || ''); if (!gid) return;
    const g = all.get(gid) || { gid, name: '', url: 'https://www.facebook.com/groups/' + gid, inList: false, removed: '' };
    if (!g.name && name && !/^Nhóm \d+$/.test(name)) g.name = name;
    all.set(gid, Object.assign(g, more));
  };
  for (const g of x.prepare("SELECT g.gid, g.name FROM plist_groups g JOIN plist l ON l.id = g.listId WHERE l.key = ''").all()) add(g.gid, g.name, { inList: true });
  for (const g of x.prepare('SELECT id, name, removed FROM groups').all()) add(g.id, g.name, { removed: g.removed || '' });
  for (const g of x.prepare("SELECT gid, MAX(groupName) name FROM ppost WHERE gid != '' GROUP BY gid").all()) add(g.gid, g.name);
  for (const g of x.prepare("SELECT g.gid, g.name FROM plist_groups g JOIN plist l ON l.id = g.listId WHERE l.key != ''").all()) add(g.gid, g.name);
  const saved = new Map(x.prepare('SELECT * FROM pgroup').all().map(r => [r.gid, r]));
  for (const g of saved.values()) add(g.gid, g.name);   // nhóm chỉ có trong danh sách cũ, hoặc đã tắt nên không còn trong danh sách nào
  const stats = new Map(x.prepare('SELECT gid, SUM(visits) visits, SUM(uniq) uniq, SUM(dup) dup, SUM(mua) + SUM(ban) + SUM(dealer) trade FROM groupstats GROUP BY gid').all().map(r => [r.gid, r]));
  const posts = new Map(groupApproval(store, 30, now).groups.map(g => [g.gid, g]));
  const sale = store.saleStats(), rates = store.liveRates(now), rows = [];
  for (const g of all.values()) {
    const own = saved.get(g.gid), st = stats.get(g.gid) || {}, p = posts.get(g.gid), seen = (st.uniq || 0) + (st.dup || 0), mine = own?.by === 'em';
    const trusted = g.inList || !!own?.old || p?.live > 0;   // Long đã chọn, hoặc bài đã lên được ở đây
    let keys = own?.by ? own.keys.split(',').filter(Boolean) : byName(g.name, cx, { read: st.uniq || 0, trade: st.trade || 0 });
    const unsure = !keys.length && !mine;
    if (trusted && !mine && (unsure || keys.includes('khac'))) keys = ['cho'];
    const row = { gid: g.gid, name: g.name || g.gid, url: g.url, keys, unsure, by: own?.by || 'ten', status: 'used', why: '', sent: p?.sent || 0, live: p?.live || 0, trade: st.trade || 0, tier: own?.tier || '', often: false,
      rank: (mine ? 1000 : 0) + (trusted ? 3 : 0) + (sale.get(g.gid)?.sale || 0) + store.livePenalty(g.gid, rates) };
    const stop = (status, why) => { row.status = status; row.why = why; };
    if (own?.off) stop('off', 'Em đã tắt');
    else if (!mine && !trusted && g.removed === Topic.REASON) stop('off', 'Không nói về gậy bi-a');
    else if (keys.includes('khac')) stop('off', 'Không liên quan mua bán gậy');
    else if (!keys.length) stop('ask', own?.by === 'ai' ? 'AI cũng chưa rõ loại' : 'Chưa rõ loại');
    else if (!mine && p?.advice === 'never' && p.accs.length > 1) stop('off', `${p.accs.length} acc gửi ${p.sent} bài, chưa lên bài nào`);
    else if (!mine && !trusted && g.removed === 'Em loại') stop('ask', 'Em đã loại ở Chấm điểm nhóm');
    else if (!mine && !trusted && s.skipDead && !seen && (st.visits || 0) >= 3) stop('ask', `Radar vào ${st.visits} lần, chưa đọc được bài nào`);
    rows.push(row);
  }
  rows.sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name, 'vi') || a.gid.localeCompare(b.gid));
  rows.filter(r => r.status === 'used').slice(s.autoGroups).forEach(r => { r.status = 'spare'; r.why = `Dự phòng, đã đủ ${s.autoGroups} nhóm`; });
  // Nhóm thường xuyên: Long chọn trước, rồi tới nhóm nhiều khách và dễ lên bài nhất (đang xếp đầu).
  const used = rows.filter(r => r.status === 'used'), score = r => (r.tier === 'often' ? 2000 : r.tier === 'rare' ? -2000 : 0) + r.rank - (r.by === 'em' ? 1000 : 0);
  used.slice().sort((a, b) => score(b) - score(a)).forEach((r, i) => { r.often = r.tier ? r.tier === 'often' : i < Math.ceil(used.length / 2); });
  return rows;
}

/* Viết lại các danh sách do Radar xếp. Trả true nếu có thay đổi. */
function rebuild(store, now = Date.now()) {
  const x = store.x, want = new Map();
  for (const g of read(store, now)) if (g.status === 'used') for (const key of g.keys) (want.get(key) || want.set(key, []).get(key)).push(g);
  if (!want.size) return false;
  const have = new Map(x.prepare("SELECT * FROM plist WHERE key != ''").all().map(l => [l.key, l]));
  const sign = list => JSON.stringify(list.map(g => [g.gid, g.name, +g.often]).sort());
  let changed = false;
  store.db.writeBatch(() => {
    for (const [key, groups] of want) {
      const old = have.get(key); have.delete(key);
      if (old && sign(groups) === sign(x.prepare('SELECT gid, name, often FROM plist_groups WHERE listId = ?').all(old.id))) continue;
      let name = old?.name || nameOf(key);
      if (!old && x.prepare('SELECT 1 FROM plist WHERE name = ?').get(name)) name += ' (Radar)';
      const id = store.saveList({ id: old?.id, name, note: old?.note || '', groups });
      x.prepare('UPDATE plist SET key = ? WHERE id = ?').run(key, id);
      const mark = x.prepare('UPDATE plist_groups SET often = 1 WHERE listId = ? AND gid = ?');
      for (const g of groups) if (g.often) mark.run(id, g.gid);
      changed = true;
    }
    for (const old of have.values()) {   // hết nhóm: bài nào còn chọn thì giữ danh sách trống, kẻo mất lựa chọn
      const used = store.jobs().some(j => j.lists.includes(old.id));
      if (!used) { store.delList(old.id); changed = true; }
      else changed = x.prepare('DELETE FROM plist_groups WHERE listId = ?').run(old.id).changes > 0 || changed;
    }
  });
  store._cand = null;
  return changed;
}

/* Món này lấy danh sách nào: riêng của hãng, cộng mọi danh sách chung. */
function listsFor(store, job) {
  const ids = new Map(store.x.prepare("SELECT id, key FROM plist WHERE key != ''").all().map(l => [l.key, l.id])), keys = new Set(['chung', 'cho']);
  const titles = job.kind === 'tong' ? (job.members || []).map(m => store.memberInfo(m).name) : [job.title];
  for (const title of titles) {
    const p = store.itemProfile(job.kind === 'tong' ? { title } : job);
    if (p.bao) { keys.add('bao'); continue; }
    for (const b of p.brands) keys.add('hang:' + (SAME[b] || b));
    if (p.pha) keys.add('phanhay');
    if (p.lip) keys.add('lip');
  }
  return [...keys].map(k => ids.get(k)).filter(Boolean);
}

/* Bật cách chia mới: cất danh sách cũ để quay lại được, rồi đổi lựa chọn của từng bài. */
function apply(store, now = Date.now()) {
  if (managed(store)) { rebuild(store, now); return; }
  const x = store.x;
  store.db.writeBatch(() => {
    const lists = x.prepare('SELECT * FROM plist').all().map(l => ({ ...l, groups: x.prepare('SELECT * FROM plist_groups WHERE listId = ? ORDER BY pos').all(l.id) }));
    const jobs = store.jobs().filter(j => j.groupMode !== 'auto' && j.lists.length);
    const used = read(store, now).filter(g => g.status === 'used');
    if (!used.length) throw bad('Chưa có nhóm nào để chia');
    const keep = x.prepare('INSERT INTO pgroup (gid, name, old, t) VALUES (?, ?, 1, ?) ON CONFLICT(gid) DO UPDATE SET old = 1, name = excluded.name');
    for (const l of lists) for (const g of l.groups) keep.run(g.gid, g.name, now);
    x.prepare('INSERT OR REPLACE INTO plist_backup (id, t, data) VALUES (1, ?, ?)').run(now, JSON.stringify({ lists, jobs: jobs.map(j => ({ id: j.id, lists: j.lists })) }));
    for (const l of lists) store.delList(l.id);
    rebuild(store, now);
    for (const j of jobs) x.prepare('UPDATE pjob SET lists = ? WHERE id = ?').run(JSON.stringify(listsFor(store, j)), j.id);
  });
}
function undo(store) {
  const x = store.x, row = x.prepare('SELECT data FROM plist_backup WHERE id = 1').get();
  if (!row || !managed(store)) throw bad('Không có cách chia cũ để quay lại');
  const old = JSON.parse(row.data), before = new Map(old.jobs.map(j => [j.id, j.lists]));
  store.db.writeBatch(() => {
    const radar = new Set(x.prepare("SELECT id FROM plist WHERE key != ''").all().map(l => l.id));
    for (const id of radar) store.delList(id);
    const kept = new Map();
    for (const l of old.lists) {
      const id = store.saveList({ name: x.prepare('SELECT 1 FROM plist WHERE name = ?').get(l.name) ? l.name + ' (cũ)' : l.name, note: l.note, groups: l.groups });
      kept.set(l.id, id);
    }
    for (const j of store.jobs()) {
      if (j.groupMode === 'auto') continue;
      const lists = before.has(j.id) ? before.get(j.id).map(id => kept.get(id)).filter(Boolean) : j.lists.filter(id => !radar.has(id));
      if (lists.length) x.prepare('UPDATE pjob SET lists = ? WHERE id = ?').run(JSON.stringify(lists), j.id);
      else x.prepare("UPDATE pjob SET lists = '[]', groupMode = 'auto' WHERE id = ?").run(j.id);   // bài tạo sau khi đổi cách chia
    }
    x.exec('DELETE FROM plist_backup; UPDATE pgroup SET old = 0');
  });
  store._cand = null;
}

/* Long sửa hoặc xoá danh sách tự nhập. Danh sách Radar xếp thì đổi qua loại của từng nhóm. */
function editList(store, body) {
  const old = body.id && store.x.prepare('SELECT key FROM plist WHERE id = ?').get(body.id);
  if (body.id && !old) throw bad('Không còn danh sách này');
  if (old?.key) throw bad('Danh sách này do Radar xếp, em đổi loại của từng nhóm nhé');
  const id = body.del ? store.delList(body.id) : store.saveList(body);
  if (managed(store)) rebuild(store);
  return id;
}

/* Long tự xếp một nhóm: nhãn mới, 'off' để không đăng, 'auto' để Radar xếp lại từ đầu. */
function setGroup(store, gid, value, now = Date.now()) {
  const x = store.x, g = read(store, now).find(r => r.gid === String(gid || ''));
  if (!g) throw bad('Không còn nhóm này');
  if (value === 'auto') x.prepare("UPDATE pgroup SET keys = '', by = '', off = 0 WHERE gid = ?").run(g.gid);
  else {
    const off = value === 'off', known = NAMES[value] || store.db.cdict().brands.some(b => 'hang:' + b.name === value);
    if (!off && !known) throw bad('Chọn loại nhóm trong danh sách');
    x.prepare("INSERT INTO pgroup (gid, name, keys, by, off, t) VALUES (?, ?, ?, 'em', ?, ?) ON CONFLICT(gid) DO UPDATE SET keys = excluded.keys, by = 'em', off = excluded.off, t = excluded.t").run(g.gid, g.name, off ? g.keys.filter(k => k !== 'khac').join(',') : value, off ? 1 : 0, now);
  }
  if (managed(store)) rebuild(store, now);
}
function setTier(store, gid, tier, now = Date.now()) {
  const g = read(store, now).find(r => r.gid === String(gid || ''));
  if (!g) throw bad('Không còn nhóm này');
  if (!['often', 'rare', ''].includes(tier)) throw bad('Chọn thường xuyên hoặc thỉnh thoảng');
  store.x.prepare('INSERT INTO pgroup (gid, name, tier, t) VALUES (?, ?, ?, ?) ON CONFLICT(gid) DO UPDATE SET tier = excluded.tier').run(g.gid, g.name, tier, now);
  if (managed(store)) rebuild(store, now);
}
/* Xếp các lượt tới hạn theo nhịp thường xuyên, thỉnh thoảng, thường xuyên. Bên nào hết nhóm thì bên kia lấp chỗ. */
function alternate(store, tasks) {
  if (!managed(store)) return tasks;
  const often = new Map(store.candidates().map(g => [g.gid, g.often])), place = new Map(), n = [0, 0];
  for (const { g } of tasks) if (!place.has(g.gid)) {
    const i = often.get(g.gid) ? n[1]++ : n[0]++;
    place.set(g.gid, often.get(g.gid) ? (i >> 1) * 3 + (i & 1) * 2 : i * 3 + 1);
  }
  return tasks.map((t, i) => [place.get(t.g.gid), i, t]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(r => r[2]);
}

/* ---------- AI đọc các tên chưa rõ ---------- */
function question(rows, brands) {
  return `Xếp loại các nhóm Facebook ở Việt Nam để đăng bài BÁN GẬY BI-A. Chỉ dựa vào tên nhóm và số bài mua bán gậy đã đếm được.
Trả về DUY NHẤT một JSON: {"nhom":[{"i":1,"loai":"..."}]}, đủ mọi số i.

loai, chọn 1:
- Tên một hãng trong danh sách này nếu nhóm dành riêng cho hãng đó: ${brands.join(', ')}
- "chung": tên nhóm ghi từ 3 hãng gậy trở lên
- "cho": mua bán, trao đổi gậy, cơ hoặc đồ bi-a nói chung, kể cả nhóm giao lưu của một tỉnh có mua bán
- "phanhay": chuyên cơ phá, cơ nhảy
- "bao": chuyên bao đựng cơ hoặc phụ kiện
- "lip": cơ líp, carom, 3 băng
- "khac": không hợp để bán gậy, ví dụ giải đấu, tìm đối, phòng bi-a, bàn bi-a, chủ đề ngoài bi-a
- "chuaro": không đoán được

Tên nhóm:
${rows.map((g, i) => `${i + 1}. ${g.name.replace(/\s+/g, ' ').slice(0, 120)} | ${g.trade} bài mua bán gậy`).join('\n')}`;
}
function answer(text, rows, brands) {
  const raw = String(text || ''), o = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)), out = new Map();
  if (!Array.isArray(o.nhom)) throw new Error('AI trả lời không đúng mẫu');
  const byLower = new Map(brands.map(b => [b.toLowerCase(), 'hang:' + (SAME[b] || b)]));
  for (const { i, loai } of o.nhom) {
    const g = rows[Number(i) - 1], kind = String(loai || '').trim().toLowerCase();
    if (g) out.set(g.gid, kind === 'khac' || NAMES[kind] ? kind : byLower.get(kind) || '');
  }
  if (!out.size) throw new Error('AI trả lời không đúng mẫu');
  return out;
}
/* again: hỏi lại cả nhóm lần trước AI chưa rõ. Trả { asked, sorted, error }. */
async function sort(store, ask, { again = false } = {}) {
  const brands = store.db.cdict().brands.filter(b => !['Phụ kiện', 'Bao'].includes(b.defaultType)).map(b => b.name);
  const rows = read(store).filter(g => g.unsure && g.name !== g.gid && (again || g.by !== 'ai'));
  const save = store.x.prepare("INSERT INTO pgroup (gid, keys, by, off, t) VALUES (?, ?, 'ai', 0, ?) ON CONFLICT(gid) DO UPDATE SET keys = excluded.keys, by = 'ai', t = excluded.t WHERE by != 'em'");
  let sorted = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH);
    let got;
    try { got = await ask(question(part, brands), text => answer(text, part, brands)); }
    catch (e) { return { asked: rows.length, sorted, error: e.message }; }
    store.db.writeBatch(() => { for (const [gid, key] of got) { save.run(gid, key, Date.now()); if (key) sorted++; } });
  }
  return { asked: rows.length, sorted, error: '' };
}
/* Chạy nền: nhóm mới tự vào đúng danh sách, nhóm đăng hoài không lên thì nghỉ, nhóm dự phòng vào thay. */
async function refresh(store, ask) {
  if (!managed(store)) return false;
  await sort(store, ask);
  return managed(store) && rebuild(store);
}

function report(store, now = Date.now()) {
  const x = store.x, s = store.settings(), rows = read(store, now), used = rows.filter(g => g.status === 'used'), on = managed(store);
  const inUse = new Set();
  store.withPlanContext(() => { for (const j of store.jobs()) if (j.active && j.status !== 'daban') for (const g of store.groupsOf(j)) inUse.add(g.gid); });
  const sent7 = x.prepare("SELECT COUNT(DISTINCT gid) n FROM ppost WHERE postedAt > ? AND status NOT IN ('loi', 'bo', 'chua_vao', 'dung', 'thu')").get(now - 7 * DAY).n;
  const tier = new Map(used.map(g => [g.gid, g.often])), ratio = { often: 0, rare: 0 };
  for (const r of x.prepare("SELECT gid, COUNT(*) n FROM ppost WHERE postedAt > ? AND status NOT IN ('loi', 'bo', 'chua_vao', 'dung', 'thu') GROUP BY gid").all(now - 7 * DAY)) if (tier.has(r.gid)) ratio[tier.get(r.gid) ? 'often' : 'rare'] += r.n;
  const states = x.prepare('SELECT acc, gid, state FROM pgstate WHERE until > ?').all(now), inPool = new Map(used.map(g => [g.gid, g]));
  const accs = s.accs.map(a => {
    const mine = states.filter(r => r.acc === a.id && inPool.has(r.gid)), join = mine.filter(r => r.state === 'chua_vao');
    return { acc: a.id, name: a.name, ready: used.length - mine.length, resting: mine.length - join.length, join: join.map(r => ({ gid: r.gid, name: inPool.get(r.gid).name, url: inPool.get(r.gid).url })) };
  });
  const keys = [...new Set(rows.flatMap(g => g.keys).filter(k => k !== 'khac'))];
  const brands = store.db.cdict().brands.filter(b => !['Phụ kiện', 'Bao'].includes(b.defaultType) && !SAME[b.name]).map(b => 'hang:' + b.name);
  const order = k => ['chung', 'cho', 'phanhay', 'bao', 'lip'].indexOf(k) + 1 || 9;
  return { managed: on, limit: s.autoGroups, known: rows.length, unsure: rows.filter(g => g.unsure && g.name !== g.gid).length, inUse: inUse.size, sent7, ratio, often: used.filter(g => g.often).length, accs,
    backupAt: on ? x.prepare('SELECT t FROM plist_backup WHERE id = 1').get()?.t || 0 : 0,
    kinds: [...Object.keys(NAMES), ...brands].map(key => ({ key, name: nameOf(key) })),
    lists: keys.sort((a, b) => order(a) - order(b) || a.localeCompare(b)).map(key => ({ key, name: nameOf(key), n: used.filter(g => g.keys.includes(key)).length })).filter(l => l.n),
    groups: rows.map(({ rank, unsure, ...g }) => g) };
}
/* Nhóm trong các danh sách Radar xếp, cho chế độ tự chọn nhóm. null: chưa chia, dùng cách cũ. */
function members(store) {
  if (!managed(store)) return null;
  const m = new Map();
  for (const g of store.x.prepare("SELECT g.gid, g.url, g.name, g.often, l.key FROM plist_groups g JOIN plist l ON l.id = g.listId WHERE l.key != ''").all()) {
    const o = m.get(g.gid) || { gid: g.gid, url: g.url, name: g.name, inList: true, often: !!g.often, dead: false, score: null, brands: [], bao: false, lip: false, pha: false };
    if (g.key.startsWith('hang:')) o.brands.push(g.key.slice(5));
    else if (g.key === 'phanhay') o.pha = true;
    else if (g.key === 'bao' || g.key === 'lip') o[g.key] = true;
    m.set(g.gid, o);
  }
  return [...m.values()];
}
module.exports = { table, managed, members, apply, undo, setGroup, setTier, alternate, editList, sort, refresh, rebuild, report, read, byName, listsFor, SAME };

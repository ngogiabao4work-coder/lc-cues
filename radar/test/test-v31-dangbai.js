// Test 📤 Đăng bài v3.1 trên trang Facebook giả: caption theo acc, nhóm tự chọn / list, giờ tự xếp / chọn, link bài,
// đọc bình luận + tự trả lời khách + up, acc bị chặn → chuyển acc, tăng dần số nhóm, đã bán, nhập lc-cues.
process.env.LCR_TEST = '1'; process.env.LCR_HEADLESS = '1';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const assert = require('node:assert/strict');
const PW = process.env.PW_PATH || 'playwright-core';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr31-')); process.env.LCR_POST_PROFILE = path.join(tmp, 'prof');
process.env.LCR_DATA_DIR = path.join(tmp, 'data');
const Mod = require('module'); const orig = Mod._resolveFilename; Mod._resolveFilename = function (req, ...a) { if (req === 'playwright-core') req = PW; return orig.call(this, req, ...a); };
const { DB } = require('../src/db');
const { PostEngine, spin, spinCount, capIssues } = require('../src/poster');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const H = 3600e3;

/* ---------------- Facebook giả ---------------- */
const FB = { posts: {}, seq: 1000, cseq: 30000, posted: [], comments: [], authorContent: {} };
/* v4.2: giống Facebook thật – mốc giờ <a> KHÔNG có href cho tới khi rê chuột; ảnh có link /photo/?set=pcb.<mã bài>; chữ bài trong data-ad-preview="message".
   g2: bài không có link ảnh (chỉ lấy được mã bằng rê chuột) · netonly: bài không hiện trên đầu nhóm, chỉ có mã trong phản hồi gửi bài · ghost: không hiện, không mã */
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const ART = `(gid, id, text, photos, hover) => '<div role="article"><h3><a href="/groups/' + gid + '/user/1/">Bá Long</a></h3>' +
  '<a role="link" tabindex="0" class="t" data-real="/groups/' + gid + '/posts/' + id + '/?__cft__[0]=x"><span>1 phút</span></a>' +
  '<div data-ad-rendering-role="story_message"><div data-ad-preview="message" style="white-space:pre-wrap"></div></div>' +
  (hover ? '' : Array.from({ length: photos }, (_, k) => '<a href="/photo/?fbid=' + (k + 1) + '&set=pcb.' + id + '"><img alt=""></a>').join('')) + '</div>'`;
const HIDDEN = ['netonly', 'ghost'];
const feedOf = gid => Object.entries(FB.posts).filter(([, p]) => p.gid === gid && !HIDDEN.includes(gid)).reverse()
  .map(([id, p]) => `<div class="srv" data-id="${id}" data-text="${esc(encodeURIComponent(p.text))}" data-n="${p.files}"></div>`).join('');
const groupPage = gid => `<!doctype html><html lang="vi"><body><h1>Nhóm ${gid}</h1>
${gid === 'notmember' ? '<div role="button">Tham gia nhóm</div>' : gid === 'sellonly' ? '<div role="button">Bán gì đó</div>' : gid === 'pendlim' ? '<div>Bạn đã đạt giới hạn nội dung đang chờ trong nhóm này</div>' : gid === 'gone' ? '<div>Nội dung này hiện không hiển thị</div>' : '<div role="button" id="op" tabindex="0">Bạn viết gì đi...</div>'}
<div role="feed" id="feed">${feedOf(gid)}</div>
<script>
const gid = ${JSON.stringify(gid)};
const art = ${ART};
const mount = (id, text, n) => { const w = document.createElement('div'); w.innerHTML = art(gid, id, text, n, gid === 'g2'); const a = w.firstChild; a.querySelector('[data-ad-preview]').textContent = text; return a; };
document.querySelectorAll('#feed .srv').forEach(d => d.replaceWith(mount(d.dataset.id, decodeURIComponent(d.dataset.text), +d.dataset.n)));
document.addEventListener('mouseover', e => { const a = e.target.closest && e.target.closest('a.t'); if (a && !a.getAttribute('href')) a.setAttribute('href', a.dataset.real); }, true);
document.getElementById('op')?.addEventListener('click', () => {
  const d = document.createElement('div'); d.setAttribute('role', 'dialog');
  d.innerHTML = '<div role="textbox" contenteditable="true" style="min-height:40px;border:1px solid"></div><div id="pv"></div><input type="file" multiple accept="image/*"><div role="button" aria-label="Đăng" tabindex="0">Đăng</div>';
  document.body.appendChild(d);
  d.querySelector('input').onchange = e => { for (const f of e.target.files) { const im = document.createElement('img'); im.src = URL.createObjectURL(f); d.querySelector('#pv').appendChild(im); } };
  d.querySelector('[aria-label="Đăng"]').onclick = async () => {
    const tb = d.querySelector('[role=textbox]'); const files = d.querySelector('input').files.length;
    const r = await (await fetch('/rec', { method: 'POST', body: JSON.stringify({ gid, text: tb.innerText, files }) })).json();
    await fetch('/api/graphql/', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'fb_api_req_friendly_name=ComposerStoryCreateMutation&gid=' + gid + '&id=' + r.id });
    if (gid === 'stuck') return;
    if (gid === 'block1') { const w = document.createElement('div'); w.textContent = "You're temporarily blocked from posting"; document.body.appendChild(w); return; }
    d.remove();
    if (gid === 'pending') { const p = document.createElement('div'); p.textContent = 'Bài viết của bạn đã được gửi để phê duyệt'; document.body.appendChild(p); return; }
    if (${JSON.stringify(HIDDEN)}.includes(gid)) return;
    document.getElementById('feed').prepend(mount(r.id, tb.innerText, files));
  };
});
</script></body></html>`;
function postPage(gid, id) {
  const p = FB.posts[id];
  if (!p) return '<html><body>Nội dung này hiện không hiển thị</body></html>';
  const cm = p.comments.map((c, i) => {
    const cid = c.commentId || 800 + i;
    const query = c.parentId ? c.parentId + '&reply_comment_id=' + cid : cid;
    return `<div role="article" aria-label="${c.parentId ? 'Phản hồi' : 'Bình luận'} dưới tên ${c.author} vào 2 phút trước" data-i="${i}"><a href="/groups/${gid}/user/${c.authorId || 100 + i}/">${c.author}</a><span lang="vi">${esc(c.text)}</span> <a href="/groups/${gid}/posts/${id}/?comment_id=${query}">2 phút</a><div role="button" class="rep">Phản hồi</div></div>`;
  }).join('');
  const box = forPost => `<div role="textbox" contenteditable="true" aria-label="Viết bình luận công khai..." data-for-post="${forPost}"></div>`;
  const permalink = postId => `<a href="/groups/${gid}/?multi_permalinks=${postId}&hoisted_section_header_type=x">Nhóm</a>`;
  const body = `<h3><a href="/groups/${gid}/user/1/">Bá Long</a></h3>${permalink(id)}<a role="link" class="t"><span>1 giờ</span></a>
    <div data-ad-preview="message">${esc(p.text)}</div><a href="/photo/?fbid=1&set=pcb.${id}"><img alt=""></a>
    ${gid === 'g1' ? `<div role="article" aria-label="Bình luận dưới tên Kẻ Lạ vào 3 phút trước"><a href="/groups/${gid}/user/901/">Kẻ Lạ</a><span lang="vi">em cần mua, ib em</span></div>` : ''}`;
  const other = `<div role="article">${permalink('888888')}<div data-ad-preview="message">Bài của người khác</div>
    <div role="article" aria-label="Bình luận dưới tên Khách Bài Khác vào 2 phút trước"><a href="/groups/${gid}/user/902/">Khách Bài Khác</a><span lang="vi">10m múc luôn e</span></div></div>`;
  const related = `<div role="article"><a href="/groups/${gid}/posts/999999/">Bài liên quan</a>
    <div role="article" aria-label="Bình luận dưới tên Khách nhầm vào 2 phút trước"><a href="/groups/${gid}/user/900/">Khách nhầm</a><span lang="vi">cho em hỏi giá</span><a href="/groups/${gid}/posts/999999/?comment_id=900">2 phút</a></div></div>`;
  const story = `<div role="article">${body}${box(id)}${cm}</div>`;
  let content = `<div role="article">${body}</div>${cm}${other}${related}${box(id)}`;
  if (p.layout === 'duplicate') content = `<div hidden role="article">${body}${box('888888')}</div>${story}`;
  if (p.layout === 'dialog') content = `<div role="main"><div role="article">${permalink('888888')}${box('888888')}</div></div><div role="dialog">${story}</div>`;
  if (p.layout === 'nested') content = `<div role="main"><div role="article">${permalink(id)}${story}</div></div>`;
  if (p.layout === 'unknown') content = `<div role="main"><div hidden role="article">${body}</div>${other}${related}${box('888888')}</div>`;
  return `<!doctype html><html lang="vi"><body>${content}
  <script>
  const send = async (postId, text, replyTo, box) => {
    const response = await fetch('/cmt', { method: 'POST', body: JSON.stringify({ id: postId, text, replyTo }) });
    const comment = await response.json();
    if (!comment.commentId || !box) return;
    const art = document.createElement('div');
    art.setAttribute('role', 'article');
    art.setAttribute('aria-label', (comment.parentId ? 'Phản hồi' : 'Bình luận') + ' dưới tên Bá Long vào 1 phút trước');
    art.innerHTML = '<a>Bá Long</a><span lang="vi"></span> <a>1 phút</a>';
    const [owner, permalink] = art.querySelectorAll('a');
    owner.href = '/groups/' + ${JSON.stringify(gid)} + '/user/1/';
    permalink.href = '/groups/' + ${JSON.stringify(gid)} + '/posts/' + postId + '/?comment_id=' +
      (comment.parentId ? comment.parentId + '&reply_comment_id=' : '') + comment.commentId;
    art.querySelector('span').textContent = text;
    box.append(art);
  };
  document.querySelectorAll('[data-for-post]').forEach(box => box.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); send(box.dataset.forPost, box.innerText.trim(), null, box.parentElement); box.innerText = '';
  }));
  document.querySelectorAll('.rep').forEach(b => b.onclick = () => {
    const art = b.closest('[role=article]'); const t = document.createElement('div'); t.setAttribute('role', 'textbox'); t.setAttribute('contenteditable', 'true'); art.appendChild(t); t.focus();
    t.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); send(${JSON.stringify(id)}, t.innerText.trim(), +art.dataset.i, art); t.remove(); } });
  });
  </script></body></html>`;
}
const srv = http.createServer((req, res) => {
  const body = () => new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => r(JSON.parse(b || '{}'))); });
  if (req.url === '/rec') return body().then(b => { const id = String(++FB.seq); FB.posted.push({ ...b, id }); FB.posts[id] = { gid: b.gid, text: b.text, files: b.files, comments: [] }; res.end(JSON.stringify({ id })); });
  if (req.url.startsWith('/api/graphql')) { let b = ''; req.on('data', c => b += c); return req.on('end', () => { const q = new URLSearchParams(b), gid = q.get('gid'), id = q.get('id');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(['g1', 'netonly'].includes(gid) ? JSON.stringify({ data: { story_create: { story: { url: `https://www.facebook.com/groups/${gid}/posts/${id}/`, post_id: id } } } }) : '{"data":{"story_create":null}}'); }); }
  if (req.url === '/cmt') return body().then(b => {
    const post = FB.posts[b.id], parent = b.replyTo == null ? null : post?.comments[b.replyTo];
    const commentId = String(++FB.cseq), parentId = parent ? String(parent.commentId || 800+b.replyTo) : '';
    FB.comments.push({ ...b, commentId });
    post?.comments.push({ author: 'Bá Long', authorId: '1', text: b.text, commentId, parentId });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ commentId, parentId }));
  });
  const pm = req.url.match(/groups\/([^/?]+)\/posts\/(\d+)/); res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (pm) return res.end(postPage(pm[1], pm[2]));
  const mv = req.url.match(/groups\/([^/?]+)\/my_(posted|pending|declined|removed)_content/);
  if (mv) {
    const [gid, status] = mv.slice(1), article = FB.authorContent[gid]?.[status];
    const card = c => c.real ? `<div role="article"><h3>Bá Long</h3><a role="link" class="t"><span>1 phút</span></a>
      <div data-ad-rendering-role="story_message"><div data-ad-preview="message">${c.text.replace(/</g, '&lt;')}</div></div><a href="/photo/?fbid=7&set=pcb.${c.id}"><img alt=""></a></div>`
      : `<div role="article"><h3>Bá Long</h3><a href="/groups/${gid}/?multi_permalinks=${c.id}">1 phút</a>
      <div data-ad-rendering-role="story_message"><div data-ad-preview="message">${c.text.replace(/</g, '&lt;')}</div></div>
      ${c.reason ? '<p>' + c.reason + '</p>' : ''}</div>`;
    let content = article ? card(article) : '<h2>Không có bài viết nào để hiển thị</h2>';
    if (article?.afterMore) content = card({ id: '90000', text: 'Bài viết khác' }) + `<button id="more">Xem thêm bài viết</button><template id="saved">${content}</template>
      <script>document.getElementById('more').onclick=e=>e.target.replaceWith(document.getElementById('saved').content.cloneNode(true));</script>`;
    return res.end('<!doctype html><meta charset="utf-8"><h1>Nội dung của bạn</h1>' + content);
  }
  const m = req.url.match(/groups\/([^/?]+)/); res.end(groupPage(m ? m[1] : 'x'));
});
async function waitFor(fn, ms, what) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise(r => setTimeout(r, 300)); } throw new Error('Hết giờ chờ: ' + what); }

/* Hai câu tự gửi (bình luận đầu, up) phải cách nhau vài phút: lùi giờ câu trước để test không phải chờ. */
const passOwnGap = x => x.prepare("UPDATE pact SET t = t - 600000 WHERE kind IN ('first','up')").run();

async function testPublicationLayouts(engine, st) {
  const db = engine.db, x = st.x, runner = engine.runner('ba');
  db.saveSettings({ postAuto: true, postPausedUntil: {}, postWindow: ['00:00', '23:59'], postFirstOn: true, postUpOn: true,
    postUpWindow: ['00:00', '23:59'],
    postFirstTexts: ['Món thử vẫn còn hàng'], postUpTexts: ['Em cập nhật món thử'] });
  db.upsertItems([{ id: 'layout-test', name: 'Món thử', status: 'Còn hàng', price: 1000000 }]);
  const job = st.job(st.saveJob({ title: 'Món thử', itemId: 'layout-test', acc: 'ba', captions: { ba: 'Món thử trong môi trường giả lập' } }));
  FB.posts['888888'] = { gid: 'other-layout', text: 'Bài khác', files: 0, comments: [] };
  const before = FB.comments.length;
  const outcomes = [];
  for (const layout of ['duplicate', 'dialog', 'nested', 'unknown']) {
    const id = String(++FB.seq), gid = 'layout-' + layout;
    const text = job.captions.ba;
    FB.posts[id] = { gid, text, files: 1, comments: [], layout };
    const rowId = st.beginPublication(job, { gid, name: gid }, 'ba', text);
    st.finishPublication(rowId, 'ok', `https://www.facebook.com/groups/${gid}/posts/${id}`, st.settings());
    x.prepare('UPDATE ppost SET firstAt = 1, nextCheckAt = ?, nextUpAt = ?, upsMax = 1 WHERE id = ?').run(Date.now()+H, Date.now()+H, rowId);
    await runner.maintenance(true);
    x.prepare('UPDATE ppost SET nextUpAt = 1 WHERE id = ?').run(rowId);
    await runner.maintenance();
    assert.equal(FB.comments.slice(before).filter(c => c.id === id && c.text === 'Em cập nhật món thử').length, 0, 'up phải chờ cách bình luận đầu');
    passOwnGap(x);
    await runner.maintenance();
    const posted = FB.comments.slice(before).filter(c => c.id === id);
    outcomes.push({ layout, posted: posted.map(c => c.text), error: x.prepare('SELECT upNote FROM ppost WHERE id = ?').get(rowId).upNote });
    if (layout === 'unknown') {
      // Mở lại cùng bài trong cùng ngày cũng chỉ tạo một cặp tệp chẩn đoán.
      x.prepare('UPDATE ppost SET firstAt = 1, nextUpAt = 1 WHERE id = ?').run(rowId);
      await runner.maintenance();
    }
    x.prepare('UPDATE ppost SET firstAt = 0, nextCheckAt = ?, nextUpAt = ?, upsMax = 0 WHERE id = ?').run(Date.now()+H, Date.now()+H, rowId);
    passOwnGap(x);
  }
  const shotDir = path.join(process.env.LCR_DATA_DIR, 'post-shots');
  const files = fs.existsSync(shotDir) ? fs.readdirSync(shotDir).filter(name => /^ba-layout-unknown-.*-root\.(json|png)$/.test(name)) : [];
  const recorded = files.find(name => name.endsWith('.json'));
  const diagnostics = recorded && JSON.parse(fs.readFileSync(path.join(shotDir, recorded), 'utf8'));
  const misdirected = FB.comments.slice(before).filter(c => c.id === '888888').length;
  console.log('v4.3.3 khung bài và chẩn đoán:', JSON.stringify({ outcomes, misdirected, diagnosticFiles: files.length }));
  for (const { layout, posted } of outcomes.slice(0, 3)) assert.deepEqual(posted, ['Món thử vẫn còn hàng', 'Em cập nhật món thử'], layout);
  assert.deepEqual(outcomes[3].posted, []);
  assert.equal(misdirected, 0);
  assert.equal(x.prepare("SELECT COUNT(*) n FROM pact WHERE facebookCommentId != ''").get().n, 6);
  assert.equal(files.length, 2);
  assert.ok(diagnostics.url.includes('/groups/layout-unknown/posts/'));
  assert.equal(diagnostics.dialog, false);
  assert.ok(diagnostics.articles >= 2 && diagnostics.candidates.some(c => c.width === 0 && c.inMain && c.links > 0));
  console.log('4/4 ca khung bài v4.3.3 đạt');
}

async function routeMock(r, port) {
  await r.ctx.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== 'https://www.facebook.com') return route.abort();
    const resp = await fetch('http://127.0.0.1:' + port + url.pathname + url.search,
      { method: req.method(), body: req.method() === 'POST' ? req.postData() : undefined });
    await route.fulfill({ status: resp.status, headers: { 'content-type': resp.headers.get('content-type') || 'text/html' }, body: await resp.text() });
  });
}
async function runLayoutSuite(port) {
  const db = new DB(path.join(tmp, 'layouts.db'));
  const engine = new PostEngine(db);
  clearInterval(engine.timer);
  engine.onLaunch = runner => routeMock(runner, port);
  try {
    await testPublicationLayouts(engine, engine.store);
  } finally {
    for (const runner of Object.values(engine.runners)) await runner.close();
    db.db.close();
  }
}

(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  if (process.argv.includes('--root-cases')) {
    try { await runLayoutSuite(port); } finally { srv.close(); }
    return;
  }
  const db = new DB(path.join(tmp, 'radar.db'));
  const eng = new PostEngine(db); clearInterval(eng.timer); const st = eng.store, x = st.x;
  eng.onLaunch = runner => routeMock(runner, port);
  db.saveSettings({ postSpeed: 0.05, postRepostMin: 48, postRepostMax: 72, postPresence: 1 });   // lướt ít cho test nhanh

  console.log('Caption & spintax');
  ok(spinCount('{a|b} {c|{d|e}}') === 6, 'đếm tổ hợp spintax');
  ok(capIssues('Bán cây {đẹp|xịn', ['hình']).some(x => /ngoặc/.test(x)) && capIssues('xem hình nha', ['hình']).some(x => /chữ cấm/.test(x)) && capIssues('ib https://x.com', []).some(x => /link/.test(x)), 'báo ngoặc lỗi, chữ cấm, link');

  console.log('App tự chọn nhóm theo món');
  const peri = { id: 0, title: 'Chuôi Peri PS2-02', captions: {}, groupMode: 'auto', lists: [] };
  const ag = st.groupsOf(peri);
  ok(ag.length > 5 && ag.every(g => !g.brands.length || g.brands.length >= 3 || g.brands.includes('Peri')), `món Peri: ${ag.length} nhóm, không có nhóm hãng khác (vd chỉ Predator)`);
  ok(ag.some(g => /peri/i.test(g.name) && g.same), 'có nhóm Peri (cùng hãng)');
  ok(!ag.some(g => g.bao), 'gậy → không đăng nhóm chỉ bán bao');
  const bao = st.groupsOf({ id: 0, title: 'Bao Peri 2x4', captions: {}, groupMode: 'auto', lists: [] });
  ok(bao.some(g => g.bao), 'bao → có nhóm bao');

  /* nhóm test */
  const L = st.saveList({ name: 'Test', groups: ['g1', 'pending', 'notmember', 'sellonly', 'g2', 'stuck', 'netonly', 'ghost'].map(g => ({ url: 'https://www.facebook.com/groups/' + g, name: 'Nhóm ' + g })) });
  const img = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const capBa = '{Pass|Để lại} chuôi Peri PS2-02\n- Giá: 6m5\n{Ib|Nhắn} em', capGb = 'Gia Bảo {pass|ra đi} chuôi Peri\nIb mình nha';
  db.upsertItems([
    { id: 'it1', name: 'Chuôi Peri PS2-02', status: 'Còn hàng', price: 1800000 },
    { id: 'it-auto', name: 'Ngọn Revo 12.9', status: 'Còn hàng', price: 4500000 }
  ]);
  const jid = st.saveJob({ title: 'Chuôi Peri PS2-02', itemId: 'it1', acc: 'ba', captions: { ba: capBa, gb: capGb }, lists: [L], groupMode: 'list', timeMode: 'manual', times: ['08:30'], days: [0, 1, 2, 3, 4, 5, 6] });
  st.addImages(jid, [{ name: 'a.png', data: img.toString('base64') }, { name: 'b.png', data: img.toString('base64') }]);
  ok(st.job(jid).captions.gb === capGb, 'lưu caption riêng cho từng acc');

  console.log('Chạy thử (không bấm Đăng)');
  const dr = eng.enqueueRun(st.job(jid), 'ba', 'thu'); await waitFor(() => x.prepare('SELECT status FROM prun WHERE id = ?').get(dr).status === 'xong', 90e3, 'chạy thử');
  ok(FB.posted.length === 0 && st.runLog(dr)[0].status === 'thu', 'chạy thử: gõ + gắn ảnh, không đăng');

  console.log('Giờ em chọn: tới giờ → 1 lượt');
  db.saveSettings({ postAuto: true });
  const at = new Date(); at.setHours(8, 31, 0, 0);
  await eng.tick(at); await eng.tick(at);
  const runs = x.prepare(`SELECT * FROM prun WHERE kind = 'lich'`).all(); ok(runs.length === 1, `2 lần tick → ${runs.length} lượt`);
  await waitFor(() => !['cho', 'dang'].includes(x.prepare('SELECT status FROM prun WHERE id = ?').get(runs[0].id).status), 300e3, 'lượt đăng');
  const by = Object.fromEntries(st.runLog(runs[0].id).map(r => [r.gid, r.status])); console.log('   ', JSON.stringify(by));
  ok(by.g1 === 'ok' && by.g2 === 'ok', 'nhóm thường: đã đăng');
  ok(by.pending === 'cho_duyet', 'nhóm duyệt bài: chờ duyệt');
  ok(by.notmember === 'chua_vao' && !!st.gstate('ba', 'notmember'), 'chưa vào nhóm: ghi nhớ cho acc này');
  ok(by.sellonly === 'bo' && st.gstate('ba', 'sellonly').state === 'sell_only', 'nhóm chỉ "Bán gì đó": bỏ qua 30 ngày');
  ok(by.stuck === 'khong_ro' && FB.posted.filter(p => p.gid === 'stuck').length === 1, 'khung không đóng: "không rõ", chỉ bấm Đăng 1 lần');
  const p1 = FB.posted.find(p => p.gid === 'g1');
  ok(p1 && /^(Pass|Để lại) chuôi Peri PS2-02\n- Giá: 6m5\n(Ib|Nhắn) em$/.test(p1.text.replace(/\n+/g, '\n').trim()) && p1.files === 2, 'dùng caption acc Bá Long, đủ 2 ảnh, đúng xuống dòng');
  const pp = x.prepare(`SELECT * FROM ppost WHERE gid = 'g1'`).get();
  const fbOf = g => FB.posted.find(p => p.gid === g)?.id;
  ok(pp && pp.link === `https://www.facebook.com/groups/g1/posts/${fbOf('g1')}` && pp.facebookId === fbOf('g1'), 'v4.2 link bài từ ảnh (set=pcb) – mốc giờ không có href: ' + (pp && pp.link));
  const pg2 = x.prepare(`SELECT * FROM ppost WHERE gid = 'g2'`).get();
  ok(pg2.status === 'ok' && pg2.link.endsWith('/posts/' + fbOf('g2')), 'v4.2 bài không có link ảnh: rê chuột vào mốc giờ để lấy link');
  const pn = x.prepare(`SELECT * FROM ppost WHERE gid = 'netonly'`).get();
  ok(by.netonly === 'ok' && pn.link.endsWith('/posts/' + fbOf('netonly')) && /mở thẳng/.test(pn.reason), 'v4.2 bài chưa hiện đầu nhóm: lấy mã từ phản hồi Facebook rồi mở thẳng để xác nhận');
  const pg = x.prepare(`SELECT * FROM ppost WHERE gid = 'ghost'`).get(), shot = (pg.reason.match(/ảnh: (\S+\.png)/) || [])[1];
  ok(by.ghost === 'khong_ro' && /^Không có link: (không thấy bài có chữ giống caption|trang nhóm chưa hiện bài nào)/.test(pg.reason), 'v4.2 không có link → ghi lý do cụ thể: ' + pg.reason.slice(0, 90));
  const diag = shot && JSON.parse(fs.readFileSync(path.join(process.env.LCR_DATA_DIR, 'post-shots', shot.replace('.png', '.json')), 'utf8'));
  ok(shot && fs.existsSync(path.join(process.env.LCR_DATA_DIR, 'post-shots', shot)) && diag.net.calls.includes('ComposerStoryCreateMutation') && diag.tries.length === 2, 'v4.2 lưu ảnh màn hình + file chẩn đoán (phản hồi Facebook, 2 lần tìm)');
  ok(FB.posted.filter(p => p.gid === 'ghost').length === 1 && st.unresolved(st.job(jid), 'ghost'), 'không rõ: không đăng lại, khoá nhóm chờ đối soát');

  console.log('Cùng món, cùng nhóm: 48–72 giờ mới đăng lại');
  ok(st.dueGroups(st.job(jid), 'ba').length === 0, 'ngay sau khi đăng: không nhóm nào tới hạn');
  const fut = Date.now() + 73 * H; ok(st.dueGroups(st.job(jid), 'ba', st.settings(), fut).some(g => g.gid === 'g1'), 'sau 73 giờ: tới hạn lại');

  console.log('Đọc bình luận, tự trả lời khách, up bài');
  const fbId = pp.link.match(/posts\/(\d+)/)[1];
  FB.posts[fbId].comments.push({ author: 'Khách A', text: 'còn không ạ, giá bao nhiêu' }, { author: 'Người B', text: 'đẹp quá' });
  db.saveSettings({ postReplyTexts: ['{Em gửi thông tin|Em gửi giá} qua tin nhắn ạ'], postUpTexts: ['{Cây vẫn còn|Món này còn hàng} nha'] });
  const checkBuyerPost = () => x.prepare('UPDATE ppost SET nextCheckAt = CASE WHEN id = ? THEN 0 ELSE ? END').run(pp.id, Date.now() + H);
  checkBuyerPost();
  const r = eng.runner('ba');
  const winAll = () => db.saveSettings({ postWindow: ['00:00', '23:59'], postUpWindow: ['00:00', '23:59'] }); winAll();
  r.enqueue({ kind: 'maint', id: 0 }); await waitFor(() => !r.busy && !r.queue.length, 120e3, 'đọc bình luận');
  const cs = x.prepare('SELECT * FROM pcmt').all();
  ok(!cs.some(c => c.author === 'Khách nhầm'), 'bỏ bình luận của bài liên quan dù trong cùng trang');
  ok(!cs.some(c => ['Kẻ Lạ', 'Khách Bài Khác'].includes(c.author)), 'v4.2 bỏ bình luận không có link tới đúng bài (kể cả nằm trong khung bài)');
  ok(cs.length && cs.every(c => c.facebookId), 'v4.2 bình luận lưu đều có mã bình luận Facebook');
  ok(cs.find(c => c.author === 'Khách A' && c.buyer === 1 && c.replyAt > 0) && cs.find(c => c.author === 'Người B' && c.buyer === 0), 'nhận ra khách hỏi mua, hẹn giờ trả lời 2–15 phút');
  ok(x.prepare(`SELECT buyers FROM ppost WHERE id = ?`).get(pp.id).buyers === 1, 'đếm khách cho bài');
  ok(db.logs(30).some(l => /Khách hỏi dưới bài/.test(l.msg)), 'báo khách (nhật ký + thông báo máy)');
  x.prepare('UPDATE pcmt SET replyAt = 1 WHERE buyer = 1').run(); checkBuyerPost();
  r.enqueue({ kind: 'maint', id: 0 }); await waitFor(() => !r.busy && !r.queue.length, 120e3, 'trả lời');
  const rep = FB.comments.find(c => c.replyTo === 0);
  ok(rep && /^Em gửi (thông tin|giá) qua tin nhắn ạ$/.test(rep.text), 'bung spintax của câu trả lời');
  ok(rep && x.prepare(`SELECT replied FROM pcmt WHERE author = 'Khách A'`).get().replied === 1, 'đã trả lời đúng dưới bình luận của khách: "' + (rep && rep.text) + '"');
  ok(!FB.comments.some(c => c.replyTo === 1), 'không trả lời người chỉ khen');
  ok(!FB.comments.some(c => c.replyTo == null && FB.posts[c.id].gid === 'g1'), 'bài đã có bình luận → không up');
  // up bài g2 (chưa ai bình luận)
  x.prepare(`UPDATE ppost SET nextUpAt = 1, upsMax = 1, nextCheckAt = 0 WHERE gid = 'g2'`).run();
  r.enqueue({ kind: 'maint', id: 0 }); await waitFor(() => !r.busy && !r.queue.length, 120e3, 'up');
  const g2id = x.prepare(`SELECT link FROM ppost WHERE gid = 'g2'`).get().link.match(/posts\/(\d+)/)[1];
  const up = FB.comments.find(c => c.id === g2id && c.replyTo == null);
  ok(up && /^(Cây vẫn còn|Món này còn hàng) nha$/.test(up.text) && x.prepare(`SELECT ups FROM ppost WHERE gid = 'g2'`).get().ups === 1, 'up bài chưa ai bình luận và bung mẫu ngẫu nhiên');
  ok(st.countToday('ba', 'reply') === 1 && st.countToday('ba', 'up') === 1, 'đếm việc trả lời / up vào ngân sách ngày');

  console.log('v3.6 Bảo vệ acc');
  const { gapPlan, varyImages } = require('../src/poster');
  const S = { speed: 25, extraSafe: true, busyOn: true, busyN: 20 };
  ok(gapPlan(S, 0, 30).mult === 1 && gapPlan(S, 9, 30).mult === 1 && Math.abs(gapPlan(S, 30, 30).mult - 6) < 1e-9 && gapPlan(S, 20, 30).mult > 1.5 && gapPlan({ ...S, extraSafe: false }, 30, 30).mult === 1,
    'càng đăng nhiều càng chậm: ≤30% mức ngày 1×, đủ mức 6×, tắt thì 1×');
  const bp = gapPlan(S, 25, 100); ok(bp.minGap >= 3 * 60e3 && bp.minGap <= 8 * 60e3 && gapPlan(S, 5, 100).minGap === 0 && gapPlan({ ...S, busyOn: false }, 50, 100).minGap === 0, 'ngày đăng nhiều (từ nhóm thứ 20): luôn cách ≥ 3–8 phút');
  const run1 = x.prepare(`SELECT warn FROM prun WHERE kind = 'lich'`).get(); const w1 = JSON.parse(run1.warn || '[]');
  ok(w1.some(w => /Caption chỉ ra \d+ bản/.test(w)) && w1.some(w => /Nhịp đăng nhanh/.test(w)), 'kiểm tra trước lượt: ghi cảnh báo (caption ít bản, nhịp nhanh) mà vẫn đăng');
  if (!r.ctx) await r.launch();
  const big = await (async () => { const pg = await r.ctx.newPage(); try { return await pg.evaluate(() => { const c = document.createElement('canvas'); c.width = 400; c.height = 300; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 400, 300); gr.addColorStop(0, '#174'); gr.addColorStop(1, '#fc3'); g.fillStyle = gr; g.fillRect(0, 0, 400, 300); g.fillStyle = '#000'; g.fillRect(20, 20, 60, 40); return c.toDataURL('image/png'); }); } finally { await pg.close(); } })();
  const bigF = path.join(tmp, 'big.png'); fs.writeFileSync(bigF, Buffer.from(big.split(',')[1], 'base64'));
  const src = [bigF];
  const o1 = await varyImages(r.ctx, src, path.join(tmp, 'v1')), o2 = await varyImages(r.ctx, src, path.join(tmp, 'v2'));
  const b0 = fs.readFileSync(src[0]), b1 = fs.readFileSync(o1[0]), b2 = fs.readFileSync(o2[0]);
  ok(o1.length === src.length && b1[0] === 0xFF && b1[1] === 0xD8 && !b1.equals(b0) && !b1.equals(b2), 'đổi nhẹ ảnh: ra JPEG mới, khác ảnh gốc, mỗi nhóm một bản khác');
  const dims = async f => { const pg = await r.ctx.newPage(); try { return await pg.evaluate(async s => { const im = new Image(); im.src = s; await im.decode(); return [im.naturalWidth, im.naturalHeight]; }, 'data:image/' + (f.endsWith('.png') ? 'png' : 'jpeg') + ';base64,' + fs.readFileSync(f).toString('base64')); } finally { await pg.close(); } };
  const [W0, H0] = await dims(src[0]), [W1, H1] = await dims(o1[0]);
  ok(W1 < W0 && W1 >= W0 * 0.94 && H1 < H0 && H1 >= H0 * 0.94, `cắt mép nhẹ: ${W0}×${H0} → ${W1}×${H1} (≤ 5%)`);
  console.log('v3.6 Bình luận đầu');
  db.saveSettings({ postFirstTexts: ['Giá {giá} có fix, ib em nha', 'Còn {hàng|cây} nha, xem hình ib em'] });   // câu 2 có chữ cấm "hình" → bỏ
  const g1p = x.prepare(`SELECT * FROM ppost WHERE gid = 'g1'`).get();
  ok(g1p.firstAt > Date.now() + 10 * 60e3 && g1p.firstAt < Date.now() + 61 * 60e3, 'bài đăng thẳng: hẹn bình luận đầu 15–60 phút sau');
  ok(x.prepare(`SELECT firstAt FROM ppost WHERE status = 'cho_duyet'`).get().firstAt === 0, 'bài chờ duyệt: không hẹn bình luận đầu');
  x.prepare('UPDATE ppost SET firstAt = 1 WHERE id = ?').run(g1p.id); passOwnGap(x);
  r.enqueue({ kind: 'maint', id: 0 }); await waitFor(() => !r.busy && !r.queue.length, 120e3, 'bình luận đầu');
  const fc = FB.comments.filter(c => c.id === fbId && c.replyTo == null);
  ok(fc.length === 1 && fc[0].text === 'Giá 1m8 có fix, ib em nha' && x.prepare('SELECT firstDone FROM ppost WHERE id = ?').get(g1p.id).firstDone === 1, 'bình luận đầu: điền giá kiểu Long (1m8), bỏ câu có chữ cấm: "' + (fc[0] && fc[0].text) + '"');
  db.saveSettings({ postFirstTexts: ['{Cây vẫn còn|Món này còn hàng} nha'] });
  x.prepare("UPDATE ppost SET firstAt = 1 WHERE gid = 'g2'").run(); passOwnGap(x);
  r.enqueue({ kind: 'maint', id: 0, firstOnly: true });
  await waitFor(() => !r.busy && !r.queue.length, 120e3, 'bình luận bổ sung');
  const followups = FB.comments.filter(c => c.id === g2id && c.replyTo == null);
  ok(followups.length === 2 && new Set(followups.map(c => c.text)).size === 2, 'một bài nhận hai câu khác nhau dù dùng chung mẫu');
  const pending = x.prepare("SELECT * FROM ppost WHERE gid = 'pending'").get();
  const nSent = FB.posted.length, nComments = FB.comments.length;
  FB.authorContent.pending = { pending: { id: '99001', text: pending.text } };
  await r.reviewPublication(pending.id);
  ok(x.prepare('SELECT facebookId FROM ppost WHERE id = ?').get(pending.id).facebookId === '99001', 'đối soát bài chờ duyệt ghi lại đúng ID');
  FB.authorContent.pending = { posted: { id: '99001', text: pending.text, afterMore: true } };
  await r.reviewPublication(pending.id);
  const approved = x.prepare('SELECT * FROM ppost WHERE id = ?').get(pending.id);
  ok(approved.status === 'ok' && approved.link.endsWith('/posts/99001') && !approved.firstAt &&
    st.runLog(runs[0].id).find(row => row.publicationId === approved.id)?.publicationStatus === 'ok', 'tìm bài đã duyệt sau nút Xem thêm, gắn link và cập nhật nhật ký lượt');
  ok(FB.posted.length === nSent && FB.comments.length === nComments, 'đối soát chỉ đọc bài, không gửi phát sinh');
  // v4.2: bài "không rõ" – trang Nội dung của bạn thật: mốc giờ không link, mã bài nằm ở ảnh
  const ghost = x.prepare("SELECT * FROM ppost WHERE gid = 'ghost'").get();
  FB.authorContent.ghost = { posted: { id: fbOf('ghost'), text: ghost.text, real: true } };
  x.prepare("UPDATE ppost SET postedAt = ? WHERE id = ?").run(Date.now() - 10 * 60e3, ghost.id);
  await r.reviewPublication(ghost.id);
  const gok = x.prepare('SELECT * FROM ppost WHERE id = ?').get(ghost.id);
  ok(gok.status === 'ok' && gok.link.endsWith('/posts/' + fbOf('ghost')) && gok.facebookId === fbOf('ghost'), 'v4.2 đối soát đọc mã bài từ ảnh, giờ từ mốc không link → có link');
  ok(gok.firstAt > Date.now() && gok.upsMax >= 1 && gok.nextUpAt > Date.now(), 'v4.2 bài xác nhận muộn vẫn được hẹn bình luận đầu + up');
  ok(!x.prepare('SELECT firstAt FROM ppost WHERE id = ?').get(approved.id).firstAt && x.prepare('SELECT upsMax FROM ppost WHERE id = ?').get(approved.id).upsMax >= 1, 'v4.2 bài chờ duyệt được duyệt sau: có up, không bình luận đầu');
  // v4.3: đối soát theo nhóm – 2 lần đọc đủ 4 mục mà không thấy → Không tìm thấy, nhóm mở khoá; nút Bỏ qua tất cả
  const lost = x.prepare("SELECT * FROM ppost WHERE gid = 'netonly'").get();
  if (lost) {
    x.prepare("UPDATE ppost SET status = 'khong_ro', link = '', facebookId = '', reviewTries = 0, postedAt = ? WHERE id = ?").run(Date.now() - 4 * H, lost.id);   // dưới 3 giờ thì chưa tính lần không thấy
    FB.authorContent.netonly = null;
    await r.reviewGroup('netonly', { manual: true });
    const l1 = x.prepare('SELECT * FROM ppost WHERE id = ?').get(lost.id);
    await r.reviewGroup('netonly', { manual: true });
    const l1b = x.prepare('SELECT * FROM ppost WHERE id = ?').get(lost.id);
    ok(l1b.status === 'khong_ro' && l1b.reviewTries === 1, 'v4.3.1 2 lần đối soát liền nhau chỉ tính 1 lần');
    x.prepare('UPDATE ppost SET reviewTriedAt = reviewTriedAt - 4 * 3600000 WHERE id = ?').run(lost.id);
    await r.reviewGroup('netonly', { manual: true });
    const l2 = x.prepare('SELECT * FROM ppost WHERE id = ?').get(lost.id);
    ok(l1.status === 'khong_ro' && l1.reviewTries === 1 && l2.status === 'khong_thay' && !st.unresolved({ id: l2.jobId, itemId: l2.itemId }, 'netonly'),
      'v4.3 2 lần không thấy → Không tìm thấy, nhóm mở khoá');
  }
  const bulk = eng.reviewAll();
  await waitFor(() => !eng.bulkStatus().running, 180e3, 'đối soát hết');
  ok(bulk.total >= 0 && eng.bulkStatus().done === bulk.total && FB.posted.length === nSent, 'v4.3 Đối soát hết ngay: đi hết các nhóm, không gửi phát sinh');
  x.prepare("UPDATE ppost SET status = 'khong_ro', link = '' WHERE gid = 'stuck'").run();
  ok(st.skipReviews() >= 1 && !st.reviewPublications(5).length, 'v4.3 Bỏ qua tất cả → hết lượt chờ đối soát');
  x.prepare("UPDATE ppost SET status = 'khong_ro', link = '', postedAt = ? WHERE gid = 'stuck'").run(Date.now() - 8 * 24 * H);
  ok(!st.unresolved(st.job(jid), 'stuck'), 'v4.2 lượt chưa rõ quá 7 ngày không khoá nhóm nữa');

  console.log('Caption có chữ cấm → không đăng');
  const nPosted = FB.posted.length;
  const jBad = st.saveJob({ title: 'Test chữ cấm', acc: 'ba', captions: { ba: 'bán cây đẹp, xem hình nha' }, lists: [L], groupMode: 'list', timeMode: 'manual' });
  x.prepare(`DELETE FROM pgstate`).run();
  const rb = eng.enqueueRun(st.job(jBad), 'ba', 'ngay'); await waitFor(() => !['cho', 'dang'].includes(x.prepare('SELECT status FROM prun WHERE id = ?').get(rb).status), 60e3, 'lượt chữ cấm');
  ok(FB.posted.length === nPosted && st.runLog(rb).every(l => l.status === 'loi' && /chữ cấm/.test(l.msg)) && st.runLog(rb).length >= 1, 'không đăng, báo lỗi chữ cấm');
  st.delJob(jBad);

  console.log('Đã bán → ngừng');
  st.setSold(jid, true); ok(st.dueTasks('ba').length === 0 && st.job(jid).status === 'daban', 'món đã bán: không còn việc đăng');
  st.setSold(jid, false);

  console.log('Tăng dần số nhóm / ngày');
  db.saveSettings({ postRamp: { ba: { cap: 30, since: Date.now() - 8 * 24 * H } } });
  ok(st.capFor('ba').base === 39, 'sau 1 tuần không cảnh báo: 30 → 39 (+30%)');

  console.log('Giờ tự xếp + nhóm tự chọn: kế hoạch trong ngày');
  db.saveSettings({ postWindow: ['09:00', '23:30'] });
  const L2 = st.saveList({ name: 'Auto', groups: Array.from({ length: 14 }, (_, i) => ({ url: 'https://www.facebook.com/groups/a' + i, name: 'Chợ gậy bi-a ' + i })) });
  const jA = st.saveJob({ title: 'Ngọn Revo 12.9', itemId: 'it-auto', acc: 'ba', captions: { ba: 'Pass {ngọn|shaft} Revo 12.9\nIb em', er: 'Eric pass Revo 12.9' }, lists: [L2], groupMode: 'list', timeMode: 'auto' });
  const noon = new Date(); noon.setDate(noon.getDate() + 1); noon.setHours(9, 0, 0, 0);
  const plan = eng.planDay('ba', noon);
  const tot = plan.reduce((a, p) => a + p.size, 0); const due = st.dueTasks('ba').length;
  ok(plan.length >= 1 && tot >= Math.min(4, due) && tot <= Math.min(due, st.capFor('ba').cap) && plan.every(p => p.size >= 1 && p.size <= 30 && p.at >= 9 * 60 && p.at <= 23 * 60 + 30), `${plan.length} phiên, ${tot} nhóm (tới hạn ${due}), trong khung giờ`);
  ok(plan.every((p, i) => !i || p.at >= plan[i - 1].at + 15), 'các phiên cách nhau, không chồng');
  // chạy 1 phiên
  // v3.4: mỗi phiên chốt trước món → nhóm; các phiên không trùng nhóm trong vòng 6 giờ / cùng món cùng nhóm
  const pls = x.prepare(`SELECT * FROM pplan WHERE acc = 'ba' AND day = ? ORDER BY at`).all(require('../src/poster').dayKey ? require('../src/poster').dayKey(noon) : new Date(noon).toISOString().slice(0, 10));
  const allT = pls.flatMap(p => JSON.parse(p.tasks || '[]').map(t => t.jobId + '|' + t.gid));
  ok(pls.length && pls.every(p => JSON.parse(p.tasks).length === p.size), 'mỗi phiên có sẵn danh sách món → nhóm');
  ok(new Set(allT).size === allT.length, 'không (món, nhóm) nào bị xếp 2 lần trong ngày');
  const pl = pls[0]; x.prepare('UPDATE pplan SET size = 3, locked = 1, tasks = ? WHERE id = ?').run(JSON.stringify(JSON.parse(pl.tasks).slice(0, 3)), pl.id);
  // lịch tuần có phiên này + sửa phiên
  const mon = new Date(noon); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
  const cal = eng.calendar(mon.getTime(), 7);
  ok(cal.events.some(e => e.type === 'phien' && e.planId === pl.id && e.tasks.length === 3), 'lịch tuần hiện phiên tự xếp kèm 3 nhóm');
  const p2 = pls[1]; if (p2) { const t0 = JSON.parse(p2.tasks)[0]; eng.planEdit({ id: p2.id, op: 'taskRm', jobId: t0.jobId, gid: t0.gid });
    const p2b = x.prepare('SELECT * FROM pplan WHERE id = ?').get(p2.id); ok(p2b.locked === 1 && p2b.size === p2.size - 1, 'bỏ 1 nhóm khỏi phiên → phiên khoá, bớt 1');
    eng.planAhead('ba'); ok(!!x.prepare('SELECT id FROM pplan WHERE id = ?').get(p2.id), 'xếp lại không xoá phiên đã khoá');
    eng.planEdit({ id: p2.id, op: 'del' }); ok(x.prepare('SELECT status FROM pplan WHERE id = ?').get(p2.id).status === 'bo', 'bỏ phiên'); }
  // 5.40.0: phiên chỉ chạy đúng ngày, trong khung giờ và sau khi nghỉ đủ từ lượt trước
  winAll(); x.prepare('UPDATE pplan SET day = ?, at = ? WHERE id = ?').run(require('../src/poster').dayKey(Date.now()), Date.now(), pl.id);
  r.enqueue({ kind: 'plan', id: pl.id }); await waitFor(() => x.prepare('SELECT status FROM pplan WHERE id = ?').get(pl.id).status === 'xong', 200e3, 'phiên tự xếp');
  ok(x.prepare('SELECT done FROM pplan WHERE id = ?').get(pl.id).done === 3 && FB.posted.filter(p => /^a\d+$/.test(p.gid)).length === 3, 'phiên tự xếp đăng đúng 3 nhóm');

  console.log('Acc bị chặn → nghỉ, chuyển món sang acc khác');
  const L3 = st.saveList({ name: 'Block', groups: ['g7', 'block1', 'g8'].map(g => ({ url: 'https://www.facebook.com/groups/' + g })) });
  const jB = st.saveJob({ title: 'Test chặn', acc: 'ba', captions: { ba: 'bán cây test chặn nha', gb: 'gia bảo bán test' }, lists: [L3], groupMode: 'list', timeMode: 'manual' });
  const br = eng.enqueueRun(st.job(jB), 'ba', 'ngay'); await waitFor(() => !['cho', 'dang'].includes(x.prepare('SELECT status FROM prun WHERE id = ?').get(br).status), 150e3, 'lượt bị chặn');
  const s2 = st.settings();
  const bl = st.runLog(br); ok(x.prepare('SELECT status FROM prun WHERE id = ?').get(br).status === 'chan' && bl[bl.length - 1].gid === 'block1', 'dừng ngay ở nhóm bị chặn, không đi tiếp');
  ok(st.paused('ba', s2) && s2.pausedUntil.ba > Date.now() + 23 * H && s2.ramp.ba.cap === Math.max(10, Math.round(39 * 0.4)), `acc nghỉ ≥24 giờ, số nhóm/ngày còn ${s2.ramp.ba.cap} (40%)`);
  ok(st.accFor(st.job(jB)) === 'gb' && st.accFor(st.job(jA)) === 'er', 'món chuyển sang acc khác có caption (Peri→Gia Bảo, Revo→Eric)');
  ok(st.dueTasks('er').some(t => t.j.id === jA), 'phiên tự xếp của Eric nhận món Revo');
  ok(st.accFor({ ...st.job(jB), captions: { ba: 'x' } }) === null, 'không acc nào có caption → không đăng (không dùng sai giọng)');

  console.log('Nhập file sao lưu lc-cues');
  const lc = { version: 4, posts: [{ id: 'p1', name: 'Chuôi Mezz WX', acct: 'ba', lists: ['Peri', 'Đa Hãng'], groups: 15, start: '12:00', days: [1, 3], caption: 'Bá Long mezz' }, { id: 'p2', name: 'Chuôi Mezz WX', acct: 'gb', lists: ['Đa Hãng 2'], start: '20:00', days: [2], caption: 'Gia Bảo mezz' }] };
  const before = st.jobs().length;
  const { made, missLists } = (() => { // gọi logic nhập như server
    const lists = st.lists(); const ln = n => String(n || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');
    const map = n => { let k = ln(n); if (k === 'dahang') k = 'dahang1'; return (lists.find(l => ln(l.name) === k) || {}).id; };
    const miss = new Set(); const caps = {}; lc.posts.forEach(p => caps[p.acct] = p.caption);
    const lids = [...new Set(lc.posts.flatMap(p => p.lists.map(n => { const id = map(n); if (!id) miss.add(n); return id; }).filter(Boolean)))];
    st.saveJob({ title: 'Chuôi Mezz WX', acc: 'ba', captions: caps, lists: lids, times: ['12:00', '20:00'], days: [1, 2, 3], groupMode: 'list', timeMode: 'manual', active: false });
    return { made: 1, missLists: [...miss] };
  })();
  const jm = st.jobs().find(j => j.title === 'Chuôi Mezz WX');
  ok(st.jobs().length === before + 1 && jm.captions.gb === 'Gia Bảo mezz' && jm.lists.length === 2 && missLists.includes('Đa Hãng 2'), 'gộp 2 lịch cùng tên thành 1 món, caption theo acc, map list (Đa Hãng → Đa hãng 1), báo list thiếu');

  for (const a of Object.values(eng.runners)) await a.close();
  console.log(`\n${pass}/${pass + fail} đạt`);
  try { await runLayoutSuite(port); } finally { srv.close(); }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

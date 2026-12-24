'use strict';
const { timedJob } = require('./perf');
/* Hỏi Gemini (bản miễn phí) cho những bài luật từ khoá chưa chắc. Cần API key lấy ở https://aistudio.google.com/apikey */
const INTENTS = ['MUA', 'BAN', 'HOI_DAP', 'KHAC', 'SKIP', 'OFF'];

function prompt(text) {
  return `Bạn phân loại bài đăng trong nhóm Facebook mua bán GẬY BI-A (billiards) ở Việt Nam. Người viết dùng tiếng lóng, viết tắt, không dấu.
Trả về DUY NHẤT một JSON: {"intent": "...", "product": "...", "confidence": 0.0-1.0}

intent – chọn 1:
- "MUA": người đăng muốn MUA / TÌM một món gậy cụ thể cho mình ("tìm", "cần tìm", "kiếm", "ai có… không", "ai pass/để lại cho em", "tc 3m tìm…").
- "BAN": người đăng BÁN món của mình ("pass", "bay", "xả", "thanh lý", "tly", "để lại", "sale", có giá + tình trạng, "ae nào cần ib").
- "HOI_DAP": hỏi giá trị / định giá ("bán được bao nhiêu", "giá giờ sao"), check thật giả, xin tư vấn, hỏi cảm nhận.
- "SKIP": shop / thợ đi THU MUA chung ("ai có gậy cần bán ib mình thu hết", "vỡ mâm thì vứt vào đây mình thu").
- "OFF": không phải mua bán gậy: giải đấu, bàn bida, nỉ, phụ kiện lẻ (lơ, găng, bóng, tẩy, tam giác, vòng cao su, đế cơ, máy lau bi…),
  tìm chỗ làm dịch vụ (làm ren, thay tẩy, nắn ngọn), cơ câu lạc bộ giá vài trăm nghìn, quảng cáo không liên quan.
- "KHAC": chỉ muốn ĐỔI CHÉO / trade / sang ngang mà không bán / không mua, khoe gậy, tán gẫu, bài quá ngắn không rõ ý.
Không chắc thì chọn "KHAC" và confidence ≤ 0.5. Đừng đoán MUA/BAN khi bài không nhắc tới món gậy nào.

Ví dụ:
"8m tìm svb" → MUA
"Tchinh 3m nhỉnh có bác nào để lại cho e bao này ko ạ" → MUA
"Cần bay 2x hoặc trade ngọn" → BAN
"Em cần tly cả bộ Bkrush Airrush, có trade với phá nhảy khác" → BAN
"Cyn Radial 8mx mỗi ngọn, có nhận trade bù trừ" → BAN
"Chuôi sport 2 cần trade qua chuôi sp2 bù trừ" → KHAC
"Phá nhảy hornet tìm kèo gl qua phá bk3" → KHAC
"rep ib tao cái nhóc" → KHAC
"nhảy fury lướt giá giờ sao ae" → HOI_DAP
"Em có chuôi fury cw giờ pass lại được bao nhiêu ạ" → HOI_DAP
"Ai có gậy cần bán ib e thu mua hết ạ" → SKIP
"50k/c tam giác xếp bi nhựa" → OFF
"Ở bninh có ai làm ren gậy k ạ" → OFF

product: tên món chính dạng "Loại Hãng Model" như "Ngọn Peri P20", "Chuôi Predator SP2", "Phá Mezz Power Break". Không rõ thì "".

Bài đăng:
"""${String(text).slice(0, 2500)}"""`;
}

function parseOut(t) {
  // v3.7.1: thử parse thẳng trước; model nói thêm chữ quanh JSON thì lấy object đầu tiên có "intent" (regex tham lam cũ dễ vỡ khi có 2 cặp ngoặc)
  const s = String(t || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let o = null;
  try { o = JSON.parse(s); } catch { }
  if (!o || typeof o !== 'object') { o = null; for (const m of s.matchAll(/\{[^{}]*\}/g)) { try { const x = JSON.parse(m[0]); if (x && x.intent) { o = x; break; } } catch { } } }
  if (!o) throw new Error('AI trả về không phải JSON');
  const intent = String(o.intent || '').trim().toUpperCase();
  if (!INTENTS.includes(intent)) throw new Error('AI trả nhãn lạ: ' + o.intent);
  // confidence = 0 là "không chắc" thật, không được biến thành 0.7; chỉ khi thiếu / không phải số mới dùng 0.7 như cũ
  const c = o.confidence === undefined || o.confidence === null || o.confidence === '' ? NaN : Number(o.confidence);
  return { intent, product: String(o.product || '').trim().slice(0, 80), confidence: Number.isFinite(c) ? Math.max(0, Math.min(1, c)) : 0.7 };
}
async function httpErr(res, who) { const body = (await res.text()).slice(0, 400); const e = new Error(who + ' ' + res.status + ': ' + body.slice(0, 200)); e.status = res.status; e.body = body; return e; }
const T = ms => AbortSignal.timeout(ms);

/* Đổi lỗi kỹ thuật thành câu dễ hiểu */
function explain(e, model) {
  const b = String(e.body || e.message || '');
  if (!e.status && /fetch failed|ENOTFOUND|ECONN|network/i.test(e.message + ' ' + (e.cause && e.cause.code || ''))) return 'Không kết nối được tới máy chủ AI (mất mạng hoặc bị chặn) – app tự thử lại sau 5 phút';
  if (e.name === 'TimeoutError' || /aborted|timeout/i.test(e.message)) return 'Trả lời quá chậm (quá 40 giây) – thử lại sau hoặc chọn model khác';
  if (e.status === 401 || e.status === 403) return 'Key sai, hết hạn hoặc chưa bật quyền – tạo key mới rồi dán lại';
  if (e.status === 402) return `Model "${model}" tính tiền mà tài khoản không có credit – chọn model có đuôi :free`;
  if (e.status === 404) return `Không có model tên "${model}" (gõ sai tên hoặc model đã bị gỡ)`;
  if (e.status === 429 && /per day|tokens per day|requests per day|\bTPD\b|\bRPD\b|daily/i.test(b)) return 'Hết lượt miễn phí của hôm nay – app nghỉ bên này tới sáng mai';
  if (e.status === 429 && /quota|billing|plan/i.test(b)) return `Model "${model}" không có lượt miễn phí với key này (hoặc đã hết lượt hôm nay)`;
  if (e.status === 429) return 'Đang quá tải / gọi quá nhanh – app tự nghỉ rồi thử lại';
  if (e.status === 400) return `Yêu cầu bị từ chối (400) – thường do tên model không đúng: ${b.slice(0, 120)}`;
  if (e.status >= 500) return 'Máy chủ bên đó đang lỗi – app tự thử lại sau';
  return e.message.slice(0, 160);
}

async function openaiLike(url, key, model, message, who, maxTokens, extra = {}) {
  const body = { model, temperature: 0, max_tokens: maxTokens, messages: [{ role: 'user', content: message }], ...extra };
  let res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, 'X-Title': 'LC Radar' }, body: JSON.stringify(body), signal: T(40000) });
  if (res.status === 400 && (extra.reasoning || extra.response_format)) { // model không nhận tham số phụ → gửi lại bản gọn
    const { reasoning, response_format, ...plain } = body;
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, 'X-Title': 'LC Radar' }, body: JSON.stringify(plain), signal: T(40000) });
  }
  if (!res.ok) throw await httpErr(res, who);
  const j = await res.json();
  if (j.error) { const e = new Error(who + ': ' + (j.error.message || 'lỗi')); e.status = j.error.code; e.body = JSON.stringify(j.error); throw e; }
  return j.choices?.[0]?.message?.content || '';
}

/* Các nhà cung cấp AI miễn phí, dùng lần lượt: hết lượt bên này thì sang bên kia.
   send: gửi nguyên một câu hỏi, trả lại chữ AI trả lời. */
const PROVIDERS = [
  { id: 'gemini', name: 'Gemini', keyName: 'geminiKey', modelName: 'geminiModel', key: s => s.geminiKey,
    send: async (message, s, model = s.geminiModel) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': s.geminiKey }, signal: T(40000),
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: message }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } }) });
      if (!res.ok) throw await httpErr(res, 'Gemini');
      const j = await res.json();
      return (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    },
    list: async s => {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': s.geminiKey }, signal: T(20000) });
      if (!res.ok) throw await httpErr(res, 'Gemini');
      const j = await res.json();
      const ver = n => Number((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
      return (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map(m => m.name.replace(/^models\//, '')).filter(n => /^gemini-.*flash/.test(n) && !/image|tts|audio|live|embed|exp|preview-\d{2}-\d{2}/.test(n))
        .sort((a, b) => (/lite/.test(b) - /lite/.test(a)) || ver(b) - ver(a)); // bản "lite" thường có nhiều lượt free nhất
    } },
  { id: 'groq', name: 'Groq', keyName: 'groqKey', modelName: 'groqModel', key: s => s.groqKey,
    send: (message, s, model = s.groqModel, max = 400) => openaiLike('https://api.groq.com/openai/v1/chat/completions', s.groqKey, model, message, 'Groq', max, { response_format: { type: 'json_object' } }),
    list: async s => {
      const res = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + s.groqKey }, signal: T(20000) });
      if (!res.ok) throw await httpErr(res, 'Groq');
      const ids = ((await res.json()).data || []).filter(m => m.active !== false).map(m => m.id).filter(id => !/whisper|guard|tts|playai|orpheus|compound|prompt/i.test(id));
      const pref = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'];
      return [...pref.filter(p => ids.includes(p)), ...ids.filter(i => !pref.includes(i))];
    } },
  { id: 'openrouter', name: 'OpenRouter', keyName: 'openrouterKey', modelName: 'openrouterModel', key: s => s.openrouterKey,
    send: (message, s, model = s.openrouterModel, max = 400) => openaiLike('https://openrouter.ai/api/v1/chat/completions', s.openrouterKey, model, message, 'OpenRouter', max, { reasoning: { enabled: false } }),
    list: async () => {
      const res = await fetch('https://openrouter.ai/api/v1/models', { signal: T(30000) });
      if (!res.ok) throw await httpErr(res, 'OpenRouter');
      const ms = ((await res.json()).data || []).filter(m => /:free$/.test(m.id))
        .filter(m => { const a = m.architecture || {}; const out = a.output_modalities || []; return (out.length ? out.includes('text') : /->text/.test(a.modality || '')) && !/embed|rerank|voice|tts|transcri|audio|safety|guard|code|coder/i.test(m.id + ' ' + (m.name || '')); });
      const score = m => { const id = m.id; const big = /ultra|super|70b|120b|235b|405b|maverick|deepseek|qwen3.*(235|480)|gpt-oss-120/i.test(id) ? 2 : 0; return big * 1e7 + Math.min(m.context_length || 0, 1e6); };
      return ms.sort((a, b) => score(b) - score(a)).map(m => m.id);
    } }
];
for (const p of PROVIDERS) p.call = async (text, s, model) => parseOut(await p.send(prompt(text), s, model));
/* Hỏi một việc khác phân loại bài (ví dụ chia nhóm). read(chữ trả lời) ném lỗi thì thử bên kế tiếp. */
async function ask(s, message, read, state = {}) {
  const ready = PROVIDERS.filter(p => p.key(s));
  if (!ready.length) throw new Error('Chưa có khoá AI trong Cài đặt');
  let last = 'Các bên AI đang nghỉ vì hết lượt, thử lại sau';
  for (const p of ready.filter(p => Date.now() >= (state.paused?.[p.id] || 0))) {
    try { return read(await p.send(message, s, undefined, 4000)); }
    catch (e) { last = p.name + ': ' + explain(e, s[p.modelName]); }
  }
  throw new Error(last);
}
async function classifyAI(text, s) { if (!s.geminiKey) throw new Error('Chưa có Gemini API key'); return PROVIDERS[0].call(text, s); }

const untilMorning = () => { const n = new Date(), m = new Date(n); m.setHours(7, 0, 0, 0); if (m <= n) m.setDate(m.getDate() + 1); return Math.max(15, Math.round((m - n) / 60e3)); }; // nghỉ tới 7h sáng
const SAMPLE = 'Cần tìm ngọn revo 12.4 radial kv hcm, tài chính 7tr';
/* 🧪 Thử key: với từng bên có key → thử model đang chọn; không được thì tự dò model khác còn miễn phí, được thì lưu lại */
async function testProviders(db, state) {
  const s = db.getSettings(), out = [];
  for (const pv of PROVIDERS) {
    if (!pv.key(s)) { out.push({ name: pv.name, ok: false, skip: true, msg: 'Chưa điền key' }); continue; }
    const tried = [];
    let cands = [s[pv.modelName]].filter(Boolean);
    let ok = null, lastMsg = '', keyBad = false;
    try { const listed = await pv.list(s); cands = [...new Set([...cands, ...listed])]; }
    catch (e) { if (e.status === 401 || e.status === 403) { keyBad = true; lastMsg = explain(e); } }
    for (const m of keyBad ? [] : cands.slice(0, 6)) {
      try { const r = await pv.call(SAMPLE, s, m); if (r.intent) { ok = m; break; } }
      catch (e) { tried.push(m); lastMsg = explain(e, m); if (e.status === 401 || e.status === 403) break; }
    }
    if (ok) {
      if (ok !== s[pv.modelName]) db.saveSettings({ [pv.modelName]: ok });
      if (state) { delete state.paused[pv.id]; state.prov[pv.id] = { status: 'ok', msg: 'Chạy được với ' + ok, at: Date.now() }; }
      out.push({ name: pv.name, ok: true, model: ok, changed: ok !== s[pv.modelName], msg: ok !== s[pv.modelName] ? `Model cũ "${s[pv.modelName]}" không dùng được → đã đổi sang "${ok}"` : 'Chạy tốt' });
    } else out.push({ name: pv.name, ok: false, tried, msg: lastMsg || 'Không tìm được model miễn phí nào chạy được' });
  }
  return out;
}

/* Chạy nền: mỗi aiDelaySeconds giây xử lý 1 bài.
   Bên nào báo hết lượt (429) → nghỉ bên đó 15 phút, dùng bên tiếp theo. Key sai / model sai → nghỉ bên đó 1 giờ (bấm 🧪 Thử key để chạy lại ngay). */
function startAIWorker(db, revisions = {}, every = setInterval) {
  let emptyUntil = 0, emptyVer, emptyMin;
  let busy = false, lastCall = 0;
  const state = { lastError: '', done: 0, by: {}, active: [], paused: {}, prov: {} };
  every(() => timedJob(db, 'ai.worker', async () => {
    const s = db.getSettings();
    const ready = PROVIDERS.filter(p => p.key(s));
    state.active = ready.map(p => p.name + (Date.now() < (state.paused[p.id] || 0) ? ' (đang nghỉ)' : ''));
    const usable = ready.filter(p => Date.now() >= (state.paused[p.id] || 0));
    if (busy || !usable.length) return;
    if (Date.now() - lastCall < s.aiDelaySeconds * 1000) return;
    if (emptyVer === revisions.postsVer && emptyMin === s.aiMinConfidence && Date.now() < emptyUntil) return;
    const [post] = db.needAI(s.aiMinConfidence, 1);
    if (!post) {
      emptyUntil = Date.now() + 60000;
      emptyVer = revisions.postsVer;
      emptyMin = s.aiMinConfidence;
      return;
    }
    emptyUntil = 0;
    busy = true; lastCall = Date.now();
    try {
      for (const pv of usable) {
        try {
          const r = await pv.call(post.text, s); db.setAI(post.id, r, pv.name); state.done++; state.by[pv.name] = (state.by[pv.name] || 0) + 1; state.lastError = '';
          state.prov[pv.id] = { status: 'ok', msg: `Đang chạy · đã đọc ${state.by[pv.name]} bài`, at: Date.now() }; return;
        } catch (e) {
          const msg = explain(e, s[pv.modelName]); state.lastError = pv.name + ': ' + msg;
          let wait = 0;
          if (e.status === 429) wait = /per day|tokens per day|requests per day|\bTPD\b|\bRPD\b|daily/i.test(e.body || '') ? untilMorning() : /quota|billing|plan/i.test(e.body || '') ? 60 : 15;
          else if ([400, 401, 402, 403, 404].includes(e.status)) wait = 60;
          else if (e.status >= 500 || e.name === 'TimeoutError' || e instanceof TypeError) wait = 5; // lỗi mạng / máy chủ → nghỉ ngắn, KHÔNG đánh dấu bài
          if (wait) {
            state.paused[pv.id] = Date.now() + wait * 60e3;
            state.prov[pv.id] = { status: 'paused', msg, until: state.paused[pv.id], at: Date.now() };
            db.log('warn', `${pv.name}: ${msg} → nghỉ ${wait} phút`);
            continue;
          }
          state.prov[pv.id] = { status: 'err', msg, at: Date.now() };
          db.markAITried(post.id); return; // bài này AI trả lời lạ → bỏ qua bài
        }
      }
    } finally { busy = false; }
  }), 1000);
  return state;
}
module.exports = { classifyAI, ask, startAIWorker, testProviders, explain, prompt, PROVIDERS, parseOut };

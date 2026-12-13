'use strict';
/* Thử phần AI bằng máy chủ GIẢ (không gọi Internet): node test/test-ai.js */
const { testProviders, explain, PROVIDERS } = require('../src/ai');
let pass = 0, fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); ok ? pass++ : fail++; console.log((ok ? '✓ ' : '✗ ') + name + (ok ? '' : `\n   có: ${JSON.stringify(got)}\n   cần: ${JSON.stringify(want)}`)); };

const reply = (status, body) => Promise.resolve({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const okJson = { intent: 'MUA', product: 'Ngọn Predator Revo 12.4', confidence: 0.9 };
global.fetch = async (url, opt = {}) => {
  const body = opt.body ? JSON.parse(opt.body) : null;
  // Gemini: model cũ hết lượt free, bản lite chạy được
  if (url.includes('generativelanguage') && url.includes('/models?')) return reply(200, { models: [
    { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.8-flash-lite', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.8-flash-image', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/text-embedding-9', supportedGenerationMethods: ['embedContent'] }] });
  if (url.includes('gemini-3.8-flash-lite:generateContent')) return reply(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(okJson) }] } }] });
  if (url.includes(':generateContent')) return reply(429, { error: { code: 429, message: 'You exceeded your current quota, please check your plan and billing details.' } });
  // Groq: tên model "llama-3.3" sai → 404, tên đúng chạy được
  if (url.includes('api.groq.com') && url.endsWith('/models')) return reply(200, { data: [{ id: 'whisper-large-v3' }, { id: 'llama-3.1-8b-instant' }, { id: 'llama-3.3-70b-versatile' }] });
  if (url.includes('api.groq.com')) return body.model === 'llama-3.3-70b-versatile' ? reply(200, { choices: [{ message: { content: JSON.stringify(okJson) } }] }) : reply(404, { error: { message: 'model not found' } });
  // OpenRouter: key sai
  if (url.includes('openrouter.ai/api/v1/models')) return reply(200, { data: [
    { id: 'nvidia/nemotron-3.5-super-vl:free', context_length: 1000000, architecture: { output_modalities: ['text'] } },
    { id: 'nvidia/nemotron-3.5-embed-1b:free', architecture: { output_modalities: ['embeddings'] } },
    { id: 'liquid/lfm-3-1.7b:free', context_length: 262000, architecture: { output_modalities: ['text'] } },
    { id: 'paid/model', architecture: { output_modalities: ['text'] } }] });
  if (url.includes('openrouter.ai')) return reply(401, { error: { message: 'No auth credentials found' } });
  throw new Error('url lạ ' + url);
};

const store = { geminiKey: 'g', geminiModel: 'gemini-3.8-flash', groqKey: 'q', groqModel: 'llama-3.3', openrouterKey: 'o', openrouterModel: 'meta-llama/llama-3.3-70b-instruct:free', aiDelaySeconds: 5 };
const db = { getSettings: () => ({ ...store }), saveSettings: o => Object.assign(store, o), log: () => { } };
(async () => {
  const st = { paused: { gemini: Date.now() + 9e9 }, prov: {} };
  const r = await testProviders(db, st);
  eq('Gemini tự đổi sang model còn lượt free', [r[0].ok, store.geminiModel], [true, 'gemini-3.8-flash-lite']);
  eq('Groq tự sửa tên model', [r[1].ok, store.groqModel], [true, 'llama-3.3-70b-versatile']);
  eq('OpenRouter báo key sai', [r[2].ok, /Key sai/.test(r[2].msg)], [false, true]);
  eq('Thử key xong → bỏ thời gian nghỉ', st.paused.gemini, undefined);
  eq('OpenRouter chỉ lấy model chat miễn phí, model lớn trước', await PROVIDERS[2].list(), ['nvidia/nemotron-3.5-super-vl:free', 'liquid/lfm-3-1.7b:free']);
  eq('giải thích lỗi 429 hết lượt free', /không có lượt miễn phí/.test(explain({ status: 429, body: 'exceeded your current quota, check plan and billing' }, 'x')), true);
  eq('giải thích lỗi 402', /:free/.test(explain({ status: 402, body: '' }, 'liquid/lfm-3-1.7b')), true);
  console.log(`\n${pass}/${pass + fail} kiểm tra đạt`);
  process.exit(fail ? 1 : 0);
})();

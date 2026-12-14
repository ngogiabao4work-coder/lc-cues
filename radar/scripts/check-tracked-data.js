'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

const tokens = [
  ['Notion', /(?<![\w-])(?:ntn_|secret_)[\w-]{32,}/],
  ['Gemini', /(?<![\w-])AIza[\w-]{35}(?![\w-])/],
  ['Groq', /(?<![\w-])gsk_[\w-]{32,}/],
  ['OpenRouter', /(?<![\w-])sk-or-v1-[\w-]{32,}/],
];

// Nhận dạng số Việt Nam liền nhau và các cách nhóm số thường dùng.
const sep = '[ .\\t\\u00a0-]';
const mobile = '[35789](?:\\d{8}|\\d' + sep + '\\d{3}' + sep + '\\d{4}|\\d{2}' + sep + '\\d{3}' + sep + '\\d{3})';
const landline = '2(?:' + sep + '?\\d){9}';
const prefix = '(?:0|(?:\\(\\+84\\)|(?:\\+|00)?84)' + sep + '?(?:\\(0\\)' + sep + '?)?)';
const phones = new RegExp('(?<![\\w+.])' + prefix + '(?:' + mobile + '|' + landline + ')(?!\\w|\\.\\d)', 'g');
const zalo = 'https://zalo.me/';
const publicZaloFiles = new Set(['docs/KE-HOACH-CATALOG.md', 'radar/src/catalog/site/render.js']);
// SHA-256 của đúng URL Zalo công khai trong Bước 1. Chỉ cho phép trong tài liệu và mẫu web ở đúng chỗ liên hệ.
const publicZaloHash = '1ecca1bb42b3a373552871017169e182d84cca4680771686a034445d88d978fb';

function containsPrivatePhone(line, file) {
  for (const match of line.matchAll(phones)) {
    const before = line.slice(0, match.index);
    const template = 'radar/src/web/template/';
    const html = file === template + 'index.html' && (before.endsWith(zalo) || />(?:Zalo )?$/.test(before));
    const contact = file === template + 'site.json' && /^\s*"zalo"\s*:\s*"$/.test(before);
    if ((html || contact) && createHash('sha256').update(zalo + match[0].replace(/ /g, '')).digest('hex') === publicZaloHash) continue;
    if (publicZaloFiles.has(file) && before.endsWith(zalo)) {
      const hash = createHash('sha256').update(zalo + match[0]).digest('hex');
      if (hash === publicZaloHash) continue;
    }
    return true;
  }
  return false;
}

function decode(blob) {
  if (blob[0] === 0xff && blob[1] === 0xfe) return blob.toString('utf16le', 2);
  if (blob[0] === 0xfe && blob[1] === 0xff) return new TextDecoder('utf-16be').decode(blob);
  return blob.toString('utf8');
}

function scanIndex(cwd = process.cwd()) {
  const git = (...args) => execFileSync('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const entries = git('ls-files', '--full-name', '--stage', '-z', '--', ':/').toString('utf8').split('\0');
  const findings = [];
  const add = (file, rule, line) => findings.push({ file, line, rule });
  for (const entry of entries) {
    if (!entry) continue;
    const match = /^(\d{6}) ([a-f0-9]{40,64}) 0\t([\s\S]+)$/.exec(entry);
    if (!match) throw new Error('Git index không đọc được hoặc đang có xung đột.');
    const [, mode, blobId, file] = match;
    const unsafeName = tokens.some(([, pattern]) => pattern.test(file)) || containsPrivatePhone(file);
    const label = unsafeName ? '[đã ẩn tên tệp]' : file;
    if (unsafeName) add(label, 'Dữ liệu trong tên tệp');
    if (/^radar\/data(?:\/|$)/i.test(file)) {
      add(label, 'Tệp trong radar/data');
      continue;
    }
    // Gitlink chỉ lưu mã commit của repo khác.
    if (mode === '160000') continue;
    const lines = decode(git('cat-file', 'blob', blobId)).split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      for (const [name, pattern] of tokens) {
        if (pattern.test(line)) add(label, 'Token ' + name, i + 1);
      }
      if (containsPrivatePhone(line, file)) add(label, 'Số giống số điện thoại Việt Nam', i + 1);
    }
  }
  return findings;
}

function main() {
  try {
    const findings = scanIndex();
    if (!findings.length) {
      console.log('Kiểm tra dữ liệu trong Git đã qua.');
      return;
    }
    for (const { file, line, rule } of findings) {
      console.error(rule + ' tại ' + JSON.stringify(file) + (line ? ':' + line : ''));
    }
  } catch {
    console.error('Không kiểm tra được dữ liệu trong Git. Hãy kiểm tra repo và Git index.');
  }
  process.exitCode = 1;
}

if (require.main === module) main();
module.exports = { scanIndex };

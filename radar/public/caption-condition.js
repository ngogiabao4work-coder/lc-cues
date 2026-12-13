'use strict';

// Dòng để Long tự điền trong bản nháp. Caption đã có người ghi tình trạng thì giữ nguyên.
const CaptionCondition = (() => {
  const labels = Object.freeze({ __proto__: null, ba: 'Cond:', gb: 'Tình trạng:' });
  const hasLabel = /(?:^|[^\p{L}\p{N}])(?:cond\.?|tình trạng|tt|\{tình trạng\|tt\})[ \t]*[:：]/iu;
  const price = /💰|💵|🏷|(?:^|[^\p{L}\p{N}])giá(?:$|[^\p{L}\p{N}])|\d+(?:m[x\d]*|[.,]x[ \t]*(?:tr|triệu)|xx[ \t]*(?:k|nghìn|ngàn))\b/iu;
  const contact = /GDTT|cọc COD|📍|^LC Cues\b/iu;

  function withSlot(account, text) {
    const label = labels[account];
    if (!label || !text?.trim() || hasLabel.test(text)) return text;
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(eol);
    let depth = 0;
    let beforeContact = lines.length;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i > 0 && depth === 0) {
        if (price.test(line)) {
          lines.splice(i, 0, label);
          return lines.join(eol);
        }
        if (beforeContact === lines.length && contact.test(line)) beforeContact = i;
      }
      // Một lựa chọn spintax có thể kéo dài qua nhiều dòng.
      for (const ch of line) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
    }
    lines.splice(beforeContact, 0, label);
    return lines.join(eol);
  }

  function forPost(account, text) {
    if (!labels[account] || !text) return text;
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    return text.split(eol).filter(line => !/^(?:cond|tình trạng)[ \t]*[:：]$/iu.test(line.trim())).join(eol);
  }

  return { labels, withSlot, forPost };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CaptionCondition;

'use strict';
/* Một cách tìm món cho mọi ô tìm: gõ 009, #9, đảo từ, có dấu hay không đều ra.
   itemMatch('9 cuetec') trả về hàm nhận {code,name,brand,type}. */
window.itemMatch = query => {
  const words = strip(query).split(/\s+/).filter(Boolean);
  return r => {
    const text = strip([r.code,r.name,r.brand,r.type].filter(Boolean).join(' '));
    return words.every(word=>/^#\d+$/.test(word) ? Number(r.code)===Number(word.slice(1)) : text.includes(word.replace(/^#/,'')));
  };
};

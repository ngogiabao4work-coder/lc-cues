'use strict';
/* Bài đọc được từ gói dữ liệu Facebook, để ghép link và người đăng cho bài đang hiện trên màn hình.
   Người mua hay mở đầu giống nhau, shop hay dùng một câu mẫu cho mọi món. Vì vậy phải so cả bài, cả nhóm và người đăng.
   Không chắc bài nào thì trả về null: thiếu link còn hơn gắn nhầm khách. */
const HEAD = 40;

class StoryIndex {
  /* text: { key(chữ) → chuỗi chỉ còn chữ và số, shingles, similarity } của core.js */
  constructor(max, text) { this.max = max; this.text = text; this.heads = new Map(); this.list = []; this.ids = new Map(); }
  get size() { return this.ids.size; }
  add(stories) {
    for (const s of stories) {
      if (!s.text || s.key.length < 8) continue;
      const old = this.ids.get(s.postId);
      if (old) {   // cùng một bài đọc lại: giữ bản có nhiều thông tin hơn
        if ((old.url || !s.url) && (old.groupId || !s.groupId) && s.key.length <= old.key.length) continue;
        this.drop(old);
      }
      this.ids.set(s.postId, s); this.list.push(s);
      const h = s.key.slice(0, HEAD); if (!this.heads.has(h)) this.heads.set(h, new Set()); this.heads.get(h).add(s);
      if (this.list.length > this.max) this.drop(this.list[0]);
    }
  }
  drop(s) {
    const i = this.list.indexOf(s); if (i >= 0) this.list.splice(i, 1);
    if (this.ids.get(s.postId) === s) this.ids.delete(s.postId);
    const h = s.key.slice(0, HEAD), set = this.heads.get(h); if (set) { set.delete(s); if (!set.size) this.heads.delete(h); }
  }
  match(value, { groupId = '', authorId = '', author = '' } = {}) {
    const key = this.text.key(value);
    if (key.length < 8) return null;
    const clash = s => (groupId && s.groupId && /^\d+$/.test(groupId) && /^\d+$/.test(s.groupId) && s.groupId !== groupId) || (authorId && s.authorId && !s.anon && s.authorId !== authorId);
    // Bài chưa bấm "Xem thêm" chỉ có phần đầu, nên phần đầu trùng khớp cũng tính là đúng bài.
    const cut = key.replace(/(?:xemthem|seemore)$/, '');
    const same = s => s.key === key ? 3 : cut.length >= 60 && s.key.startsWith(cut) ? 2 : s.key.length >= 60 && key.startsWith(s.key) ? 1 : 0;
    const near = [...(this.heads.get(key.slice(0, HEAD)) || [])].filter(s => !clash(s)).map(s => [s, same(s)]).filter(x => x[1]);
    if (near.length) return this.pick(near, author);
    const nums = t => (String(t).match(/\d+/g) || []).join(' ');
    // Facebook đôi khi hiện khác chữ (emoji, xuống dòng). Các con số phải giống hệt: 6tr với 7tr là hai bài.
    const A = this.text.shingles(value), mine = nums(value), like = [];
    for (let i = this.list.length - 1; i >= 0 && i > this.list.length - 600; i--) {
      const s = this.list[i];
      if (clash(s) || nums(s.text) !== mine) continue;
      const score = this.text.similarity(A, this.text.shingles(s.text));
      if (score >= 0.75) like.push([s, score]);
    }
    return like.length ? this.pick(like, author) : null;
  }
  pick(found, author) {
    const top = Math.max(...found.map(x => x[1]));
    let best = found.filter(x => x[1] === top).map(x => x[0]);
    const named = author ? best.filter(s => s.author === author) : [];
    if (named.length) best = named;
    if (best.length === 1) return best[0];
    // Cùng một người đăng lại y hệt thì lấy bài mới nhất. Nhiều người chép chung một câu thì không đoán.
    const people = new Set(best.map(s => s.authorId || s.author || s.postId)), groups = new Set(best.map(s => s.groupId));
    return people.size === 1 && groups.size === 1 ? best.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0] : null;
  }
}
module.exports = { StoryIndex };

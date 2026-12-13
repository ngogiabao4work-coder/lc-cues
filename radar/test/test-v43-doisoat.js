'use strict';
// v4.3: khớp thẻ "Nội dung của bạn" ↔ lượt gửi (1 thẻ – 1 lượt, chặt theo mã bài / chữ + giờ)
const assert = require('node:assert');
const { assignCards } = require('../src/publication-review');
const H = 3600e3, D = 24 * H, now = Date.parse('2026-12-08T12:00:00+07:00');
const gid = '123456';
const cap = 'Cơ Predator Revo 12.4 ngọn carbon, tình trạng 98%, ren uniloc, giá 1m8 có fix';
const cap2 = 'Cơ Mezz EC9 ngọn Ignite, tình trạng 95%, giá 2m5 thương lượng nhẹ';
const card = (id, label, text, reason = '') => ({ index: 0, messages: [text], reason,
  links: [{ href: '', label, machine: '' }, { href: `https://www.facebook.com/photo/?fbid=9${id}&set=pcb.${id}`, label: '', machine: '' }] });
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// 1) cùng caption, 2 lượt gửi cách 30 giờ → mỗi lượt đúng thẻ của nó
{
  const posts = [{ id: 1, gid, text: cap, postedAt: now - 33 * H, facebookId: '' }, { id: 2, gid, text: cap, postedAt: now - 3.5 * H, facebookId: '' }];
  const cards = [card('900', '3 giờ', cap), card('800', '1 ngày', cap)];
  const { result } = assignCards(cards, posts, new Set(), 'ok', now);
  ok(result.get(2)?.facebookId === '900', 'lượt mới ↔ thẻ 3 giờ');
  ok(result.get(1)?.facebookId === '800', 'lượt cũ ↔ thẻ 1 ngày');
}
// 2) thẻ cũ hơn lượt gửi (bài lần trước) → không gán
{
  const posts = [{ id: 3, gid, text: cap, postedAt: now - 2 * H, facebookId: '' }];
  const { result } = assignCards([card('700', '2 ngày', cap)], posts, new Set(), 'ok', now);
  ok(!result.has(3), 'thẻ 2 ngày không thuộc lượt 2 giờ trước');
}
// 3) mã bài lúc gửi thắng chữ
{
  const posts = [{ id: 4, gid, text: cap, postedAt: now - 3.5 * H, facebookId: '555' }];
  const { result } = assignCards([card('900', '3 giờ', cap), card('555', '3 giờ', 'chữ khác hẳn')], posts, new Set(), 'ok', now);
  ok(result.get(4)?.facebookId === '555' && /mã bài/.test(result.get(4).how), 'khớp theo mã bài');
}
// 4) thẻ đã thuộc lượt khác (taken) → bỏ
{
  const posts = [{ id: 5, gid, text: cap, postedAt: now - 3.5 * H, facebookId: '' }];
  const { result } = assignCards([card('900', '3 giờ', cap)], posts, new Set(['900']), 'ok', now);
  ok(!result.has(5), 'không lấy thẻ của lượt khác');
}
// 5) 2 thẻ giống hệt, giờ ngang nhau → không đoán
{
  const posts = [{ id: 6, gid, text: cap, postedAt: now - 3.5 * H, facebookId: '' }];
  const { result, ambiguous } = assignCards([card('901', '3 giờ', cap), card('902', '3 giờ', cap)], posts, new Set(), 'ok', now);
  ok(!result.has(6) && ambiguous.has(6), 'mơ hồ → để lại');
}
// 6) 2 món khác nhau cùng nhóm: không lẫn
{
  const posts = [{ id: 7, gid, text: cap, postedAt: now - 3.5 * H, facebookId: '' }, { id: 8, gid, text: cap2, postedAt: now - 3.4 * H, facebookId: '' }];
  const { result } = assignCards([card('911', '3 giờ', cap2), card('912', '3 giờ', cap)], posts, new Set(), 'ok', now);
  ok(result.get(7)?.facebookId === '912' && result.get(8)?.facebookId === '911', 'món nào ra thẻ nấy');
}
// 7) caption bị cắt "Xem thêm" vẫn khớp (độ mạnh thấp hơn), lý do từ chối lấy từ thẻ
{
  const posts = [{ id: 9, gid, text: cap, postedAt: now - 5.5 * H, facebookId: '' }];
  const { result } = assignCards([card('933', '5 giờ', cap.slice(0, 40) + '… Xem thêm', 'Lý do từ chối: Bài viết bán hàng')], posts, new Set(), 'tu_choi', now);
  ok(result.get(9)?.status === 'tu_choi' && /Bài viết bán hàng/.test(result.get(9).reason) && result.get(9).link === '', 'từ chối + lý do, không có link');
}
// 8) caption quá ngắn không có mã → không đoán theo chữ
{
  const posts = [{ id: 10, gid, text: 'Pass cơ', postedAt: now - 3.5 * H, facebookId: '' }];
  const { result } = assignCards([card('944', '3 giờ', 'Pass cơ')], posts, new Set(), 'ok', now);
  ok(!result.has(10), 'caption ngắn → không khớp');
}
console.log(`v4.3 đối soát: ${n}/${n} OK`);

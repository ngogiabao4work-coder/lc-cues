'use strict';
/* Bình luận dưới bài của em mà không phải khách: người khác chào hàng, mách nước, nói chuyện, quảng cáo rác.
   App tự trả lời câu "chắc là khách", nên lọc mấy câu này trước rồi mới xét câu hỏi mua.
   w = câu đã bỏ dấu, bỏ ký hiệu. said = câu còn dấu. question = câu đang hỏi. */
const ME = '(?:minh|em|e|m|mk|tui)';
const IB = '(?:ib|inb|inbox|ibox|ibx|pm|nhan|nhan tin|lien he|lh|alo)';

const SPAM = /(?:^| )(?:giai ngan|the chap|cho vay|vay von|tien gap|cong tac vien|ctv|tuyen (?:dung|nhan vien|nguoi)|viec lam|lam them|kiem (?:tien|them)|lo de|xo so|soi cau|keo (?:bong|nha cai)|chot so (?:hom nay|dep|mb|mn|dem)|(?:nick|hack) (?:fb|facebook|zalo))(?: |$)/;
const SPAM_SAID = /(?:^| )(?:vay (?:tiền|tien|nóng|nhanh)|số đề|lô đề|cá độ)(?: |$)/u;

const SELLER = [
  new RegExp(`(?:^| )(?:ai|ae|anh em|(?:bac|ban|ong) nao|mn|moi nguoi) (?:[a-z]+ ){0,2}(?:can|muon|mua|lay|tim|thich|quan tam|nhu cau)(?: [a-z0-9]+){0,8} ${IB}(?: |$)`),
  // "em bán cho anh nha" là khách gọi người bán bằng em.
  new RegExp(`(?:^| )${ME} (?:(?:cung|dang|co|can|muon|moi) )*(?:ban|pass|bay|nhuong|ra di|thanh ly)(?! (?:cho )?(?:anh|a|minh|toi|t|chi|chu)(?: |$))(?: |$)`),
  new RegExp(`(?:^| )${ME} (?:de|de lai) (?:cay|con|bo|ngon|chuoi|em)(?: [a-z]+){0,4} \\d+(?:tr|m|k|cu)\\d*(?: |$)`),
  /(?:^| )ship (?:cod )?toan quoc(?: |$)/
];
/* Phải còn dấu: "nhà em" khác "nha em". */
const PLACE = /(?:^| )(?:(?:bên|nhà|tường|trang|qua|ghé|xưởng|ben|tuong|trang|ghe|xuong)(?: shop)?(?: của)? (?:mình|minh|em|e|m)|shop (?:mình|minh|em|e) (?:có|co|còn|đang|dang|chuyên|bán|ban|nhận|sẵn))(?: |$)/u;
/* "mình để 2tr ai lấy k": có chữ hỏi nhưng là người bán rao. */
const HAWK = new RegExp(`(?:^| )${ME} (?:de|ban|pass|bay)(?: lai)?(?: [a-z0-9]+){0,4} ai (?:lay|mua|can|chot)(?: |$)`);
const SERVICE = /^(?:(?:e|em|mình|bên \p{L}+) )?nhận (?:bọc|mở|làm|đóng|sửa|thay|in|khắc|spa|độ|vệ sinh|order|ký gửi|ship)(?: |$)/u;

const ADVICE = [
  new RegExp(`(?:^| )(?:${IB}|hoi)(?: (?:gia|tin|thang|cho|voi)){0,2} (?:chu (?:bai|top|tus|post|shop|thot)|shop|nguoi ban)(?: [a-z]+){0,3}(?: (?:di|ban|b|ong|bac|ae))+$`),
  /^(?:mua|lay)(?: (?:le|lien|luon|nhanh))* di(?: |$)/,
  /^chot (?:(?:le|lien|luon|nhanh) )*(?:di (?:ong|ba|ae|anh em|mn)|ke?o het)(?: |$)/,
  /^(?:van )?con (?:nha|nhe|do|day|ne)(?! (?:shop|sop|ad))(?: |$)/
];
const FRIENDS = /(?:^| )(?:mày|tao|hóng|giải (?:đấu|đánh|này|nào|hôm|ở))(?: |$)/u;
/* Khen, chê, khách cũ kể chuyện: dễ dính chữ "mua", "ship", "chốt", "giá". */
const CHAT = /^(?:mua (?:roi|cua)|da (?:mua|nhan|chot)|ship (?:nhanh|le)|chot don|con (?:tre|nhieu|du)|gia (?:tot|re|dep|cao|hop ly|ok|on|mem|chat)|\d+ diem)(?: |$)/;
const STORY = /^(?:(?:hom|bua|dot|thang|nam) (?:truoc|qua|no|roi|ngoai)|moi)(?: [a-z]+){0,4} (?:lay|mua|chot|nhan)(?: |$)(?!.*(?:chua|khong|shop))/;
const THANKS = /(?:^| )(?:xin (?:phep|loi|via)|(?:da|moi|nhan) (?:nhan )?duoc (?:hang|cay)|giao (?:dung|nhanh)|ung (?:lam|qua))(?: |$)/;
const PRAISE = /^gi[aá] ngon(?: |$)/u;
const PRICY = /(?:^| )(?:mắc|đắt|cao|chát|rẻ|mac|dat|chat|re) (?:quá|thế|ghê|vãi|vl|qua|the|ghe|vai)(?: |$)/u;
const HAGGLE = /(?:^| )(?:fix|bot|giam|lay|chot|de|ib|inb|inbox)(?: |$)/;

const some = (list, s) => list.some(r => r.test(s));
function notBuyer(w, said, question) {
  if (SPAM.test(w) || SPAM_SAID.test(said) || HAWK.test(w)) return true;
  if (FRIENDS.test(said) && !/giá|gia/.test(said)) return true;
  if (question) return false;
  return CHAT.test(w) || STORY.test(w) || THANKS.test(w) || PLACE.test(said) || PRAISE.test(said) || some(SELLER, w) || SERVICE.test(said) || some(ADVICE, w) || PRICY.test(said) && !HAGGLE.test(w);
}
module.exports = { notBuyer };

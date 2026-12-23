'use strict';
/* Bình luận dưới bài của em mà không phải khách. w = câu đã qua fold() trong buyer-reply.js.
   Trả về 'sale' (rao bán, mách nước, quảng cáo rác), 'chat' (khen, chê, kể chuyện),
   'friend' (nói chuyện với nhau) hay ''.
   Chỉ là lời ngờ: câu có dấu hiệu muốn mua thì readComment vẫn giữ lại, không bỏ. */
const ME = '(?:minh|em|e|m|mk|tui)';
const IB = '(?:ib|inb|inbox|ibox|ibx|pm|nhan|nhan tin|lien he|lh|alo)';

const SALE = [
  /(?:^| )(?:giair? ngan|the chap|cho vay|vay von|vay (?:tien|nong) nhanh|tien gap|cong tac vien|ctv|tuyen (?:dung|nhan vien|nguoi)|viec lam|lam them (?:online|tai nha)|kiem (?:tien|them thu nhap)|lo de|xo so|soi cau|keo (?:bong|nha cai)|chot so (?:hom nay|dep|mb|mn|dem)|(?:nick|hack) (?:fb|facebook|zalo))(?: |$)/,
  /(?:^| )xin (?:follow|fl|tuong tac|slot|gach|via)(?: |$)/,
  // "mình để 2tr ai lấy k": có chữ hỏi nhưng là người bán rao.
  new RegExp(`(?:^| )${ME} (?:de|ban|pass|bay)(?: lai)?(?: [a-z0-9]+){0,4} ai (?:lay|mua|can|chot)(?: |$)`)
];
const FRIEND = /(?:^| )(?:mayy|tao|giair (?:dau|danh|nay|nao|hom|o))(?: |$)/;
/* Người bán và người mách nước hay nói câu kể. Đang hỏi thì thôi. */
const TELL = [
  new RegExp(`(?:^| )(?:ai|ae|anh em|(?:bac|b|ban|ong) nao|mn|moi nguoi) (?:[a-z]+ ){0,2}(?:can|muon|mua|lay|tim|thich|quan tam|nhu cau)(?: [a-z0-9]+){0,8} ${IB}(?: |$)`),
  // "em bán cho anh nha" là khách gọi người bán bằng em.
  new RegExp(`(?:^| )${ME} (?:(?:cung|dang|co|can|muon|moi) )*(?:ban|pass|bay|nhuong|ra di|thanh ly)(?! (?:cho )?(?:anh|a|minh|toi|t|chi|chu)(?: |$))(?: |$)`),
  new RegExp(`(?:^| )${ME} (?:de|de lai) (?:cay|con|bo|ngon|chuoi|em)(?: [a-z]+){0,4} \\d+(?:tr|m|k|cu)\\d*(?: |$)`),
  /(?:^| )ship (?:cod )?toan quoc(?: |$)/, /^con nhieuf? (?:mau|cay|ngon|hang|con)(?: |$)/,
  new RegExp(`(?:^| )(?:(?:ben|tuong|trang|qua|ghe|xuong)(?: (?:shop|nhaf))?(?: cua)? ${ME}|(?:shop|nhaf) ${ME} (?:co|con|dang|chuyen|ban|nhann|san|nhieuf?))(?: |$)`),
  new RegExp(`^(?:(?:e|em|minh|ben [a-z]+) )?nhann (?:boc|mo|lam|dong|sua|thay|in|khac|spa|do|ve sinh|order|ky gui|ship)(?: |$)`),
  new RegExp(`(?:^| )(?:${IB}|hoi)(?: (?:gia|tin|thang|cho|voi)){0,2} (?:chu (?:bai|top|tus|post|shop|thot)|shop|nguoi ban)(?! roi)(?: [a-z]+){0,3}(?: (?:di|b|ong|bac|ae))+$`),
  /^(?:(?:anh|b|ong|ba|bac|chu) )?(?:mua|lay)(?: (?:cay|con) (?:nay|do))?(?: (?:le|lien|luon|nhanh))* di(?: |$)/,
  /^chot (?:(?:le|lien|luon|nhanh) )*(?:di (?:ong|ba|ae|anh em|mn)|ke?o het)(?: |$)/,
  /^(?:van )?con (?:nha|nhe|do|day|ne)(?! (?:shop|sop|ad))(?: |$)/, /^vang (?:van )?con(?: (?:a|nha|nhe|b|hang))*$/
];
/* Dễ dính chữ "mua", "ship", "chốt", "giá". */
const CHAT = [
  /^(?:mua (?:roi|cua)|da (?:mua|nhann|chot)|ship (?:nhanh|le)|chot don|con (?:tre|nhieuf?|du)|gia (?:tot|re|dep|cao|hop ly|ok|on|mem|chat)|\d+ diem)(?: |$)/,
  /^gia ngon(?: |$)/, /(?:^| )(?:mac|cao|chat|re) (?:wa|qua|the|ghe|vai|vl)(?: |$)/, /(?:^| )hongg(?: |$)/,
  /^(?:(?:hom|bua|dot|thang|nam) (?:truoc|qua|no|roi|ngoai)|moi)(?: [a-z]+){0,4} (?:lay|mua|chot|nhann)(?: |$)(?!.*(?:chua|khong|shop))/,
  /(?:^| )(?:xin (?:phep|loi)|(?:da|moi|nhann) (?:nhann )?duoc (?:hang|cay)|giao (?:dung|nhanh)|ung (?:lam|wa|qua))(?: |$)/
];
const some = (list, w) => list.some(r => r.test(w));
const notBuyer = (w, question) => FRIEND.test(w) ? 'friend' : some(SALE, w) || !question && some(TELL, w) ? 'sale' : !question && some(CHAT, w) ? 'chat' : '';
module.exports = { notBuyer };

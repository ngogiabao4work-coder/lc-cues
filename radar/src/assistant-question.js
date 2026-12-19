'use strict';

const {day} = require('./item-insights');
const {period} = require('./dashboard');
const {DAY, fold, invalid} = require('./needs-match');

const dateOffset = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0,10);
const words = text => text.replace(/\s+/g,' ').trim();
const clarify = note => ({kind:'clarify', note});

function calendar(term, now) {
  const today = day(now);
  const standard = {'hom nay':'today','hom qua':'yesterday','thang nay':'month','thang truoc':'lastMonth'};
  if (standard[term]) return period(new URLSearchParams({period:standard[term]}),now);
  let from, to = today;
  if (term==='nam nay') {
    from = today.slice(0,4)+'-01-01';
  } else if (term.startsWith('tuan ')) {
    const monday = dateOffset(today, -(new Date(now).getDay()+6)%7);
    from = term==='tuan nay' ? monday : dateOffset(monday,-7);
    if (term==='tuan truoc') to = dateOffset(monday,-1);
  } else if (term.startsWith('thang ')) {
    const [,month,year] = term.split(/[ /-]/);
    if (Number(month)<1 || Number(month)>12) return null;
    from = (year || today.slice(0,4))+'-'+month.padStart(2,'0')+'-01';
    const end = new Date(Date.UTC(Number(from.slice(0,4)), Number(month), 0)).toISOString().slice(0,10);
    if (end<to) to = end;
  } else {
    const n = parseInt(term,10);
    if (n<1 || n>366) return null;
    from = dateOffset(today,1-n);
  }
  if (from>to || from<'2000-01-01') return null;
  return period(new URLSearchParams({period:'custom', from, to}),now);
}

const dates = /\b(?:hom nay|hom qua|nam nay|(?:tuan|thang) (?:nay|truoc)|thang \d{1,2}(?:[ /-]\d{4})?|\d+ ngay (?:qua|gan day|vua qua|gan nhat))\b/g;
const fillers = /\b(?:cho (?:toi|minh|anh|em)|xem|giup|toi|minh|shop|cua hang|bay gio|hien tai|hien|tong cong|tat ca|tong|danh sach|liet ke|bao nhieu|may|nhung|cac|trong|cua|nay|la|nao|gi|vay|voi|nhe|nha|a|khong|duoc|da|dang|co|con|bao lau)\b/g;

const finance = [
  ['pending', /\bcod\b/],
  ['owed', /\b(?:no chu|phai tra chu|con tra chu|can tra chu)\b/],
  ['paidOwner', /\bda tra chu\b/],
  ['deposit', /\bcoc\b/],
  ['expense', /\bchi phi\b/],
  ['capital', /\b(?:von ton|ton von|von trong kho|von nam trong kho|von ton kho)\b/],
  ['shipping', /\bdang giao\b/],
  ['delivered', /\bda giao\b/],
  ['returned', /\b(?:hoan hang|don hoan|don huy|da huy|da hoan)\b/],
  ['unknown', /\bchua doi chieu\b/],
  ['received', /\b(?:thuc thu|da thu|thu ve|da nhan|nhan duoc|thu duoc)\b/]
];

const profit = /\b(?:lai|loi|loi nhuan|sinh loi)\b/;
const revenue = /\b(?:doanh so|doanh thu|ban duoc|da ban|gia chot|chot duoc|bao nhieu don|may don|so don)\b/;
const buyers = /\b(?:(?:khach|ai|nguoi) .*\b(?:hoi|tim|can mua)|luot hoi|duoc hoi|nhu cau|hoi mua)\b/;
const offers = /\b(?:rao|thi truong|bai ban|gia thap|gia re)\b/;
const stock = /\b(?:ton|kho|con hang|con bao nhieu cay|con may cay|giu von|nam lau)\b/;

// Chỉ bỏ những từ thuộc câu hỏi đã nhận diện. Giữ lại tên mẫu và mã
// để một bộ lọc lạ không biến thành kết quả cho toàn cửa hàng.
function subject(text, stop, query) {
  const term = words(text.replace(/\bbao nhieu\b/g,' ').replace(stop,' ').replace(fillers,' '));
  if (term.length>72 || term.split(' ').length>5 || /[^a-z0-9 -]/.test(term))
    return clarify('Thử hỏi với một hãng, mẫu hoặc mã kho, ví dụ “Ai hỏi mã 014?”.');
  return {...query,term};
}

function parse({question, offset=0}, now) {
  if (typeof question!=='string' || !question.trim() || question.length>240)
    invalid('Nhập câu hỏi từ 1 đến 240 ký tự.');
  if (!Number.isSafeInteger(offset) || offset<0) invalid('Trang kết quả không hợp lệ.');
  let text = words(fold(question).replace(/[?,.!:]/g,' ')
    .replace(/\b(?:cho (?:toi|minh|anh|em) (?:xem|biet)|hay cho biet|lam on|vui long)\b/g,' ')
    .replace(/\b(thang|tuan) (?:roi|vua roi|vua qua)\b/g,'$1 truoc')
    .replace(/\bthang (\d{1,2}) nam (\d{4})\b/g,'thang $1/$2')
    .replace(/\btrong (\d+) ngay(?! (?:qua|gan|vua))\b/g,'$1 ngay qua'));
  if (/\b(?:xoa|cap nhat|chuyen tien|(?<!ky )gui|nhan tin|dang bai|du bao|du doan|so sanh|thang sau|ngay mai|quy|nam ngoai|gia von|lai rong|lai suat|bien lai|ty suat|trung binh)\b/.test(text))
    return clarify('Radar chỉ tra cứu số liệu đã ghi. Có thể hỏi doanh số, lãi gộp, tồn kho, khách, giao dịch hoặc giá rao.');
  const order = text.match(/^(?:xem |mo |chi tiet |tinh trang )?don(?: hang)? (?:so )?#?(\d{1,12})(?: (?:the nao|ra sao|da thu chua|con thu bao nhieu))?$/);
  if (order) return {kind:'order',id:Number(order[1])};
  if (/\b(?:cay|mau|hang|ma|mon|don) nay\b/.test(text))
    return clarify('Ghi rõ tên, mã kho hoặc số đơn cần tra cứu, ví dụ “Đơn #12”.');
  text = text.replace(/#(?=\d)/g,'');
  const times = text.match(dates) || [];
  if (times.length>1 || /\b(?:va|hay|hoac)\b/.test(text))
    return clarify('Hãy hỏi từng chỉ số trong một khoảng thời gian để đối chiếu đúng giao dịch.');
  const range = times.length ? calendar(times[0],now) : null;
  text = words(text.replace(dates,' '));
  if ((times.length && !range) || /\b(?:hom|tuan|thang|nam 20\d\d|ngay \d+)\b/.test(text))
    return clarify('Thử ghi “hôm nay”, “tuần này”, “tháng trước”, “tháng 10/2025” hoặc “30 ngày qua”.');
  if ((profit.test(text) || revenue.test(text)) && /\b(?:20\d{2}|\d+ ngay)\b/.test(text))
    return clarify('Ghi rõ kỳ bán, ví dụ “30 ngày qua” hoặc “tháng 10/2025”.');
  const query = {range,offset};
  const amounts = finance.filter(([,pattern])=>pattern.test(text));
  if (amounts.length) {
    if (range) return clarify('Sổ dòng tiền ở đây cho biết số hiện tại. Để xem theo ngày bán, thử hỏi “Doanh thu tháng này?”.');
    const [filter, pattern] = amounts[0];
    if (/\b(?:chua|khong)(?: co| dat| giu| tra tien)? coc\b/.test(text) ||
        (filter==='pending' && /\b(?:da ve|ve roi|da chuyen|da nhan|da thu|ve chua)\b/.test(text)))
      return clarify('Sổ hiện lọc được cọc đang giữ và COD còn chờ thu. Hãy chọn một trong hai khoản này.');
    const rest = text.replace(pattern,' ').replace(fillers,' ')
      .replace(/\b(?:tien|so|don|hang|ky gui|van chuyen|cho|ve|can|phai|chua|thu|nhan|cong|ben|tra|giu|kho|du|tong|no)\b/g,' ');
    if (amounts.length>1 || words(rest) || (filter==='pending' && /\b(?:da nhan|da thu)\b/.test(text)))
      return clarify('Hãy hỏi riêng một khoản trong sổ, ví dụ “COD còn chờ thu bao nhiêu?” hoặc “Còn nợ chủ bao nhiêu?”.');
    return {kind:'finance',filter};
  }
  if (/\b(?:cho thu|con thu|chua thu|no|con lai)\b/.test(text))
    return clarify('Bạn muốn xem COD chờ thu, đơn chưa đối chiếu hay tiền còn nợ chủ ký gửi?');
  if (buyers.test(text)) {
    const searching = /\b(?:tim|nhu cau|can mua)\b/.test(text);
    const rank = /\b(?:nhieu nhat|nhieu khach|nhieu nguoi|hoi nhieu|tim nhieu)\b/.test(text);
    return subject(text,/\b(?:khach hang|khach|ai|nguoi|hoi|luot|muon|can|tim|mua|nhu cau|ve|ma|cay|mon|mau|hang|nhieu|nhat|so|gia|tung|quan tam|nhan)\b/g,
      {...query,kind:'buyers',searching,rank});
  }
  if (offers.test(text)) {
    const low = /\b(?:thap|re)\b/.test(text);
    const parsed = subject(text,/\b(?:thi truong|rao|bai|ban|muc|gia|mau|cay|hang|trung vi|thap|re|tien|tim|hon)\b/g,
      {...query,kind:'offers',low});
    if (!low && !parsed.term) return clarify('Ghi rõ mẫu cần xem giá rao, ví dụ “Mezz EC9 đang rao bao nhiêu?”.');
    if (range && range.days>30) return clarify('Chọn tối đa 30 ngày để xem các bài rao còn hiệu lực.');
    return parsed;
  }
  if (stock.test(text)) {
    if (range && range.from!==day(now)) return clarify('Kho phản ánh tình trạng hiện tại. Thử hỏi “Cây nào tồn trên 30 ngày?”.');
    text = text.replace(/>=\s*/g,' tu ').replace(/>\s*/g,' tren ').replace(/<\s*/g,' duoi ')
      .replace(/\b(\d+) ngay tro len\b/,'tu $1 ngay');
    const threshold = text.match(/\b(hon|tren|qua|tu|it nhat|duoi) (\d{1,5}) ngay\b/);
    if (threshold) text = text.replace(threshold[0],' ');
    const group = text.includes('ky gui') ? 'kg' : text.includes('hang nha') ? 'own' : '';
    const byAge = !!threshold || /\b(?:lau|ngay|tuoi|cu nhat|giu von)\b/.test(text);
    return subject(text,/\b(?:hang nha|ky gui|ton|kho|hang|cay|san pham|mon|mau|ma|bao lau|lau|nhat|ngay|tuoi|cu|nam|giu von|tien|so|nhap|chua ban)\b/g,
      {...query,kind:'stock',byAge,group,operator:threshold?.[1],days:Number(threshold?.[2]||0)});
  }
  if (profit.test(text) || revenue.test(text)) {
    if (/\bky gui\b/.test(text)) return clarify('Chỉ có số bán và lãi theo hãng cho hàng nhà. Có thể hỏi “Còn nợ chủ ký gửi bao nhiêu?”.');
    const gross = profit.test(text);
    let rank;
    if (/\b(?:hang nao|theo hang|thuong hieu|hang gi)\b/.test(text)) rank = 'brand';
    else if (/\b(?:mau nao|theo mau)\b/.test(text)) rank = 'model';
    else if (/\b(?:cay|mon|don) nao\b/.test(text)) rank = 'item';
    return subject(text,/\b(?:loi nhuan|loi|sinh|lai|gop|doanh so|doanh thu|gia chot|thuong hieu|tien|theo|hang nha|hang|nhieu|cao|tot|nhat|ban|chot|don|cay|mon|so|mau|ma|ve|mang|kiem|dat|dem)\b/g,
      {...query,kind:'sales',gross,rank});
  }
  return clarify('Chọn một câu mẫu hoặc hỏi về lãi gộp, doanh thu, ngày tồn, khách hỏi mua, COD hay giá rao.');
}

module.exports = {parse};

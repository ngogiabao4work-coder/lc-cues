'use strict';
const demoPhone = '09' + '0'.repeat(8);
// Chạy: node test/test-core.js
const C = require('../src/core');
const dict = C.compileTaxonomy(require('../src/taxonomy.default.json'));
let pass = 0, fail = 0;
function eq(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++;
  else { fail++; console.log('✗', name, '\n   got :', JSON.stringify(got), '\n   want:', JSON.stringify(want)); }
}

// [nội dung, số ảnh, ý định mong muốn]
const S = [
  ['Cần mua ngọn Peri P20 tầm 2tr', 0, 'MUA'],
  ['Pass cây Predator P3 giá 8tr', 4, 'BAN'],
  ['Cần tìm chuôi Mezz EC9, ngân sách 5tr', 0, 'MUA'],
  ['Thanh lý chuôi Jacoby 3tr5 tại HCM', 3, 'BAN'],
  ['Nên mua ngọn carbon hay ngọn gỗ?', 0, 'HOI_DAP'],
  ['Ai bán ngọn Revo 12.4 radial không ạ, inbox em', 0, 'MUA'],
  ['Có ai pass lại ngọn JF2 không anh em', 0, 'MUA'],
  ['Cần pass ngọn Revo 12.9 uniloc\n• Hãng: Predator\n• Ren: Uniloc\n💰 Giá: 9.XXX.XXX đ\n📩 Anh em quan tâm inbox Long\nLong Bá · Mua · Bán · Ký gửi gậy billiards 🎱', 5, 'BAN'],
  ['Bán chuôi Peri PS04 keng, giao lưu anh em, giá 4tr', 6, 'BAN'],
  ['Chuyên thu mua gậy cũ giá cao tận nơi HCM', 1, 'SKIP'],
  ['Nhận thu mua cơ bida cũ mới mọi loại', 0, 'SKIP'],
  ['Thu mua ngọn Cynergy 12.5 radial, ae nào có báo em', 0, 'MUA'],
  ['Các bạn cho mình hỏi Peri với Mezz cái nào hay hơn?', 0, 'HOI_DAP'],
  ['Hội mua bán gậy: anh em nào có ngọn How ZR để lại em', 0, 'MUA'],
  ['Ra đi em phá BK3 tay sport, fix nhẹ cho ae thiện chí', 3, 'BAN'],
  ['Dư dùng để lại bao Predator Urban 2x4 mềm 1tr5', 2, 'BAN'],
  ['Em cần săn 1 cây nhảy Peri PBH, tầm 3tr đổ lại', 0, 'MUA'],
  ['can tim ngon peri radial tam 2tr', 0, 'MUA'],
  ['can ban ngon predator 314 gia 5tr', 3, 'BAN'],
  ['pass ngon revo 12.4 radial 8tr', 4, 'BAN'],
  ['Cơ này real hay fake vậy ae?', 2, 'HOI_DAP'],
  ['Hôm nay đánh vui quá anh em ơi', 3, 'KHAC'],
  ['Ngọn Mezz WX700 99%\n- Ren: radial\n- Tẩy: zan\nGiá: 6tr', 4, 'BAN'],
  ['Cần 1 ngọn radial gỗ, budget 2tr, khu vực Bình Dương', 0, 'MUA'],
  ['Lên đời nên bán lại cây Cuetec Cynergy 12.5, giá 7tr2', 5, 'BAN'],
  ['Ai còn chuôi Peri VK02 không ạ', 0, 'MUA'],
  ['Xả kho phụ kiện tẩy, phíp giá rẻ', 6, 'OFF'],
  ['Tư vấn giúp em gậy cho người mới tập với ạ', 0, 'HOI_DAP'],
  ['Đã bán – cảm ơn ae. Pass ngọn P20s', 3, 'BAN'],
  // ---- mẫu lấy từ dữ liệu thật 05/11 ----
  ['Revo 12.4 uniloc lướt\nTình trạng : kh cấn xước tẩy Vic rất là đẹp và bao zin hết cho anh em\nGiá : inbox em ạ\nGdtt tphcm hoặc ship toàn quốc', 2, 'BAN'],
  ['Bao BF 3x5 lướt\nTình trạng : đẹp keng ko rách 99% !\nGiá : 1mx ( x tiểu học)\nLh em : ' + demoPhone, 2, 'BAN'],
  ['Cần bay pre V radial', 1, 'BAN'],
  ['Em cần bay kpro có sổ\n4m2 tại hà nội ạ', 0, 'BAN'],
  ['Vỡ mâm cần bay\nAspire 1-9 + ngọn jf24 tẩy vic\n5mx\nib thương lượng\ngdtt hcm', 1, 'BAN'],
  ['Dư ngọn P20 lướt\nHơi lăn tăn xíu nhẹ 900k\nGdtt HN or Cod', 1, 'BAN'],
  ['Em có dư vài bao ở đây nhiều tầm giá ae có qtam ib em nhé', 3, 'BAN'],
  ['Vài mẫu peri tầm trung sẵn hcm\nPeri PB-01 6mx\nPeri PSO5 5mx\nPeri PS01 4m2', 4, 'BAN'],
  ['Nay lên tạm ít hàng cho ae lựa nhé\nChi tiết ib e gửi ạ', 5, 'BAN'],
  ['Ae nhặt gì đi nào', 5, 'BAN'],
  ['Peri SA-02\nLướt đẹp 98% ngọn thẳng\n3tr7 mời các thợ mút\nGdtt HN or Cod', 3, 'BAN'],
  ['tìm peri st01 nổ luôn zá mong ad duỵet ạ', 0, 'MUA'],
  ['kiếm svb', 0, 'MUA'],
  ['4m đổ lại e cần tìm gậy,how m6 càng tốt ạ quăng ảnh + báo giá e tự tìm tới', 0, 'MUA'],
  ['1M quay đầu tìm ngọn mộc nát như cháo chó cũng được, miễn là đanh khoẻ, ren radial', 0, 'MUA'],
  ['tc 1m2 đổ xuống tìm nhảy 2 hoặc 3 khúc carbon ạ', 0, 'MUA'],
  ['Throne 3-1 vs Universal lf04\nCho em hỏi ngu tí thì giữa hai chui này thì cái nào oke hơn', 0, 'HOI_DAP'],
  ['Có shop nào Hà Nội sẵn New Cuetec gen 1 không ạ?', 0, 'HOI_DAP'],
  ['Hà Nội cần địa chỉ thay tẩy Zan uy tín - có bàn test', 0, 'OFF'],
  // ---- v1.2: mẫu lấy từ data thật 05/11 chiều ----
  ['Anh em nào còn tìm propel in bóc em liền / ' + demoPhone, 1, 'BAN'],
  ['qua thấy ae nào tìm vk01 nhỉ / Peri vk01 tay da hươu 5mx gdtt hn ạ', 1, 'BAN'],
  ['bộ nắn cơ bida / ae ai có nhu cầu liên hệ hoặc ib / ' + demoPhone, 3, 'OFF'],
  ['GIẢI 9BI XẾP CAO – HẠNG HI / 85K / SLOT / 15H30 CHIỀU THỨ 5', 1, 'OFF'],
  ['𝐆𝐢𝐚̉𝐢 𝟗𝐁𝐢 𝐇𝐚̣𝐧𝐠 𝐇-𝐈 còn slot cho anh em', 1, 'OFF'],
  ['THANH LÝ BÀN POOL MẪU TẠI SHOWROOM', 5, 'OFF'],
  ['Còn ít Ngọc Mỹ xả nốt cho hết 270/c', 1, 'OFF'],
  ['Em Cần Thu Mua Gậy Bi-a Lướt Của AE Vỡ Mâm, Bỏ Bi-a, Cần Tiền', 0, 'SKIP'],
  ['Tài chính 15-16trx có Cuetec gen 2', 3, 'MUA'],
  ['4,5 củ tìm way lc02 lướt keng ở hn', 0, 'MUA'],
  ['Mua david loki lướt hoặc lẻ chuôi. Ai có gì cmt t ib nha', 1, 'MUA'],

  ['Em cần thanh lí hết chỗ này ạ ae qtam ib em nhé', 2, 'BAN'],
  ['Fury cw4 2m tặng bao peri', 1, 'BAN'],
  ['Longoni Đờ king - mẫu cơ carom cao cấp phát triển cho cơ thủ Hà Lan', 3, 'BAN'],
  // ---- v1.3: lỗi trong file CSV 06/11 ----
  ['Pte04-p8s 12mx lên đường tìm chủ mới', 0, 'BAN'],
  ['Em Cần Nhượng Lại Cho AE Em Siêu Phẩm Này Giá Đẹp Zl0961825428 Mua Ib Em', 1, 'BAN'],
  ['svb tình trạng ngọn xấu chuôi full ppf giá:7củ5', 1, 'BAN'],
  ['Wolf quốc dân cho ae tập luyện\nWolf GD\nTình trạng khoảng 95%\nCòn đủ bịt rennn\nGiá ibbb kvuc hcm', 1, 'BAN'],
  ['Chưa bao giờ hàng hiệu rẻ như bây giờ. Chuôi Mezz. Ngọn Cyn. Combo chỉ tầm 15\n*Chuôi Avant lướt. 1 vài chấm pu liti. Tay chit quấn lại. \n*Ngọn Cyn V1. Mất logo. K cấn mẻ. Tẩy Zan mới thay. Còn rất dầy. \nRen United. \n#Zá cả combo tầm 15\n. Có lẻ\n#TRẢ GIÁ LÀ MUA ĐƯỢC. \ngiá niêm yết chỉ mang tính chất tham khảo\nNhận Spa chuôi \nThay tẩy. Phíp', 3, 'BAN'],
  ['Em cần tim 1 bàn hãng nào cũng được giá tầm 15t đến 20t bao lắp đặt, ace nào có ib em ạ', 0, 'OFF'],
  ['Em tìm bàn pass lại mua về để tập luyện lỗ nhỏ tí, ae có cm đây em ib nhé!', 0, 'OFF'],
  ['Tiếp tục Tìm cần spin\nSun-kisu bx ax\nAnh em nào ko dùng ib em lấy Hay bộ cần\n20-40tr', 0, 'OFF'],
  ['em kiếm chỗ đổi ren từ rad qua 3/8/11 giá mềm kv hcm ạ', 0, 'OFF'],
  ['tìm chỗ thay tay da kv hcm ạ', 0, 'OFF'],
  ['tìm nguồn sỉ cái này lấy 50-100 cái', 1, 'SKIP'],
  ['Dạo này ae đang chuộng Peri lại hen. Em cần 50-100 set ST01-02 , đơn vị nào có hú e nghen', 0, 'SKIP'],
  ['Tìm JF 20 21+kèm nối)đã lên da tình trạng đẹp. Giá xinh thì tinh tinh trong 1 nốt nha', 1, 'MUA'],
  ['Cần tìm phá ngon bổ rẻ tài chính 2 đồng quay đầu. Kvuc nội thành Hà Nội', 0, 'MUA'],
];
// Ca khó luật CHƯA xử lý được (để AI hoặc em sửa tay) – in ra cho biết, không tính là lỗi
const KNOWN_HARD = [
  ['Hết ngọn mời ae xả hàng, cần ôm thêm ae thấy giá ok bán e / P20 < 900', 0, 'MUA'],
  ['Tìm ae nhận đổi bù cyn qua revo chỉ nhận kv hcm', 0, 'KHAC']
];
for (const [t, img, want] of S) eq('intent: ' + t.slice(0, 40), C.classify(t, img, C.extractProduct(t, dict)).intent, want);

// Sản phẩm
const P = [
  ['Cần mua ngọn Peri P20 tầm 2tr', 'Ngọn mộc Peri P20'],
  ['Pass ngọn Revo 12.9 uniloc', 'Ngọn carbon Predator Revo 12.9'],
  ['Thanh lý chuôi Jacoby 3tr5 tại HCM', 'Chuôi Jacoby'],
  ['Cần tìm chuôi Mezz EC9', 'Chuôi Mezz EC9'],
  ['Bán phá nhảy Khỉ trắng', 'Phá nhảy'],
  ['Bán ngọn Cynergy 12.5 radial', 'Ngọn carbon Cuetec Cynergy'],
  ['Pass cây Predator P3 giá 8tr', 'Predator P3'],
  ['Bán bao Predator Urban 2x4 mềm', 'Bao Predator Urban'],
  ['Revo 12.4 uniloc lướt\nTình trạng : kh cấn xước, bao zin hết cho anh em, bao check real', 'Ngọn carbon Predator Revo 12.4'],
  ['Bao Roadline 3x5 trắng hồng số lượng kh nhiều', 'Bao Predator Roadline'],
  ['Smo 12.5 radial siêu lướt', 'SMO'],
  // v1.3 – cây sản phẩm
  ['Cần mua ngọn p20,p20s kv hcm', 'Ngọn mộc Peri P20'],
  ['kiếm svb', 'Nguyên cây Cuetec SVB'],
  ['Dưới 10m cần tìm ngọn cb ưu tiên cuetec svb', 'Ngọn carbon Cuetec SVB'],
  ['svb tình trạng ngọn xấu chuôi full ppf giá:7củ5', 'Nguyên cây Cuetec SVB'],
  ['Em tìm mezz axi R Tc 15đ quay đầu tìm mezz axi R kèm ngọn cyn kvuc tphcm', 'Chuôi Mezz AXI'],
  ['Tìm chuôi cw4 ngọn jf24', 'Chuôi Fury CW4'],
  ['cần tìm revo 12.4 hoặc ignite 12.2 radial', 'Ngọn carbon Predator Revo 12.4'],
  ['khu vực loanh quanh Vũng Tàu em kiếm pel đen v3-v4', 'Phá nhảy Cuetec Propel'],
  ['E cần tìm mua ngọn 3143 RADIAL lướt giá êm', 'Ngọn mộc Predator 314³'],
  ['Chưa bao giờ hàng hiệu rẻ như bây giờ. Chuôi Mezz. Ngọn Cyn.', 'Chuôi Mezz'],
  ['Phá tầm 2m5 con nào ngon nhất v ae ai có pass mình', 'Phá'],
  ['E cần tìm găng cuetec size M ạ', 'Phụ kiện Cuetec'],
  ['Tìm JF 20 21+kèm nối)đã lên da', 'Jflowers JF20-EBF'],
  ['5mx có tìm được ngọn cacbon ngon k ạ ( smo càng tốt ạ )', 'Ngọn carbon SMO'],
  ['Em tìm nhảy propel đỏ lướt Kv Hnoi', 'Nhảy Cuetec Propel']
];
for (const [t, want] of P) eq('product: ' + t, C.extractProduct(t, dict).name, want);

// Khu vực
const RG = [['Khu Vực Bình Dương Cần Tìm Chuôi Peri', 'HCM'], ['em tìm ngọn jF24 ( lướt ) kv hcm quận 12 gò vấp', 'HCM'], ['Pd05 giá tốt q8', 'HCM'],
  ['Em tìm phá dưới 1m5 quanh khu hà đông ạ', 'KHAC'], ['kiếm cyn radial tây mỗ hà nội', 'KHAC'], ['Tìm how m6 ngọn flash lướt gdtt hà nội', 'KHAC'],
  ['Tìm ngọn C talent gamer gdtt dnang', 'KHAC'], ['Tìm svb red hcm', 'HCM'], ['kiếm svb', ''], ['Bao Predator ship toàn quốc', '']];
for (const [t, want] of RG) eq('region: ' + t.slice(0, 30), C.extractRegion(t), want);
eq('region from group name', C.extractRegion('Tìm ngọn m10', 'Bida Đà Nẵng - Giao lưu'), 'KHAC');

// Người đăng
eq('anon 1', C.isAnonName('DynamicLion1827'), true);
eq('anon 2', C.isAnonName('Anh_trai_say_bye8156'), true);
eq('anon real name', C.isAnonName('Trần Trọng Lương'), false);
eq('author = first line', C.cleanAuthor('Phá tầm 2m5 con nào ngon nhất v ae ai có pass mình', 'Phá tầm 2m5 con nào ngon nhất v ae ai có pass mình'), '');
eq('author = group', C.cleanAuthor('Mezz & Exceed Cues Fans Vietnam', 'em tìm ex pro'), '');
eq('author = group 2', C.cleanAuthor('Cuetec Vietnam', 'Cyn uniloc'), '');
eq('author ok', C.cleanAuthor('Long Nguyen', 'Tài chính 1m cần mua lẻ chuôi'), 'Long Nguyen');

// Chốt chặn sau AI (v1.5) – các lỗi AI thật trên dữ liệu 05–09/11
const AG = [
  ['Chuôi sport 2 cần trande qua chuôi sp2 bù trừ thương lượng', 'MUA', 'KHAC'],
  ['Phá nhảy hornet tìm kèo gl qua phá bk3', 'MUA', 'KHAC'],
  ['rep ib tao cái nhóc', 'MUA', 'KHAC'],
  ['nhảy fury lướt giá giờ sao ae', 'MUA', 'HOI_DAP'],
  ['Xin phép ad ạ. Em có chuôi fury cw giờ pass lướt lại được bao nhiêu ạ', 'BAN', 'HOI_DAP'],
  ['Ai có gậy cần bán ib e thu mua hết ạ', 'MUA', 'SKIP'],
  ['50k/c tam giác xếp bi nhựa loại đẹp. Sỉ,lẻ mời các bác.', 'BAN', 'OFF'],
  ['Ở bninh có ai làm ren gậy k ạ', 'MUA', 'OFF'],
  ['Cần bay 2x hoặc trade ngọn. Mình ở nam sơn bắc ninh', 'MUA', 'BAN'],
  // không được sửa nhầm
  ['8m tìm svb', 'MUA', 'MUA'],
  ['Tchinh 3m nhỉnh có bác nào để lại cho e bao này ko ạ Kv hn', 'MUA', 'MUA'],
  ['Cyn Radial 8mx mỗi ngọn ae nhé GDTT HCM có nhận trade bù trừ', 'BAN', 'BAN'],
  ['P3 Biado Radial Zin + Revo 12.4 Radial Cả cây 3xm GDTT HCM có nhận trade', 'BAN', 'BAN'],
  ['fury ae 12 lướt 99% giá cả thương lượng tặng lơ TP', 'BAN', 'BAN'],
  ['12m Chưa spa , k cong vênh 99% Gdtt hn', 'BAN', 'BAN'],
  ['ai mua hornet r1 cũ ko,đã lên tẩy zan', 'BAN', 'BAN'],
  ['Tìm combo fury plus ( NT ,…) + max bạc Ai nhận trade thả ảnh cmt giúp em ạ', 'MUA', 'MUA']
];
for (const [t, ai, want] of AG) eq('chốt chặn AI: ' + t.slice(0, 40), C.aiGuard(t, { intent: ai }, C.extractProduct(t, dict)).intent, want);
eq('chữ "cơ" giờ đã nhận ra', C.aiGuard('Cơ Lip gỗ curly Giá 1.500', { intent: 'BAN' }, C.extractProduct('Cơ Lip gỗ curly Giá 1.500', dict)).intent, 'BAN');

// Gói dữ liệu Facebook (GraphQL) → link bài, kể cả bài ẩn danh không có ảnh
const fbLine1 = JSON.stringify({ data: { node: { group_feed: { edges: [{ node: { __typename: 'Story', id: 'UzpfS', post_id: '1157136320605413',
  url: 'https://www.facebook.com/groups/326742830311437/posts/1157136320605413/',
  comet_sections: { content: { story: { message: { text: 'tìm nguồn sỉ cái này lấy 50-100 cái' } } },
    context_layout: { story: { comet_sections: { metadata: [{ story: { creation_time: 1793900000 } }] } } } },
  actors: [{ __typename: 'User', id: '100012345678901', name: 'Huỳnh Hoàn' }] } }] } } } });
const fbLine2 = JSON.stringify({ label: 'x', data: { node: { __typename: 'Story', post_id: '29074616622134955',
  comet_sections: { content: { story: { message: { text: 'Cần tìm ngọn cus carbon' } } } },
  to: { __typename: 'Group', id: '27545931771670122' }, actors: [{ __typename: 'GroupAnonAuthorProfile', id: 'x', name: 'DynamicLion1827' }] } } });
const st = C.parseFbPayload('for (;;);' + fbLine1 + '\r\n' + fbLine2);
eq('gql 2 stories', st.length, 2);
eq('gql link', st[0] && st[0].url, 'https://www.facebook.com/groups/326742830311437/posts/1157136320605413/');
eq('gql author', st[0] && [st[0].author, st[0].authorId, st[0].createdAt], ['Huỳnh Hoàn', '100012345678901', 1793900000000]);
eq('gql anon no url', st[1] && [st[1].postId, st[1].groupId, st[1].anon, st[1].url], ['29074616622134955', '27545931771670122', true, '']);
const html = '<html><script type="application/json" data-sjs>' + fbLine2 + '</script></html>';
eq('gql from html', C.parseFbPayload(html).map(x => x.postId), ['29074616622134955']);
const idx = new C.StoryIndex(); idx.add(st);
eq('match exact', idx.match('Cần tìm ngọn cus carbon').postId, '29074616622134955');
eq('match emoji/space', idx.match('tìm nguồn sỉ  cái này lấy 50-100 cái 🙏').postId, '1157136320605413');
eq('no match', idx.match('Bán ngọn Revo 12.4 giá tốt'), null);
eq('search link', C.searchLink('123', 'Tìm ngọn C talent gamer gdtt dnang ok ạ nhé'), 'https://www.facebook.com/groups/123/search/?q=T%C3%ACm%20ng%E1%BB%8Dn%20C%20talent%20gamer%20gdtt%20dnang');

// Giá
eq('price 2tr5', C.extractPrice('giá 2tr5').value, 2500000);
eq('price 2m5', C.extractPrice('2m5 ae').value, 2500000);
eq('price 7 triệu', C.extractPrice('7 triệu').value, 7000000);
eq('price 12.000.000', C.extractPrice('12.000.000đ').value, 12000000);
eq('price 850k', C.extractPrice('850k').value, 850000);
eq('price masked', C.extractPrice('9.XXX.XXX').value, null);
eq('price 2tr hơn', C.extractPrice('2tr hơn').value, null);
eq('size 2x4 is not price', C.extractPrice('bao 2x4 mềm').value, null);

// Link
eq('photo set=gm', C.postIdFromHref('https://www.facebook.com/photo/?fbid=123&set=gm.987654321012'), { postId: '987654321012', how: 'anh' });
eq('posts link', C.postIdFromHref('https://www.facebook.com/groups/1212433595826744/posts/24601234567890/?__cft__[0]=x').postId, '24601234567890');
eq('group id', C.groupIdFromHref('https://www.facebook.com/groups/547106681258312/'), '547106681258312');
eq('group id feed ignored', C.groupIdFromHref('https://www.facebook.com/groups/feed/'), null);

// Gộp trùng
const a = 'Pass ngọn Revo 12.9 uniloc ít nhám, giá 9tr, inbox Long nha anh em';
const b = 'Cần pass ngọn Revo 12.9 uniloc ít nhám giá 9tr inbox Long nha ae';
const c = 'Pass ngọn Peri P20s pilot tẩy zan, giá 3tr, inbox Long nha anh em';
eq('similar same post ≥0.3', C.similarity(a, b) >= 0.3, true);
eq('different post <0.5', C.similarity(a, c) < 0.5, true);

// Thời gian
const now = new Date(2026, 10, 5, 3, 0).getTime();
eq('2 giờ', C.parseRelTime('2 giờ', now), now - 2 * 3600e3);
eq('Hôm qua', C.parseRelTime('Hôm qua lúc 21:00', now), now - 86400e3);
eq('3 ngày', C.parseRelTime('3 ngày', now), now - 3 * 86400e3);

for (const [t, i, w] of KNOWN_HARD) console.log('· ca khó:', t.slice(0, 50), '→ luật:', C.classify(t, i, C.extractProduct(t, dict)).intent, '| đúng là:', w);
console.log(`\n${pass} đúng / ${fail} sai`);
const intentOk = S.filter(([t, i, w]) => C.classify(t, i, C.extractProduct(t, dict)).intent === w).length;
console.log(`Phân loại mẫu: ${intentOk}/${S.length} = ${Math.round(intentOk / S.length * 100)}%`);
process.exitCode = fail ? 1 : 0;

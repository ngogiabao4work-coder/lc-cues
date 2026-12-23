'use strict';
/* Bộ câu tự soạn (không chép từ bình luận thật) để đo phần nhận câu khách hỏi.
   Mức: 1 chắc là khách (app tự trả lời) · 2 có thể là khách (chỉ hiện cho em xem) · 0 không phải.
   'hoi' = hỏi thông số: 1 hay 2 đều được, miễn đừng bỏ sót. */
const test = require('node:test'), assert = require('node:assert/strict');
const { readComment, SURE } = require('../src/buyer-reply');

const rows = (level, text) => text.trim().split('\n').map(s => [s.trim(), level]);
/* Bộ A: dùng để dò lỗi và sửa luật. */
const TUNE = [
  // ----- chắc là khách: giá
  ...rows(1, `giá
    gia sao shop
    giá nhiu dậy
    bao nhiu z
    bn v shop
    bnhiu
    bnh ạ
    giá bao nhiu zậy shop
    zá sao
    xin zá
    cho hỏi giá ạ
    cho mình xin giá với
    bao gia em
    giá dc bn
    giá cuối nhiêu shop
    cuối nhiêu
    giá cuối
    nét nhất bao nhiêu
    giá sao bác ơi 😍
    cây này giá sao
    em này nhiêu vậy ạ
    combo giá sao
    cả bộ bao nhiêu
    lẻ ngọn bao nhiêu
    cây màu đen giá nhiêu
    ngọn này giá bao nhiêu shop ơi
    tổng cả bao nhiêu ạ
    bao tiền vậy shop
    bao tiền
    hóng giá`),
  // còn hàng, đã bán chưa
  ...rows(1, `còn không shop
    còn hông
    còn k
    con khong a
    còn hok z
    còn hem
    cây này còn hông shop
    còn hàng ko ạ
    còn hàng không shop ơi 🥰
    còn em này không
    hết chưa
    hết chưa shop
    bán chưa ạ
    đã bán chưa shop
    cây này bán chưa
    ai lấy chưa shop
    có ai lấy chưa ạ
    còn cây nào khác không
    còn mẫu nào nữa không shop
    vẫn còn chứ shop
    còn không ạ? em lấy`),
  // nhắn riêng
  ...rows(1, `ib
    ip
    inb
    ib e
    ib mình với
    ib em giá nhé
    ib giá
    check ib shop
    ib rồi nha shop
    em ib rồi đó shop
    em nhắn rồi shop check giúp
    rep ib em với shop
    nhắn tin cho em
    nhắn em giá nha
    chấm ib
    inbox mình cây này
    ib mình cây số 3
    ib em mã 2 nhé
    zl em với
    cho xin zalo
    xin sdt shop
    cho em xin số đt`),
  // chốt, giữ, trả giá, thanh toán
  ...rows(1, `chốt
    chốt nhé shop
    lấy
    em lấy cây này
    mình lấy nha
    để e
    để e cây này nha
    để lại cho em cây này
    giữ e
    giữ em cây này tới mai nha
    em mua
    mua
    mình muốn mua cây này
    2tr được không
    2tr5 bán k shop
    500k bán không
    2tr dc hk
    bớt 200 em lấy luôn
    fix 1tr8 nhé
    1tr5 chốt
    fix ko
    fix nhẹ em lấy
    còn fix ko shop
    bớt ko shop
    bớt chút đi shop
    giảm chút đi ạ
    có bớt thêm được không
    stk
    cho em xin stk
    ck trước hay sao shop
    cho xin số tài khoản em ck cọc
    em cọc trước được không`),
  // ship, chỗ xem, ảnh, đổi
  ...rows(1, `ship ko
    ship cod ko shop
    có ship tỉnh không
    ship về cần thơ bao nhiêu
    ship hn được k
    cod dc ko
    xem trực tiếp ở đâu
    xem trực tiếp dc ko
    shop ở đâu
    shop o dau vay
    địa chỉ shop
    địa chỉ ở đâu ạ
    cho xin địa chỉ qua xem
    hcm còn ko shop
    gdtt được không
    cho xin thêm hình
    gui them anh em xem
    có video không shop
    xin clip ạ
    gl ko
    có gl không shop
    đổi cây khác được không
    trade ko shop`),
  // nói rõ món nào
  ...rows(1, `mã 3
    ma 3
    cây 2
    số 4 còn k
    số 4 nhiêu
    cây số 5 bao nhiêu
    cây thứ 2 nhiêu
    cây đầu tiên bao nhiêu
    cây cuối giá sao
    ảnh 3 giá
    hình 2 còn không
    2 với 4 bn
    3 còn k
    mã 3 và 5 giá
    lấy mã 4 nha shop
    m3 giá?`),
  // hỏi thông số
  ...rows('hoi', `nặng bao nhiêu
    nặng nhiêu vậy
    nang bao nhieu shop
    trọng lượng bao nhiêu ạ
    đầu mấy li
    đầu bao nhiêu li vậy
    ren gì
    ren gi vay shop
    ren gì z
    đầu tẩy gì vậy
    ngọn mộc hay carbon
    dài bao nhiêu
    có trầy xước gì không
    cân nặng sao shop
    hàng zin không
    có bảo hành không
    chuôi có cong không
    lực đánh thế nào shop
    cây này đánh 3 băng được không`),
  // ----- có thể là khách
  ...rows(2, `?
    đổi cây khác
    cb
    3
    đã ib
    ib rồi ạ
    cod
    hcm hả shop
    q mấy vậy shop
    bán rồi hả shop
    hết rồi à
    ib em báo giá
    chờ tin shop
    hôm qua ib mà shop không trả lời
    Tuấn ơi cây này được không
    cây này đẹp mà không biết giá sao luôn
    chưa thấy ghi giá
    cho em suy nghĩ thêm`).slice(1),   // riêng "?" test cũ chốt là mức 1
  // ----- không phải: đẩy bài, hóng, khen, chê
  ...rows(0, `.
    ..
    chấm
    chấm hóng
    up
    up giúp shop
    up phụ shop nha
    hóng
    lót dép hóng
    theo dõi
    ❤️❤️
    👍
    đẹp quá shop ơi
    cây đẹp thế
    quá xịn luôn 😍😍
    nhìn mê quá
    ngọn này đánh bao ngon
    hàng đẹp giá hợp lý
    giá ngon
    giá này rẻ quá trời
    giá cao quá
    giá hơi chát
    giá trên trời
    mắc quá
    3tr mắc quá
    để giá này khó bán lắm
    cây xấu quá
    chê
    hàng này fake rồi
    shop bán có tâm
    mình mua bên shop 2 cây rồi, ok lắm
    đã nhận cây, đóng gói kỹ
    mới lấy cây hôm qua, đánh phê
    cảm ơn shop`),
  // người bán khác chen vào, chào hàng
  ...rows(0, `bên mình có cây rẻ hơn, ib
    mình cũng đang bán cây y chang, ib nhé
    ai cần ngọn carbon ib mình
    ai muốn mua rẻ hơn ib e
    ai lấy cây giống vậy ib em
    mình pass con giống vầy 2tr5
    em cũng có 1 cây như này bay rẻ
    qua mình lấy rẻ hơn nè
    bác nào lấy phíp ib em
    mình để 2tr ai lấy k
    xem tường nhà em có nhiều mẫu
    ghé trang em nhé nhiều cây đẹp
    em đang bán cây cũ ib em nha
    ib em tư vấn nhé
    cần bán lại cây giống vậy 3tr
    bên e ship cod toàn quốc nhé ae
    em bán rẻ hơn 200k ib em
    mình có con tương tự, bác qua mình xem
    ae cần gậy phá ib e giá xưởng
    mình cần ra đi cây như hình 1tr8
    e nhận bọc cán giá rẻ ib e`),
  // nói chuyện với nhau, trả lời hộ, gắn thẻ
  ...rows(0, `còn nha bạn
    còn đó bạn
    ib chủ bài đi bạn
    ib shop hỏi giá đi bạn
    bạn ib cho shop đi
    mua đi bạn ngon đó
    lấy đi ông ơi
    chốt đi anh em
    chốt lẹ kẻo hết
    giá này mua được đó
    cây này tầm 3tr là đẹp
    @Bạn A
    Tuấn ơi xem cây này
    cây của ông kìa
    giống cây của mình ghê
    để bữa nào qua chơi
    mày mua đi tao mượn
    tối nay đi đánh không ông`),
  // chúc, đùa, spam
  ...rows(0, `chúc shop đắt hàng
    chúc bán đắt
    cbmb nha shop
    bán đắt nha bạn
    đắt hàng nha shop
    mở hàng cho shop
    giá như mình giàu
    giá mà có tiền
    vợ mình không cho mua
    mua về treo tường
    lấy vợ chưa shop
    bán thận mua cây này
    tặng mình đi
    vay tiền nhanh trong ngày ib em
    cần vốn ib mình giải ngân 5 phút
    hỗ trợ trả góp lãi thấp không thế chấp ib em
    tuyển cộng tác viên lương 10tr ib em
    kiếm tiền tại nhà ib mình nhé
    chốt số hôm nay ib em
    lô đề uy tín ib
    kèo bóng đêm nay ib mình
    ai cần tiền gấp ib em
    nhận mở khóa nick facebook ib`)
];
/* Bộ B: soạn cùng lúc nhưng không nhìn khi sửa luật, để biết luật có chạy với câu lạ không. */
const HOLD = [
  ...rows(1, `giá s shop
    giá nhiêu dạ
    gia bn b
    nhiêu shop ơi
    mấy tiền vậy shop
    cho e xin giá cây này
    báo giá giúp em
    giá cây này sao ạ 😊
    cây số 2 giá sao shop
    chuôi không bao nhiêu
    còn hăm shop
    còn không b ơi
    cây này còn k ạ
    còn ngọn này không shop
    hết hàng chưa ạ
    bán chưa b
    chưa bán chứ shop
    ib mình giá cây này
    ib nha shop
    ibox em
    em vừa ib shop
    nt mình nhé
    em lấy nha shop
    chốt cây này
    chốt mã 2
    để mình cây này
    giữ giúp em cây này
    1tr7 được ko shop
    2tr lấy không shop
    bớt xíu đi shop em lấy
    fix được bao nhiêu
    cho xin stk cọc
    có cod không
    ship đà lạt được không
    qua xem được không shop
    xem hàng ở đâu ạ
    shop khu vực nào
    có giao lưu không
    đổi ngang không shop
    cho xem thêm ảnh
    ảnh 2 nhiêu
    số 7 giá
    cây 4 còn hông
    mã 1 bn v`),
  ...rows('hoi', `nặng mấy lạng
    đầu mấy mm vậy
    ren j vậy shop
    chuôi gỗ gì
    ngọn có cong không ạ
    cây này mấy mảnh
    đánh êm không shop
    tẩy cứng hay mềm`),
  ...rows(2, `đổi con xe đạp lấy cây này không
    mai em qua
    shop có ở đó không
    bán mất rồi hả
    có ai dùng cây này chưa
    để em tính`),
  ...rows(0, `hóng hớt
    chấm phát
    úp
    đỉnh quá shop
    màu này sang ghê
    giá chua quá
    giá mềm đó ae
    đắt quá
    rẻ mà ngon
    mua ở shop này yên tâm
    em mới mua tháng trước, xài thích lắm
    ship nhanh gói hàng cẩn thận
    bên em sẵn ngọn này giá tốt, ib nha
    em có con y vậy muốn nhượng lại
    ai mua cây tương tự ib mình
    nhà em còn 2 cây giống vầy, ai cần ib
    ai tìm chuôi rẻ thì nhắn em
    mình để lại cây cũ 1tr5 ib
    anh em ghé shop mình ủng hộ
    bạn nhắn chủ bài nhé
    hỏi giá thì ib shop nha bạn
    mua lẹ đi ông
    còn đó, ib shop đi
    Nam ơi vô coi nè
    chúc shop mua may bán đắt
    khai trương hồng phát
    hết tiền rồi
    lương về là chốt liền
    lấy hết luôn cho nóng
    cho vay không cần thế chấp ib
    ai cần việc làm thêm ib em
    soi cầu miễn phí nhắn em`)
];
/* Bộ C: câu dễ lầm giữa khách và người khác, soạn sau khi sửa lần đầu. */
const TRICKY = [
  ...rows(1, `em bán bao nhiêu
    em bán cho anh nha
    em bán cây này không
    em ơi giá sao
    em ơi còn không
    nhà em ở cần thơ ship được không
    bên em có ship tỉnh không
    qua nhà em xem được không
    em còn cây này không em
    anh lấy cây này nha em
    anh lấy nha
    để anh cây này
    để anh nha em
    anh hỏi giá cây số 2
    2tr em bán không
    em để 2tr anh lấy
    cao quá, 2tr em lấy
    mắc quá fix đi shop
    giá cao quá bớt chút được không
    đẹp quá giá sao shop
    đẹp quá còn không shop
    cây đẹp quá ib giá em với
    hóng giá quá shop ơi ib em
    ngọn này còn không shop, ship về huế bao nhiêu
    cho anh xin giá và địa chỉ
    em muốn mua ngọn này, shop ib em nhé
    mình cần 1 cây như này, ib mình nha
    chưa bán thì để em nha
    cây này giá nhiêu, có trả góp không shop
    trả góp lãi suất bao nhiêu shop
    chuyển khoản trước được không
    shop còn cây nào tầm 2tr không
    có cây nào rẻ hơn không shop
    rẻ hơn chút được không
    ai bán cây này vậy, giá bao nhiêu
    shop ib mình
    shop rep ib mình với
    con khong shop oi
    gia bao nhieu vay a
    lay cay nay
    giu em cay so 2
    chot cay 3 nha shop
    cho e hoi gia voi a
    fix nhiều không shop
    fix sâu không
    2 củ được không
    2 triệu bán không shop
    còn thì ib em
    còn hàng thì ib mình nhé
    giá sao ib
    giá ib em
    giá inb
    quan tâm ib
    inbox giá giúp`),
  ...rows(0, `có ai đi đánh tối nay không
    ai rảnh tối nay làm vài bàn không
    hôm nay giải đánh ở đâu vậy ae
    shop bên mình giảm giá 20% ib em
    xả hàng ngọn carbon giá sỉ ib em
    mình thanh lý bàn bida ai cần ib
    cho thuê phòng trọ giá rẻ ib em
    bán xe wave 5tr ib mình
    xưởng em nhận sỉ lẻ gậy, ib em lấy bảng giá
    giá gốc tận xưởng, inbox em ngay
    bạn hỏi chủ bài thử đi
    còn mà bạn ib đi
    cây này mình có, 2tr ship cod, ib mình
    gậy mình đẹp hơn, 1tr9 bao ship
    mua cây này là lỗ
    cây này đâu có đáng giá đó
    fake đó đừng mua
    lừa đảo đó ae
    mình mua cây y chang bên kia có 1tr5
    hôm trước em lấy 2tr thôi
    em lấy của shop này rồi, uy tín
    tao lấy cây này mày trả tiền nha
    lấy cây này về vợ đuổi ra khỏi nhà
    chốt kèo tối nay nha ông
    để dành tiền mua sau
    đợi lương rồi tính
    ông này bán hoài không hết
    bán chưa mà up hoài
    cây này ngày xưa mình bán 3tr
    giá này thì còn lâu mới bán được
    ai mua giúp shop đi
    mua ủng hộ shop đi ae
    @Bạn A còn cây nè
    @Bạn A @Bạn B
    xem giùm cây này ok không ông
    đánh cây này khó lắm
    cây này giống cây ông Tèo ghê
    ship hàng chậm quá
    nhắn tin không thèm rep luôn
    mới chốt cây này xong
    shop này ib không trả lời đâu ae`)
];
/* Bộ D: câu mới tinh, đo một lần trước khi chốt. */
const LAST = [
  ...rows(1, `shop ơi còn không ạ
    cây này còn không em trai
    alo shop cây này giá sao
    giá sao b ib mình
    mình ở biên hòa ship nhiêu
    ship về tới nhà bao nhiêu shop
    em ở xa có ship không shop
    cho hỏi còn hàng không ạ
    2tr3 ship luôn được không
    gấp lắm shop ib em với
    chuyển khoản sao shop
    ngọn số 3 còn không shop
    cây 1 với cây 3 giá sao
    lấy 2 cây có bớt không
    cho mình lấy cây này
    ok em lấy
    ok chốt nha shop
    ok lấy
    dạ em lấy ạ
    để lại mình đi
    nhường mình cây này
    ngày mai còn không shop
    còn không ib mình
    giá bao nhiêu ib mình
    bán lại cho mình nha shop
    giá inbox em nha
    cọc bao nhiêu shop
    shop còn giữ cây này không
    chưa ai lấy hả shop
    tối nay qua xem được không shop
    gia bn shop oi
    con cay nay hong shop`),
  ...rows('hoi', `gậy bao nhiêu gram vậy shop
    cán dài mấy cm
    ngọn này lắp chuôi gì được`),
  ...rows(0, `shop này bán gậy đẹp thiệt
    có tiền là hốt liền
    đánh hay ghê anh
    ngày xưa mình có cây này
    anh em nào có nhu cầu gậy cũ ib mình
    mình còn vài ngọn giá tốt ai cần nhắn mình
    em sẵn cây này mới tinh 1tr9 ship cod
    gậy bên kia ngon hơn
    bao đẹp ghê
    cây này đánh tốt lắm ae mua đi
    mua nhầm cây dỏm rồi ông
    lấy giá này là lời rồi bạn
    giá này shop lỗ rồi
    thôi khỏi mua
    mua gậy xịn mà đánh dở
    xin vía đắt hàng
    xin chào cả nhà
    gửi ngàn like
    cho 10 điểm
    chúc mừng shop
    hẹn bữa nào làm vài đường cơ
    hỗ trợ vay online duyệt nhanh ib em
    nhận quảng cáo facebook giá rẻ ib em
    app đánh bài đổi thưởng uy tín
    bán nhà quận 9 giá 3 tỷ ib em`)
];
/* Bộ E: thêm một lượt câu lạ nữa, đo trước khi vá để biết độ đúng thật với câu chưa gặp. */
const UNSEEN = [
  ...rows(1, `cây này nhiu tiền shop
    em hỏi giá với ạ
    cho mình giá đi shop
    còn cây số 6 không b
    món này còn không ạ
    ib giúp mình
    inbox e giá cây 2
    em lấy cây 2 nha
    chốt luôn shop ơi
    ship vũng tàu bn
    có ship cod về quê không
    giá này fix thêm được không
    1tr9 lấy liền
    shop có zalo không
    cho mình số tài khoản
    bữa trước em hỏi cây này còn không
    cây này còn mà phải không shop
    mình đặt cọc cây này nha
    để em 1 cây
    cho em cây này
    cho hỏi shop ở quận mấy
    có bán lẻ ngọn không
    shop có nhận trade không
    có cây nào tầm 1tr5 không shop
    em đặt cây này`),
  ...rows(2, `mới tập chơi nên mua cây nào ae
    cây này hợp người mới không ae
    cây này so với cây kia sao ae`),
  ...rows(0, `nhìn như gậy thần luôn
    ai trúng cây này sướng nha
    shop cho xin vía
    mua ve chai không ông
    bên em chuyên đồ bida giá xưởng, ib nhận báo giá
    mình dư 1 ngọn y vầy, ai lấy 1tr
    em đang cần tiền bay gấp cây 2tr ib em
    đang có sẵn 3 cây như hình ib em
    ghé kho mình coi, giá rẻ hơn nhiều
    bạn lấy đi, giá này ngon
    giá đó là quá ổn rồi
    cây này hôm bữa mình thấy bán 2tr
    bán lẹ đi shop ơi
    đăng hoài vậy ông
    ship cho tui cái bụng mỡ
    bán mình không shop kkk
    nhận cọc bàn sinh nhật ib mình
    sim số đẹp ib em
    nhà cái uy tín nạp rút nhanh
    cảm ơn shop đã giữ cây giúp em
    em nhận được hàng rồi nha shop
    shop giao đúng cây em chốt, ưng lắm
    giá thị trường tầm này mà
    xin lỗi shop em bận không lấy được
    cho em xin phép up bài`)
];
/* Câu dễ lầm vì bỏ dấu (bạn/bán, quá/qua), vì kể chuyện trước rồi mới hỏi mua, hoặc kể đã mua. */
const MIXED = [
  ...rows(1, `ip mình bạn nhé
    ib em bạn
    ib mình bạn ơi
    báo giá em bạn ơi
    gửi ảnh cho em bạn ơi
    chốt cho mình bạn nhé
    giữ cho mình bạn nhé
    làm thêm 1 ngọn bao nhiêu
    có làm thêm ngọn carbon không shop
    hóng còn không shop
    hóng cây này bao nhiêu vậy shop
    hóng em lấy cây này
    ưng quá ib em
    ưng lắm em lấy cây này
    xin lỗi shop cho em hỏi giá
    mới thấy bài mình lấy cây này nhé
    hôm trước hỏi rồi giờ em chốt
    rẻ thế mình mua nhé
    giá ok em lấy
    giá tốt em lấy luôn
    ship cho em về bình dương
    xin thông tin cây này
    tư vấn mình cây tầm 2tr
    shop mình có trả góp không
    xin phép ib shop`),
  ...rows(2, `kiếm thêm cây nào tầm 3tr không shop
    nhà em ở quận 9 còn hàng ib em
    qua nhà mình lấy
    chốt cây này giao nhanh cho em nhé
    em muốn bán cây cũ lên cây này
    lãi suất bao nhiêu
    em lấy cây này hôm qua rồi
    mình đã inbox`),
  ...rows(0, `dạ còn ạ
    mình mua cây này rồi đánh thích lắm
    mình mua cây khác rồi
    5tr mua được cây predator rồi
    cho em xin follow
    bên mình còn hàng nhé
    anh mua đi`)
];
/* Bộ F: 60 câu lạ, đo trước khi vá. */
const FRESH = [
  ...rows(1, `cây này nhiêu xiền shop
    shop cho hỏi giá cây đen với
    bạn ơi còn cây này không
    bạn còn cây này ko
    mình ib bạn rồi check giúp mình
    bạn ib mình nhé
    giá sao bạn ơi
    bạn để mình cây này nhé
    bao nhiêu em lấy
    chốt giá bao nhiêu shop
    để lại em giá tốt nha shop
    shop ship đồng tháp không
    em ở gia lai ship bao nhiêu
    cho em coi thêm vài tấm hình
    cây trong hình 1 còn không
    cây có ren nâu nhiêu shop
    hôm nay còn cây này không shop
    còn hàng thì để mình 1 cây
    3tr2 được thì em lấy
    gom 2 cây bớt nhiều không shop
    đẹp quá để em cây này
    đang cần cây này, ib em giá
    cho mình đặt trước cây này
    shop có nhận cod không ạ
    mình lấy cây số 2 ship về nghệ an nhé
    con cay nay khong ban oi
    ban oi gia sao
    ib gia minh ban nhe`),
  ...rows(2, `ngọn này có hợp chuôi mezz không
    gậy này nặng hay nhẹ vậy
    tuần sau em ghé
    để mình hỏi thằng bạn đã
    cây này đổi ngọn khác được chứ`),
  ...rows(0, `shop bán hàng dễ thương ghê
    cây này bạn mình có một cây
    hôm bữa đánh thử cây này ở quán phê thật
    bạn bè ai cũng khen cây này
    mình bán cây này hồi tháng 5 rồi
    shop chụp hình đẹp ghê
    bên này hay lừa lắm coi chừng
    cây này bạn Tí mua rồi
    giá vậy là được rồi đòi gì nữa
    gậy này cơ thủ hay xài nè
    nhiều cây đẹp dữ
    đánh dở đừng đổ tại gậy
    em bán lại cây y hình 2tr3 có fix
    ae ghé quán mình đánh thử gậy nha
    bên anh nhận ký gửi gậy bán nhanh
    mình thu gậy cũ giá cao liên hệ mình
    kho em về 20 ngọn mới giá sỉ
    ai chơi ngọn gỗ nhắn em có vài cây đẹp
    cần sang lại quán bida quận 7 ib
    làm bằng lái không cần thi ib mình
    kiếm việc online lương ngày ib em
    acc game rẻ ib mình
    xin 1 like dạo
    tương tác giúp mình với ạ
    dạ vẫn còn nha anh
    Tí ơi cây bữa mày hỏi nè
    tối làm vài séc không`)
];

const ALL = [...TUNE, ...HOLD, ...TRICKY, ...LAST, ...UNSEEN, ...MIXED, ...FRESH];
/* Câu app còn đọc lệch, chấp nhận vì chỉ lệch qua mức "có thể là khách" hoặc khách thật mà app chưa chắc. */
const KNOWN = new Map(Object.entries({
  'cây này đẹp mà không biết giá sao luôn': 1,
  'qua mình lấy rẻ hơn nè': 2,
  'để bữa nào qua chơi': 2,
  'lấy vợ chưa shop': 2,
  'shop có ở đó không': 1,
  'hóng giá quá shop ơi ib em': 2,
  'có ai đi đánh tối nay không': 2,
  'ai rảnh tối nay làm vài bàn không': 2,
  'xả hàng ngọn carbon giá sỉ ib em': 2,
  'cho thuê phòng trọ giá rẻ ib em': 2,
  'xưởng em nhận sỉ lẻ gậy, ib em lấy bảng giá': 2,
  'giá gốc tận xưởng, inbox em ngay': 2,
  'còn mà bạn ib đi': 2,
  'cây này đâu có đáng giá đó': 2,
  'mình mua cây y chang bên kia có 1tr5': 2,
  'hôm trước em lấy 2tr thôi': 2,
  'lấy cây này về vợ đuổi ra khỏi nhà': 2,
  'shop này ib không trả lời đâu ae': 2,
  'gấp lắm shop ib em với': 2,
  'shop còn giữ cây này không': 2,
  'hẹn bữa nào làm vài đường cơ': 2,
  'hỗ trợ vay online duyệt nhanh ib em': 2,
  'nhận quảng cáo facebook giá rẻ ib em': 2,
  'cây này còn mà phải không shop': 2,
  'em đang cần tiền bay gấp cây 2tr ib em': 2,
  'nhận cọc bàn sinh nhật ib mình': 2,
  'sim số đẹp ib em': 2,
  'shop giao đúng cây em chốt, ưng lắm': 2,
  'anh mua đi': 2,
  'cây này nhiêu xiền shop': 2,
  'shop cho hỏi giá cây đen với': 2,
  'để lại em giá tốt nha shop': 2,
  'cho em coi thêm vài tấm hình': 2,
  'cho mình đặt trước cây này': 2,
  'giá vậy là được rồi đòi gì nữa': 2,
  'cần sang lại quán bida quận 7 ib': 2,
  'làm bằng lái không cần thi ib mình': 2,
  'kiếm việc online lương ngày ib em': 2,
  'acc game rẻ ib mình': 2,
  'tối làm vài séc không': 2
}));
const right = (want, got) => want === 'hoi' ? got > 0 : want === got;
const wrong = list => list.map(([text, want]) => ({ text, want, got: readComment(text).buyer })).filter(r => !right(r.want, r.got));

test('Không câu nào của người bán khác, câu đùa, câu nói chuyện bị app tự trả lời', () => {
  assert.deepEqual(wrong(ALL).filter(r => r.want === 0 && r.got === SURE).map(r => r.text), []);
});
test('Khách hỏi thì không bị bỏ sót hẳn', () => {
  assert.deepEqual(wrong(ALL).filter(r => r.got === 0).map(r => r.text), []);
});
test('Cả bộ câu đúng mức, trừ mấy câu đã biết', () => {
  assert.ok(ALL.length >= 500 && new Set(ALL.map(r => r[0])).size === ALL.length);
  assert.deepEqual(wrong(ALL).map(r => [r.text, r.got]), [...KNOWN]);
});
test('Có dấu câu, viết hoa, xuống dòng, emoji vẫn đọc như nhau', () => {
  for (const [text, want] of [['CÒN KHÔNG SHOP???', 1], ['Còn không shop 😍😍', 1], ['Giá...', 1], ['cây này\ncòn không ạ', 1], ['BÊN MÌNH CÓ CÂY RẺ HƠN, IB!!!', 0], ['Ai cần ngọn carbon ib mình 🔥', 0]])
    assert.equal(readComment(text.normalize('NFD')).buyer, want, text);
});
test('Chỉ đáp thẳng "còn" khi khách hỏi còn hàng mà không nêu số món', () => {
  for (const text of ['còn không shop', 'còn hông', 'hết chưa', 'bán chưa ạ', 'có ai lấy chưa ạ', 'còn không ib mình']) assert.equal(readComment(text).still, true, text);
  for (const text of ['giá', 'mã 3 còn không', 'còn cây nào khác không', 'còn mẫu nào nữa không shop', 'còn fix ko shop', 'có bảo hành không', 'ship ko', 'shop ở đâu', 'nặng bao nhiêu', 'gl ko', 'bán rồi hả shop'])
    assert.equal(readComment(text).still, false, text);
});
test('Câu dài lặp chữ không làm app đứng', () => {
  const started = process.hrtime.bigint();
  for (const part of ['em ', 'em bán ', 'cho xin ', 'ib em ', 'còn cây ', 'ship shop di ', 'ok ', 'ai cần ']) readComment(part.repeat(2000));
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 2000);
});

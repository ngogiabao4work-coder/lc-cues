# Đơn giản hoá LC Radar: việc giao cho ChatGPT

Viết ngày 23/12/2026, dựa trên bản 5.58.0. Đọc `AGENTS.md` trước, rồi làm theo file này.

## 1. Long muốn gì

Long bán gậy bi-a một mình, dùng Radar trên máy tính chạy app (app chỉ mở được ngay trên máy đó). App đang có quá nhiều nút và chữ mà Long không xem tới.

- **Ít nút hơn, việc làm được vẫn đủ.** Mỗi màn chỉ để lại thứ Long bấm hằng ngày.
- **Chỉ cho xem hiệu quả:** đăng bao nhiêu, lên bao nhiêu, bao nhiêu khách hỏi, bán được bao nhiêu. Số liệu kỹ thuật thì cất đi.
- **Bỏ phần trùng.** Một việc chỉ có một chỗ làm.
- Long đã cho phép tự quyết những chỗ nhỏ. Chỉ hỏi Long khi gặp mục 6.

## 2. Ba cách xử lý một nút

Xét từng nút theo thứ tự này, dừng ở câu trả lời "có" đầu tiên:

1. **App tự làm được không?** Thì để app tự làm, bỏ nút. Ví dụ "Làm mới": tự tải lại khi mở màn.
2. **Đã có nút khác làm đúng việc này chưa?** Đọc code xem hai nút có gọi cùng việc không. Giống thì giữ một nút. Khác một phần thì gộp phần thiếu vào nút giữ lại rồi mới bỏ nút kia.
3. **Có phải việc hằng ngày không?** Không thì chuyển vào menu **Thêm** hoặc **Nâng cao**.

Còn lại thì giữ nguyên. Chuyển vào menu là cất đi, không phải xoá chức năng.

**Mức tối đa cho mỗi màn, không tính thẻ món và thanh menu:**
- Một nút chính tô đậm.
- Hai nút phụ.
- Một ô tìm và một ô lọc.
- Phần còn lại nằm trong một menu **Thêm**.

**Mỗi thẻ món:** bấm vào thẻ để mở, cộng tối đa một nút việc chính và một menu **Thêm**.

## 3. Hiện trạng

Đếm trên máy tính, dữ liệu giả khoảng 60 món. Số nút gồm cả ô nhập và ô chọn. Dùng cách đếm này để so trước và sau.

| Màn | Địa chỉ | Nút và ô | Số chữ |
|---|---|---|---|
| Trang chủ | `#home` | 19 | 150 |
| Radar | `#radar` | 9 | 40 |
| Kho → Sản phẩm | `#warehouse` | 369 | 1479 |
| Kho → Bảng giá | `#warehouse/prices` | 86 | 295 |
| Đăng bài → Lịch đăng | `#post/cal` | 20 | 97 |
| Đăng bài → Chờ lên bài | `#post/wait` | 195 | 942 |
| Đăng bài → Bài đăng | `#post/jobs` | 99 | 959 |
| Đăng bài → Nhóm đăng bài | `#post/lists` | 21 | 151 |
| Đăng bài → Cài đặt | `#post/cfg` | 23 | 160 |
| Quản trị web | `#web` | 14 | 128 |
| Điều khiển | `#ctl` | 53 | 1134 |
| Cài đặt | `#set` | 8 | 94 |
| Thị trường | `#mkt` | 24 | 270 |
| Chấm điểm nhóm | `#grp` | 7 | 84 |

Nặng nhất là **Kho, Chờ lên bài, Bài đăng, Điều khiển**.

**Cách đếm lại:** mở màn cần đếm ở cửa sổ rộng 1280px, bấm F12, dán đoạn này vào Console. Đếm trước và sau trên cùng dữ liệu.

```js
(() => {
  const s = document.querySelector('section.on');
  const hien = e => e.checkVisibility({visibilityProperty:true}) && e.getClientRects().length;
  const nut = [...s.querySelectorAll('button,summary,a.btn,select,input:not([type=hidden])')].filter(hien);
  return {man:location.hash, nut:nut.length, chu:(s.innerText.match(/\S+/g) || []).length};
})()
```

### Bẫy đã kiểm trong code

Đọc trước khi bỏ nút, mấy chỗ này nhìn thì trùng nhưng bỏ thẳng là hỏng:

| Chỗ | Thực tế | Cách bỏ đúng |
|---|---|---|
| Quét và Dừng ở thanh bên (`#qStart`, `#qStop`) | Chỉ bấm hộ `#bStart`, `#bStop` trong Điều khiển (`index.html`, gần dòng 1768) | Chuyển phần xử lý và trạng thái mờ/sáng sang nút thanh bên trước, giữ câu hỏi khi Dừng ở `data-confirm`, rồi mới xoá hai nút kia |
| Ba nút Đồng bộ: Trang chủ, Kho, Điều khiển | Kho gọi `/api/web/refresh`, còn quét lại ảnh cho web. Điều khiển gọi `/api/items/sync` hoặc `/api/drive/scan` | Giữ nút của Kho. Trước khi bỏ hai nút kia, thử trường hợp chưa nối Notion mà vẫn cần quét Drive |
| Random caption ở đầu Bài đăng (`#po_random`) | Mở bài mới rồi mở hộp Random. Nút `#pe_random` trong khung soạn đã làm việc này | Bỏ được `#po_random`, giữ `#pe_random` |
| Chuyển tài khoản ở đầu Bài đăng (`#po_move`) | Chuyển nhiều bài. Nút trong menu Thêm của từng bài chỉ chuyển một bài | Cất vào menu, không xoá |
| Ghi bán ở bài ký gửi | Là **Bán / trả chủ**, có công nợ với chủ | Cất vào Thêm, không gộp với Ghi bán thường |
| Tùy chỉnh ở Trang chủ | Lưu cách sắp thẻ trên máy. Doanh số chỉ hiện khi Long tự bật | Bỏ thì xoá cả phần đọc bố cục cũ, máy đang lưu bố cục cũ vẫn phải mở được |
| `POST /api/stock/share` | Giao diện không gọi, nhưng `test-needs-browser.js` dùng nó để thử chặn trang lạ | Đổi bài test sang một địa chỉ POST khác rồi mới bỏ |

Số dòng có thể lệch, tìm theo id.

## 4. Làm từng đợt

Mỗi đợt là một nhánh và một bản riêng. Xong đợt này, Long xem ảnh và đồng ý rồi mới sang đợt sau.

### Đợt 1: Kho, Chờ lên bài, Bài đăng

**Kho** (`public/warehouse.js`, `warehouse.css`)
- Thẻ món hiện có 5 đến 6 chỗ bấm: ảnh, dấu cộng, tên, giá, một đến hai dòng trạng thái (`shell()`, `body()`, `status()`). Còn 2: bấm thẻ để mở hồ sơ, dấu cộng để chọn. Sửa giá làm trong hồ sơ hoặc Bảng giá.
- Thẻ chỉ ghi mã, tên, giá đăng, và **một** dòng việc cần làm quan trọng nhất. Món ổn thì không ghi gì thêm.
- Thứ tự ưu tiên của dòng đó: thiếu ảnh hoặc giá → web khác Kho → chưa lên web → chưa đăng bài.
- Khi mọi món cùng ghi "Chưa rõ trên web" thì chỉ báo một lần ở thanh web phía trên.
- Thẻ sau khi dọn:

```
[ảnh]                    (+)
#012 · Ngọn
Ngọn Mẫu Một
3.200.000 ₫
Web khác Kho: 3.650.000 → 3.300.000     ← chỉ khi có việc cần làm
```

- **Đồng bộ** và **Link gửi khách** vào menu Thêm. Giữ dòng báo lỗi khi đồng bộ hỏng.

**Chờ lên bài** (`public/post-wait.js`)
- Mỗi thẻ đang có nút chính, Ghi bán và Thêm. Đưa **Ghi bán** vào Thêm.
- Dòng "Thiếu 3 caption · có bản nháp" lặp ở gần hết các thẻ. Nút chính đã nói việc này, nên bỏ dòng đó. Vẫn giữ báo thiếu ảnh và thiếu giá.
- **Sắp xếp thư mục** nằm ở Kho → Cần kiểm tra → Thư mục ảnh (từ 5.82.0).
- Đường dẫn thư mục và giờ quét chỉ hiện khi có lỗi.

**Bài đăng** (`public/post-*.js` và phần Đăng bài trong `public/index.html`)
- Bảng đang có 7 cột: Bật, Món, Tài khoản, Nhóm, Lịch, Kết quả, Thao tác. Còn 4: **Bật, Món, Hiệu quả, Thêm**.

```
[bật]  Ngọn Mẫu Một                 8 bài lên · 3 khách hỏi     Thêm ▾
       Bá Long · 3.200.000 ₫        gần nhất 14:20 hôm qua
       Chưa chọn nhóm                ← chỉ khi bài không chạy được
```

- Bấm tên món để Sửa. Ghi bán, Bán / trả chủ, Chuyển tài khoản vào Thêm.
- Cột Hiệu quả dùng số sẵn có của từng bài: `j.posts`, `j.buyers`, `j.lastAt`.
- Bỏ chấm tròn caption, số ảnh, tên món lặp lại, số nhóm tới hạn. Những thứ này xem trong màn Sửa.
- Vẫn phải thấy ngay lý do bài không chạy: chưa chọn nhóm, thiếu giá, không tài khoản nào đăng được. Chỉ ghi lý do nặng nhất.
- Ba dòng điều khiển phía trên bảng gom còn một: ô tìm, một ô lọc trạng thái, nút Tạo bài, menu Thêm. Lọc tài khoản và nguồn hàng nằm trong ô lọc hoặc menu.

### Đợt 2: Trang chủ và Điều khiển

**Trang chủ** (`public/dashboard.js`) chỉ còn ba phần, theo thứ tự:
1. **Khách hỏi** cần trả lời.
2. **Cần xử lý**, tối đa 5 dòng, mỗi dòng bấm là tới đúng chỗ sửa.
3. **Hiệu quả**, chọn Hôm nay, 7 ngày hoặc 30 ngày. Chỉ bốn số: lượt đăng đã lên trên tổng đã gửi, tỷ lệ up thành công, khách hỏi, món bán được. Kèm mức tăng giảm nếu máy chủ đã có số của kỳ trước.

- Dùng lại số `dashboard.js` và máy chủ đã tính, không viết cách tính thứ hai. Kỳ nào chưa có số thì ghi "Chưa đủ số liệu", không tự ước lượng.
- Bấm vào một số mới mở chi tiết.
- Trạng thái Quét, Tự đăng, Notion, Drive, Website: chạy ổn thì gộp thành một dòng "Mọi thứ đang chạy". Hỏng thì hiện đúng phần hỏng và cách sửa.
- Thẻ Đăng bài đang chia theo từng tài khoản. Chỉ hiện tổng, bấm vào mới chia ra.
- Bỏ Làm mới, sau khi chắc màn tự cập nhật. Bỏ bốn lối tắt Tin cần mua, Chỉnh giá, Chờ lên bài, Đồng bộ kho, và link Lịch đăng: đều có trong menu hoặc trong Kho.
- Mẫu:

```
Khách hỏi                         2 người đang chờ
Cần xử lý                         Món thiếu giá bán · 2  ›
Hiệu quả                          [Hôm nay] [7 ngày] [30 ngày]
  42/50 lên      81% up được      9 khách hỏi      2 bán được
Mọi thứ đang chạy
```

**Điều khiển** (phần `#ctl` trong `public/index.html`)
- Mỗi tài khoản đang có một hàng gần 10 nút và ô. Bình thường chỉ hiện tên, trạng thái và một nút Quét hoặc Dừng. Phần chỉnh khác nằm trong mục mở ra.
- Bỏ cặp Quét và Dừng trong màn này theo đúng cách ở bảng bẫy.
- Ba chế độ quét: giữ tên và một câu ngắn cho mỗi chế độ. Các ô số bên dưới chỉ hiện khi chọn **Tuỳ chỉnh**.
- Độ trễ server, việc nền chậm và bảng chấm điểm tài khoản không hiện sẵn.
- **Chụp mẫu trang**, **Báo lag vừa xảy ra**, **Nhật ký bật/tắt Radar** gom vào mục "Khi có trục trặc", gập sẵn.
- Giữ **Drive → Notion**, đây là nơi duy nhất nối thư mục mới với Kho.

### Đợt 3: Menu và phần còn lại

**Đã xong ở bản 5.61.0.** Đợt 2 làm tiếp cần biết:

| Trước | Giờ |
|---|---|
| Điều khiển, Cài đặt, Thị trường, Chấm điểm nhóm ở menu chính | Trong **Thêm**. Test phải bấm `#navMoreBtn` trước. **Thêm** tự đóng khi về màn chính |
| Nút Bảng: thoáng ở đầu trang (`#densBtn`) | Ô **Bảng gọn** trong Cài đặt (`#denseTable`) |
| Mức khởi đầu, giờ đăng lại và các ngăn trong Cài đặt đăng bài | Trong **Nâng cao** (`#po_cfgMore`) |
| Bộ lọc và bảng điểm nhóm | Trong **Bảng điểm từng nhóm** (`#gs_detail`) |
| Dãy số, đường đi số liệu, khu vực, so kỳ trước ở Thị trường | Trong hai ngăn gập bên dưới biểu đồ |
| Nút Xuất bản và Cài đặt ở Tổng quan web | Tab **Xuất bản**. Tổng quan giữ link **Xem tất cả** |
| `GET /api/stock`, `POST /api/stock/share` | Đã bỏ, không màn nào dùng. Bảng `stock_shared` để nguyên trong dữ liệu |

Yêu cầu ban đầu:

- **Menu chính:** Trang chủ, Radar, Kho, Đăng bài, Quản trị web. Các mục khác vào **Thêm**. Địa chỉ cũ vẫn phải mở đúng.
- **Thị trường** và **Chấm điểm nhóm** đều là số liệu. Trong mỗi màn, đưa kết luận lên đầu, bảng chi tiết gập lại. Không gộp hai màn khi chưa hỏi Long.
- **Quản trị web:** Tổng quan có thêm nút Xuất bản dù đã có tab Xuất bản, và link Xem tất cả cũng dẫn tới đó. Giữ tab, giữ một link trong Tổng quan.
- **Đầu trang:** nút **Bảng: thoáng** vào Cài đặt.
- **Cài đặt đăng bài:** chỉ hiện giờ bắt đầu, giờ kết thúc và mức tối đa mỗi ngày. Các ô còn lại nằm trong Nâng cao, giữ nguyên giá trị Long đã lưu.
- **Code thừa:** `GET /api/stock` và `POST /api/stock/share` không còn giao diện nào gọi. Bỏ theo bảng bẫy, rồi bỏ hàm chỉ hai địa chỉ này dùng. Giữ các địa chỉ `/api/stock/...` khác.

## 5. Không được làm hỏng

- **Giữ nguyên ở chỗ dễ thấy:** cảnh báo tài khoản Facebook, lỗi đăng bài, Dừng, Tắt app, Cập nhật, câu hỏi trước khi xoá hoặc bán.
- **Giữ giới hạn an toàn khi đăng:** khoảng nghỉ, mức tối đa mỗi ngày, tự nghỉ khi bị cảnh báo. Không thêm tự động hoá Facebook.
- **Tắt app** phải tắt ngay.
- Không đổi cấu trúc dữ liệu, không xoá cài đặt đã lưu, không đổi cách tính giá.
- Giá thu, tiền lãi, tên khách không được lên web và không được commit.
- Kho là nơi duy nhất sửa giá và sản phẩm web. Không đưa mục Giá về Đăng bài hay mục Sản phẩm về Quản trị web.
- Hồ sơ món: phải hỏi trước khi mất chữ đang gõ, và nút Back trên điện thoại chỉ đóng hồ sơ.
- Dùng màu, chữ và nút sẵn có. Không thêm thư viện, không vẽ lại giao diện.
- Không nhét thêm code vào `poster.js`, `db.js`, `server.js`, `index.html`. Bỏ nút thì xoá luôn code và CSS của nó.

## 6. Phải hỏi Long trước

- Xoá hẳn một chức năng không còn chỗ nào khác làm được.
- Gộp hai màn thành một.
- Đổi thứ đang tự chạy, như tự đăng, tự up, tự trả lời khách.

Hỏi một lần, gom các câu lại, kèm đề xuất.

## 7. Thế nào là xong

Mỗi đợt phải đạt đủ:

1. **Số nút giảm.** Mục tiêu trên cùng dữ liệu: Kho còn dưới 160, Chờ lên bài dưới 120, Bài đăng dưới 60, Điều khiển dưới 20, Trang chủ dưới 12. Không đạt thì nói lý do, đừng giấu nút quan trọng để lấy số.
2. **Việc hằng ngày không tốn thêm quá một lần bấm.** Mức hiện tại: tìm cây rồi chép link 3, hạ giá một cây 4, ghi bán 4, ẩn cây và tắt bài 4, tạo bài tổng 4 món 5.
3. **Có bảng đối chiếu:** nút cũ → giờ ở đâu, hoặc vì sao bỏ. Không nút nào biến mất mà thiếu dòng.
4. Xem được ở 1280px và 390px, nền sáng và tối, không tràn ngang, dùng được bằng bàn phím.
5. `cd radar && npm test` qua hết, chạy cả các test có chữ `browser` với Chrome thật. Test nào tìm nút cũ thì sửa để kiểm chỗ mới, không xoá test cho qua.
6. GitHub xanh cả Linux và Windows.
7. Tăng số bản và thêm mục ở đầu `radar/HUONG-DAN.md` như `AGENTS.md` yêu cầu. Cập nhật `docs/HUONG-DAN-TONG-THE.md` nếu có thứ đổi chỗ.

Khi báo Long, gửi: ảnh trước và sau, số nút trước và sau, bảng đối chiếu, phần chưa thử được. Viết ngắn, tiếng Việt.

## 8. Lỗi đã biết, không làm chung đợt dọn

Làm riêng, khi Long yêu cầu:

- Một ảnh hỏng chặn cả lần đăng web. Nên bỏ qua ảnh đó và báo tên món.
- Drive chưa tải xong làm một thư mục hiện trống. Kho có cảnh báo, nhưng khi bật tự đăng thì món có thể bị gỡ khỏi web. Phần bị gỡ mới suy từ code, cần dựng lại lỗi trước khi sửa.

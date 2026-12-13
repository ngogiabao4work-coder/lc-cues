# LC Cues Catalog thống nhất – Kế hoạch (cập nhật 13/12/2026)

> Tài liệu giao việc cho AI lập trình (ChatGPT). Đọc hết trước khi code. Mục nào ghi "CHƯA CHỐT" thì hỏi Long, không tự quyết.

## Mục tiêu
Khách bấm **1 link** là xem toàn bộ hàng của LC Cues. Web tự cập nhật từ Notion và Drive, Long không nhập tay lần hai.

## Lộ trình 10 bước
| # | Bước | Trạng thái |
|---|---|---|
| 1 | Yêu cầu | XONG |
| 2 | Thiết kế UX | XONG |
| 3 | Kiến trúc | XONG |
| 4 | GitHub | XONG: https://github.com/ngogiabao4work-coder/lc-cues (public) |
| 5 | Code | Chưa làm |
| 6 | Test và CI | Chưa làm |
| 7 | Đóng gói | Chưa làm |
| 8 | Phát hành | Chưa làm |
| 9 | Deploy | Chưa làm |
| 10 | Bảo trì | Chưa làm |

## Bước 1 – Yêu cầu (đã chốt)
### Nguồn dữ liệu
- **Notion "Kho"** (đang có): thông tin nội bộ (giá thu, khách, trạng thái Còn hàng/Đã bán). **Tuyệt đối không đưa lên web.**
- **Notion "Catalog"** (TẠO MỚI): thông tin công khai. Mỗi dòng nối (relation) với đúng 1 món Kho. Món chưa có dòng Catalog thì không lên web.

| Cột | Kiểu | Bắt buộc |
|---|---|---|
| Món kho | Relation → Kho | Có |
| Tên hiện trên web | Title | Có |
| Loại | Select: Ngọn, Chuôi, Phá, Nhảy, Phá nhảy, Bao, Nguyên cây | Có |
| Hãng | Select | Có |
| Tình trạng % | Number | Có |
| Ren | Select (Radial, Uni-loc, …) | Có |
| Size ngọn (mm) | Number | |
| Chất liệu | Select (Carbon, Gỗ) | |
| Đầu tẩy | Text | |
| Mô tả ngắn | Text | |
| Giá bán | Number (VND), ví dụ 10500000. Để trống thì web ghi "Liên hệ" | |
| Hiện trên web | Checkbox | Có |

- **Drive**: ảnh nằm ở `G:\My Drive\Long\03_Gay-co\Kho|Đã Bán\<loại>\<món>` (đồng bộ về máy bằng Google Drive for desktop). **Chỉ dùng ảnh**, không dùng video. Khách muốn xem video thì nhắn Long.

### Hành vi
- **LC Radar là trung tâm** (`E:\Long\05_Code\T O O L S\lc-radar`, Node 22, SQLite). Radar đã có: đồng bộ Kho Notion (`src/inventory-sync.js`), nối món với thư mục ảnh Drive (`src/drive.js`, bảng `items`, `itemdir`, `drivedirs`).
- Radar cần thêm: đọc database Catalog → ghép Catalog + trạng thái Kho + ảnh Drive → build web tĩnh → deploy Firebase Hosting.
- **Tự cập nhật** khoảng 10–15 phút sau khi Notion đổi (gom nhiều thay đổi thành 1 lần deploy).
- Radar **nhắc món Còn hàng chưa có dòng Catalog**, kèm nút mở Notion để điền. Radar không có ô nhập thông số.
- Món bán xong (Kho đổi "Đã bán") tự chuyển sang mục Đã bán trên web, **ẩn giá**, Long không phải sửa Catalog.

### Web
- 2 phần: **Đang bán** và **Đã bán** (ẩn giá).
- Mỗi món có nút **Messenger** (`https://www.facebook.com/ba.long.998570/`) và **Zalo** (`https://zalo.me/0919448763`).
- **Làm lại từ đầu**, bỏ trang quản trị catalog cũ. **Giữ ngôn ngữ thiết kế cũ** (tham khảo `E:\Long\05_Code\T O O L S\Catalog\lc-catalog-firebase-v2\lc-catalog-firebase\dist`): đen trắng, câu chủ đề "Một cây gậy. Một chất riêng.", máy tính 4 món/hàng, tablet 3, điện thoại 1.
- Tận dụng pipeline ảnh cũ (`manager/publish.cjs`: sharp, WebP 600/1600 px, trang chia sẻ có ảnh xem trước).
- Firebase project `lc-cues`. Tên miền: thử tạo site `lccues` (→ `lccues.web.app`); không được thì dùng site mặc định `lc-cues.web.app`. Bỏ web lịch đăng cũ (`lc-firebase`) và site `lc-cues-catalog`. Tên miền riêng một đuôi (`lccues.com` ~430k/năm) mua sau, CHƯA CHỐT.

### Giai đoạn sau
- Dùng dữ liệu Catalog để tạo caption đăng bài trong Radar.

## Bước 2 – Thiết kế UX (đã chốt)
### Nguyên tắc
Học cách trình bày hàng của các web lớn như Apple, Nike: nhiều khoảng trắng, ảnh sản phẩm là trung tâm, chữ ít và to, mỗi màn hình một việc, nút hành động rõ. Giữ tông đen trắng của catalog cũ. Ưu tiên điện thoại (khách mở link từ Messenger).

### Web cho khách
1. **Trang chủ**: đầu trang ngắn (logo, câu chủ đề, nút Messenger/Zalo) → thanh lọc → lưới **Đang bán** → mục **Đã bán** ở cuối (thu gọn, bấm để xem).
2. **Bộ lọc**: Loại (Ngọn, Chuôi, Phá, Nhảy, Phá nhảy, Bao, Nguyên cây), Hãng, Ren, **khoảng giá**, ô **tìm theo tên**. Sắp xếp: mới nhất (mặc định), giá thấp → cao, giá cao → thấp.
3. **Thẻ món**: ảnh bìa, tên, tình trạng %, ren, giá web.
4. **Trang món** (link riêng `/p/<mã>`, có ảnh xem trước khi dán vào Messenger): bộ ảnh vuốt, bảng thông số, mô tả, giá web, 2 nút Messenger/Zalo cố định ở đáy màn hình điện thoại.
5. **Giá trên web = Giá bán × 1,1**, làm tròn lên 100.000đ, hiện đầy đủ (ví dụ 10.500.000 → 11.600.000đ). Món Đã bán ẩn giá. Lọc khoảng giá dùng giá web.

### Trong LC Radar
- **Không thêm thẻ Catalog riêng.**
- Món nào được **lên lịch đăng bài trong Radar** (có Món đăng bài đang bật) thì **tự lên catalog**. Nếu món chưa có dòng Catalog trên Notion, Radar **tự tạo dòng Catalog** điền sẵn tên, loại, hãng, giá bán lấy từ Kho, bật "Hiện trên web", để Long bổ sung thông số sau.
- Lỗi đồng bộ hoặc deploy hiện trong phần cảnh báo sẵn có của Radar.

## Bước 3 – Kiến trúc (đã chốt)
Máy của Long chạy cả ngày, nên **mọi thứ chạy trong LC Radar trên máy**, không cần máy chủ, không tốn phí. Web là trang tĩnh trên Firebase Hosting (gói miễn phí). Máy tắt thì web vẫn xem được, chỉ chưa cập nhật.

### Luồng dữ liệu
```
Notion Kho ─┐
Notion Catalog ─┼─> LC Radar (gom, lọc trường công khai) ─> build web tĩnh ─> firebase deploy ─> lccues.web.app
Drive ảnh ─┘
```

### Module mới trong Radar (`src/catalog/`)
| File | Việc |
|---|---|
| `notion-catalog.js` | Đọc database Catalog (cùng token Notion Radar đang dùng). Tạo dòng Catalog mới cho món có lịch đăng mà chưa có dòng. |
| `model.js` | Ghép Catalog + trạng thái Kho (bảng `items`) + danh sách ảnh (bảng `itemdir`, `drivedirs`). **Chỉ giữ trường công khai** (danh sách trắng), tính giá web = Giá bán × 1,1 làm tròn lên 100.000đ, món Đã bán bỏ giá. |
| `images.js` | Tạo WebP 600 px và 1600 px bằng `sharp` (lấy cách làm từ `manager/publish.cjs` cũ). Lưu cache theo mã băm file gốc, ảnh không đổi thì không xử lý lại. |
| `build.js` | Sinh thư mục `data/catalog-site/`: `index.html`, `p/<mã>/index.html` (mỗi món một trang, có thẻ og:image để xem trước khi dán link), `catalog.json`, ảnh. Giao diện là 1 file HTML/CSS/JS thuần, không framework. |
| `deploy.js` | Chạy `firebase deploy --only hosting:catalog` (Firebase CLI đã đăng nhập trên máy). Chỉ deploy khi nội dung thật sự đổi (so mã băm). |
| `scheduler.js` | Khi Notion đổi, Kho đổi, ảnh Drive đổi hoặc lịch đăng đổi → chờ 10 phút không có thay đổi mới rồi build + deploy. Tối đa 1 lần deploy mỗi 10 phút. Lỗi thì ghi vào cảnh báo của Radar và thử lại sau 30 phút. |

### Mã món
- Mỗi món có mã ngắn cố định lấy từ STT trong Kho (ví dụ `087`), link trang món là `/p/087`. Đổi tên món không làm hỏng link đã gửi khách.

### An toàn
- Web chỉ nhận trường từ danh sách trắng trong `model.js`. Có test đảm bảo giá thu, tên khách, ghi chú nội bộ không bao giờ xuất hiện trong `catalog-site/`.
- Không ghi gì vào Drive. Chỉ ghi vào Notion Catalog khi tạo dòng mới.

## Bước 4 – GitHub (xong)
- Repo: `https://github.com/ngogiabao4work-coder/lc-cues` (public). Nhánh chính `main`.
- `radar/`: code LC Radar v4.3.34. `docs/`: kế hoạch này (bản chuẩn, sửa ở đây). `AGENTS.md`: luật cho AI lập trình.
- Không có dữ liệu thật trong repo. Code trên máy Long nằm ở `E:\Long\05_Code\T O O L S\lc-radar` (chưa nối git trực tiếp – CHƯA CHỐT cách đồng bộ máy ↔ repo, làm ở bước 7).
- Làm việc: mỗi phần việc một nhánh `feat/...`, mở Pull Request vào `main`, test qua mới gộp.

## Ràng buộc chung
- Không bao giờ đưa giá thu, tên khách hay ghi chú nội bộ lên web. Web chỉ đọc database Catalog và trạng thái Còn hàng/Đã bán.
- Không tự động hóa Facebook.
- Mỗi lần sửa Radar: chạy `npm test`, tăng số phiên bản trong `package.json`, ghi mục mới ở đầu `HUONG-DAN.md`, giữ bản cũ trong `_backup-vX.Y.Z`. Sửa xong tạo file `data/khoi-dong-lai.flag` để Radar tự khởi động lại.
- Giải thích cho Long bằng tiếng Việt, ngắn gọn.

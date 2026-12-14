> **Lịch sử phiên bản 5.0.** Từ 5.4.1, đường đăng Firebase đã ngừng. Xem [hướng dẫn Web](../radar/HUONG-DAN.md). Giá web lấy từ Kho, mã hiện hành ở `radar/src/web/`. Không chạy lại các bước triển khai cũ bên dưới.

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
| 5 | Code | KẾ HOẠCH SẴN – làm theo PR1→PR6 |
| 6 | Test và CI | KẾ HOẠCH SẴN |
| 7 | Đóng gói | KẾ HOẠCH SẴN |
| 8 | Phát hành | KẾ HOẠCH SẴN |
| 9 | Deploy | KẾ HOẠCH SẴN |
| 10 | Bảo trì | KẾ HOẠCH SẴN |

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
- Không có dữ liệu thật trong repo. Bản cũ trên máy Long nằm ở `E:\Long\05_Code\T O O L S\lc-radar`. Cách chuyển sang bản clone riêng đã chốt ở Bước 7.
- Làm việc: mỗi phần việc một nhánh `feat/...`, mở Pull Request vào `main`, test qua mới gộp.

## Bước 5 – Code (kế hoạch chi tiết cho AI)
Làm **lần lượt từng Pull Request (PR)**, mỗi PR một nhánh `feat/catalog-<tên>`, nhỏ, có test, `npm test` qua hết mới mở PR. Không gộp nhiều PR vào một.

### Bối cảnh code hiện có (đọc trước)
- `radar/server.js`: khởi tạo mọi module; `InventorySync` có hook `afterNotion` và `afterDrive` (dòng ~64) → gắn bộ lên lịch catalog vào đây.
- `radar/src/db.js`: `DEFAULT_SETTINGS` (thêm cài đặt mới ở đây), `getSettings/saveSettings`. Đã có `notionToken`, `notionDb` (Kho).
- Bảng SQLite: `items(id, name, status 'Còn hàng'|'Đã bán', cost, price, url, stt, …)` – **`cost` là giá thu, cấm dùng**; `itemdir(itemId, dir)`; `drivedirs(dir, name, cat, place 'kho'|'ban', photos JSON mảng tên file)`; `pjob(id, itemId, active, archivedAt, …)` = món đăng bài.
- `radar/src/match.js`: hàm gọi Notion API sẵn có (tái dùng cách xác thực, phân trang, xử lý lỗi 429).
- `radar/src/drive.js`: gốc thư mục ảnh và cách liệt kê ảnh (PHOTO = jpg/png/webp; bỏ HEIC).
- Pipeline ảnh cũ để tham khảo: `E:\Long\05_Code\T O O L S\Catalog\lc-catalog-firebase-v2\lc-catalog-firebase\manager\publish.cjs` (Long gửi kèm nếu AI không đọc được máy).

### Database Catalog trên Notion (ĐÃ TẠO 13/12/2026)
- Tên: "🛍️ Catalog LC Cues (web khách xem)". Database ID `4356cfbac6be81a2b235f868ab81d8d3`, data source `collection://4356cfba-c6be-810f-8576-000b1d4d29cd`.
- Cột đúng như bảng Bước 1 (cột giá tên **"Giá bán"**, kiểu số). "Món kho" là relation một chiều tới Kho (data source `collection://35d87e87-109a-4ce9-9f62-7afd801c0e49`), không đổi schema Kho.
- "Hãng" và "Ren" là select: gặp giá trị mới thì code được thêm lựa chọn mới khi tạo dòng.
- Long phải chia sẻ database này cho tích hợp Notion mà Radar đang dùng (••• → Connections).

### Cài đặt mới (`DEFAULT_SETTINGS`)
`catalogOn: false`, `catalogDb: '4356cfbac6be81a2b235f868ab81d8d3'` (ID database Catalog), `catalogSite: 'lccues'` (Firebase site), `catalogMarkup: 0.10`, `catalogRound: 100000`, `catalogDelayMin: 10`, `catalogLastDeploy: 0`, `catalogLastError: ''`.

### PR1 – `src/catalog/model.js` (không gọi mạng)
- `buildCatalog({ items, catalogRows, itemdir, drivedirs, settings })` → `{ products: [...], sold: [...] }`.
- Mỗi product chỉ có các trường: `code` (STT 3 số, ví dụ "087"; món ký gửi "K03"), `name`, `type`, `brand`, `condition`, `joint`, `tipMm`, `material`, `tip`, `description`, `webPrice` (số hoặc null), `photos` (đường dẫn file gốc, thứ tự theo tên), `status` ('ban'|'daban'), `updatedAt`.
- **Danh sách trắng**: dựng object mới từ các trường trên, không spread object nguồn.
- `webPrice = ceil(giáBán × (1+markup) / round) × round`; Đã bán → `webPrice = null`.
- Bỏ món: không có dòng Catalog, `Hiện trên web` tắt, không có ảnh, thiếu trường bắt buộc (ghi lý do vào `skipped[]` để Radar cảnh báo).
- Test `test/test-catalog-model.js`: tính giá (10.500.000 → 11.600.000), Đã bán ẩn giá, món thiếu ảnh bị bỏ, **object ra không chứa `cost`, tên khách, ghi chú** (quét JSON.stringify kết quả với dữ liệu mồi có giá thu 123456789 → không được xuất hiện).

### PR2 – `src/catalog/notion-catalog.js`
- `fetchCatalogRows(token, dbId)` → mảng dòng chuẩn hoá theo bảng cột ở Bước 1 (tên cột tiếng Việt đúng như bảng). Relation "Món kho" → id trang Kho (so với `items.id`, bỏ gạch ngang khi so).
- `ensureCatalogRow(token, dbId, item)` → tạo dòng mới (Tên, Loại đoán từ tên/thư mục, Hãng nếu đoán được, Giá bán = `items.price`, Món kho = relation, Hiện trên web = true) **chỉ khi chưa có dòng nào trỏ tới món đó**. Không bao giờ sửa/xoá dòng có sẵn.
- Gọi `ensureCatalogRow` cho mọi `pjob` đang bật (active=1, archivedAt=0) có `itemId` mà món đang 'Còn hàng'.
- Test với Notion giả (mock fetch), giống `test/notion-sale-fixture.js`.

### PR3 – `src/catalog/images.js` + `src/catalog/build.js`
- `images.js`: dùng `sharp` (thêm vào dependencies) tạo WebP 600 px và 1600 px chiều dài cạnh lớn, chất lượng 82; cache theo SHA-256 nội dung file gốc trong `data/catalog-cache/`; ảnh không đổi thì không làm lại. Lỗi một ảnh thì bỏ ảnh đó, không dừng cả lượt.
- `build.js`: sinh `data/catalog-site/` gồm `index.html`, `p/<code>/index.html` (thẻ `og:title`, `og:image` = ảnh bìa 1600, `og:description`), `catalog.json`, `img/<hash>-600.webp`, `img/<hash>-1600.webp`, `404.html`. Xoá file thừa của lần build trước.
- Giao diện: HTML/CSS/JS thuần trong `src/catalog/site/` (template), theo **Bước 2** (đen trắng, ảnh là trung tâm, mobile trước, lọc Loại/Hãng/Ren/khoảng giá/tìm tên, sắp xếp, mục Đã bán thu gọn, nút Messenger/Zalo dính đáy trên điện thoại). Không tải thư viện ngoài, font hệ thống hoặc 1 Google Font.
- Kiểm tra cuối build: quét toàn bộ `data/catalog-site/` để chặn giá thu và các chuỗi `cost`, `notionToken`, `ntn_`, `secret_`. PR5 bổ sung quy tắc riêng cho ô giá web.
- Test: build từ dữ liệu mồi ra đủ file, link `/p/087/` tồn tại, mục Đã bán không có giá, quét an toàn bắt được dữ liệu cấm.

### PR4 – `src/catalog/deploy.js` + `src/catalog/scheduler.js` + nối vào `server.js`
- `firebase.json` (trong `radar/`) với target hosting `catalog` → `public: data/catalog-site`, header `Cache-Control: no-cache` cho `*.html` và `catalog.json`, `max-age=31536000, immutable` cho `img/**`.
- `deploy.js`: chạy `firebase deploy --only hosting:catalog --non-interactive` (child_process, timeout 10 phút), chỉ khi mã băm cả thư mục khác lần deploy trước. Lưu `catalogLastDeploy`, `catalogLastError`.
- `scheduler.js`: `poke(reason)` từ hook `afterNotion`, `afterDrive`, khi pjob thay đổi và mỗi 30 phút (đọc lại Catalog Notion vì Radar chưa nghe thay đổi của database này). Chờ `catalogDelayMin` phút yên rồi chạy `ensure → fetch → model → build → deploy`; tối đa 1 lượt chạy cùng lúc; lỗi thì thử lại sau 30 phút. Chỉ chạy khi `catalogOn`.
- Cảnh báo trong Radar (dùng chỗ cảnh báo sẵn có, **không thêm thẻ mới**): món bị bỏ và lý do, lỗi deploy, giờ deploy gần nhất.
- API: `GET /api/catalog/status`, `POST /api/catalog/run` (chạy ngay, cho nút trong Cài đặt).
- Cài đặt → mục Catalog: bật/tắt, ID database Catalog, site, nút "Cập nhật web ngay", link mở web.

### PR5 – Hoàn thiện web và thử thật
- Chạy trên dữ liệu thật của Long (máy Long), chỉnh giao diện theo ảnh chụp điện thoại thật; kiểm tra xem trước link trong Messenger (og:image).
- Ở ô giá web của món đang bán, cho phép số trùng với giá thu nếu khớp giá tính lại từ cột **Giá bán** của đúng món. Bộ quét vẫn chặn số trùng ở mọi vị trí khác.

### Tiêu chí nghiệm thu bước 5
1. Món có lịch đăng trong Radar tự có dòng Catalog trên Notion và tự lên web trong ≤ 20 phút.
2. Đổi Kho sang Đã bán → món chuyển xuống mục Đã bán, không còn giá, trong ≤ 20 phút.
3. Sửa thông số trên Catalog Notion → web đổi trong ≤ 40 phút.
4. Giá web = giá bán + 10%, làm tròn lên 100.000đ.
5. File trong `data/catalog-site/` chỉ chứa dữ liệu công khai. Có test chặn dữ liệu nội bộ và chỉ miễn trùng số ở ô giá web đã kiểm tra theo PR5.
6. Radar vẫn đăng bài và quét bình thường khi catalog lỗi (catalog lỗi không làm sập app).

## Bước 6 – Test và CI (kế hoạch)
- Test mới đặt tên `radar/test/test-catalog-*.js`, thêm vào script `test` trong `package.json`.
- GitHub Actions `.github/workflows/test.yml`: chạy `npm ci` + `npm test` trong `radar/` trên `windows-latest` và `ubuntu-latest`, Node 22, khi push và PR. Bỏ qua test cần trình duyệt thật (`*-browser.js`) trên CI.
- Bước quét bí mật trong CI: fail nếu repo có chuỗi dạng token Notion/Gemini/Groq/OpenRouter, số điện thoại khách, hoặc file trong `radar/data/`.
- Chạy `node radar/scripts/check-tracked-data.js` từ gốc repo sau khi `git add` để tự kiểm tra. Script đọc tệp trong Git index và chỉ báo loại lỗi, tệp và dòng. Số điện thoại được dò theo các định dạng Việt Nam thường gặp. Ngoại lệ duy nhất cho số công khai là URL Zalo đã chốt trong kế hoạch và mẫu trang Catalog.
- Quy tắc: không gộp PR khi CI đỏ.

## Bước 7 – Đóng gói

### Chuyển bản trên máy Long

1. Clone nhánh `main` vào `C:\Users\ngogi\lc-cues` theo đường dẫn đã chốt cho máy Long. Bản dùng hằng ngày chỉ kéo mã nguồn từ GitHub. Chạy `radar\Cai-dat.bat` sau khi PR đóng gói đã vào `main`.
2. Khi Radar cũ rảnh, tắt app và các cửa sổ trình duyệt do Radar mở. Chép dữ liệu từ `E:\Long\05_Code\T O O L S\lc-radar\data` vào `C:\Users\ngogi\lc-cues\radar\data` khi đích còn trống. Có thể bỏ qua bộ nhớ đệm trình duyệt tự tạo lại. Giữ SQLite, ảnh, cấu hình và các tệp hồ sơ đăng nhập trong bản sao. Git bỏ qua thư mục dữ liệu.
3. Chạy `radar\Chay-LC-Radar.bat` trong bản clone. Kiểm tra Kho, Chờ lên bài và phiên đăng nhập trước khi tiếp tục vận hành. Chỉ mở một bản Radar tại một thời điểm. Giữ nguyên thư mục cũ ít nhất hai tuần kể từ ngày chuyển bản. Nếu quay lại sau khi đã làm việc trên bản mới, sao lưu dữ liệu mới phát sinh trước.

### Cài đặt và cập nhật

- `radar\Cap-nhat.bat` chỉ cập nhật nhánh `main` bằng fast-forward. Chạy `npm ci --omit=dev` khi lockfile đổi hoặc thư viện còn thiếu. Sau khi mọi bước thành công, script tạo `data/khoi-dong-lai.flag` để Radar tự khởi động lại khi rảnh.
- `Cai-dat.bat` kiểm tra Firebase CLI. Nếu máy thiếu CLI, cài một lần bằng `npm install -g firebase-tools` và dùng `firebase login` với tài khoản có quyền trên dự án LC Cues. Cấu hình và đăng Hosting thực hiện ở Bước 9.
- Mở Radar bằng `Chay-LC-Radar.bat` để chạy trực tiếp bằng Node. Bản clone bỏ bộ tạo file `.exe`.

## Bước 8 – Phát hành (kế hoạch)
- Phiên bản theo `MAJOR.MINOR.PATCH` trong `radar/package.json`; catalog lần đầu là **v5.0.0**.
- Mỗi lần gộp vào `main` có đổi phiên bản: tạo tag `vX.Y.Z` và GitHub Release, nội dung lấy từ mục đầu `HUONG-DAN.md`.
- Bỏ thói quen tạo thư mục `_backup-vX` (git đã giữ lịch sử); muốn quay lại bản cũ: `git checkout vX.Y.Z`.

## Bước 9 – Deploy (kế hoạch)
1. `firebase hosting:sites:create lccues --project lc-cues`. Nếu tên bị lấy: dùng site mặc định `lc-cues` (→ `lc-cues.web.app`), ghi vào `catalogSite`.
2. `firebase target:apply hosting catalog <site> --project lc-cues` trong `radar/`.
3. Lần deploy đầu bấm tay "Cập nhật web ngay" trong Radar, Long kiểm tra trên điện thoại, rồi bật `catalogOn`.
4. Site `lc-cues` (web lịch đăng cũ, không xoá được vì là site mặc định): deploy một trang chuyển hướng sang web catalog mới. Xoá site `lc-cues-catalog` bằng `firebase hosting:sites:delete lc-cues-catalog`.
5. Tên miền riêng (CHƯA CHỐT, ví dụ `lccues.com`): mua xong thì thêm trong Firebase Console → Hosting → Add custom domain, trỏ DNS theo hướng dẫn, cập nhật `og:url`.

## Bước 10 – Bảo trì
- Chân trang web ghi giờ tạo bản đã đăng theo giờ Việt Nam. Radar ghi riêng giờ kiểm tra thành công, kể cả khi web không đổi.
- Radar cảnh báo sau 24 giờ kể từ khi phát hiện nội dung web mới mà chưa đăng được. Cảnh báo biến mất khi đăng thành công hoặc kiểm tra thấy web đã khớp.
- Trong Firebase Console, mở **Hosting → Usage** để xem dung lượng và lưu lượng truyền của cả dự án. Gói miễn phí có 10 GB lưu trữ và 10 GB truyền dữ liệu mỗi tháng. Mỗi quý, kiểm tra các bản cũ. Nếu gần hạn mức lưu trữ, giữ bản đang chạy và bản dự phòng để quay lại trước khi dọn bản cũ. Xem [hạn mức Firebase Hosting](https://firebase.google.com/docs/hosting/usage-quotas-pricing) và [cách quản lý bản đã đăng](https://firebase.google.com/docs/hosting/manage-hosting-resources).
- Hằng tháng, trong `radar/` chạy `npm outdated` để rà `sharp` và `playwright-core`. So `firebase --version` với `npm view firebase-tools version` vì CLI được cài toàn cục. Đưa cập nhật thư viện qua PR riêng và đợi CI xanh. Kiểm tra CLI với bản xem thử trước khi dùng cho site chính.
- Khi Notion đổi tên hoặc kiểu cột, Radar báo tên cột cần sửa và giữ bản web đang phục vụ.

## Đồng bộ giá Notion → Đăng bài (v5.1.0, nhánh `feat/price-sync`)
- **Nguồn giá khi đăng:** cột "Giá bán đề xuất" của Kho Notion → `items.price` (đồng bộ Kho sẵn có). Mỗi lần đổi ghi vào bảng `item_price_log` (giá cũ, giá mới, giờ). Không bao giờ đọc giá thu.
- **Ô giá** trong caption, bình luận đầu, câu up: `{giá}` = `priceLong` (2m5, 1m8, 950k), `{giá mx}` = `priceSpin` của bản nháp (1mx nhỏ, 1mx trung, 9xxk, thêm "chưa tới 1m" cho 900k–999k). Điền lúc đăng (`src/price-sync.js`, `PostStore.captionFor`), không lúc lưu.
- **Caption cũ gõ giá tay:** `convertText` chỉ đổi chỗ khớp đúng giá Kho hiện tại; chỗ khác giá để Long tự xem. Nút ở dòng cảnh báo "Giá gõ tay" gọi `POST /api/post/price-convert`.
- **Bài đã lên Facebook:** không sửa. `ppost.priceAt` lưu giá lúc đăng; cảnh báo "Giá đã đổi" đếm bài 30 ngày gần đây còn ghi giá cũ. Không thêm thao tác Facebook nào.
- Caption có ô giá mà món chưa có giá: không đăng, ghi lỗi. Giá vừa đổi giữa lúc soạn và lúc bấm Đăng: dừng nhóm đó, lượt sau đăng giá mới.
- **Web Catalog:** giữ nguyên, vẫn lấy cột "Giá bán" của database Catalog. CHƯA CHỐT: có cho web lấy giá Kho luôn không (khi đó cột Catalog chỉ dùng khi Kho trống).

## Ràng buộc chung
- Không bao giờ đưa giá thu, tên khách hay ghi chú nội bộ lên web. Web chỉ đọc database Catalog và trạng thái Còn hàng/Đã bán.
- Không tự động hóa Facebook.
- Mỗi lần sửa Radar: chạy `npm test`, tăng số phiên bản trong `package.json`, ghi mục mới ở đầu `HUONG-DAN.md`, giữ bản cũ trong `_backup-vX.Y.Z`. Sửa xong tạo file `data/khoi-dong-lai.flag` để Radar tự khởi động lại.
- Giải thích cho Long bằng tiếng Việt, ngắn gọn.

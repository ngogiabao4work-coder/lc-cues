# Làm lại "Bài tổng": nhanh, chỉnh caption từng món, ảnh nét trên Facebook

Tài liệu bàn giao để **một người khác (người hoặc AI) làm lại tính năng Bài tổng** trong LC Radar.
Viết ngày 21/12/2026, dựa trên code ở commit `3c499fe` (Radar **5.38.1**) và dữ liệu thật trên máy của Long.
Số dòng code chỉ để tham khảo, vì code sẽ đổi. Tìm theo **tên hàm**.

> Đọc trước khi làm: `AGENTS.md` ở gốc repo (luật an toàn, tăng phiên bản, `HUONG-DAN.md`, `npm test`).
> Repo **public**: tuyệt đối không commit dữ liệu thật (`radar/data/`, ảnh Drive, giá thu, tên/số điện thoại khách, token, cookie).

---

## 0. Tóm tắt

Long dùng "Bài tổng" để đăng **nhiều món trong một bài Facebook**: ảnh các món ghép thành 1–4 khung, caption có danh sách đánh số `{ds}`.
Long đang gặp 3 vấn đề:

| # | Long gặp | Nguyên nhân gốc (đã xác minh trong code) |
|---|---|---|
| A | **Mở hộp thoại Bài tổng rất lag** | Ảnh thu nhỏ 72×90 px lại tải **nguyên ảnh gốc** (2–5 MB/ảnh) và trình duyệt **không được cache** (`no-store`). Mỗi lần tick ảnh hoặc đổi thứ tự, danh sách món bị vẽ lại toàn bộ, kéo theo tải lại toàn bộ ảnh gốc. Mỗi lần thêm, bỏ hoặc đổi thứ tự món, khung xem trước Facebook ghép lại ảnh từ **ảnh gốc full-size**. Thêm món thì **vẽ lại cả hộp thoại**. Ảnh của từng món được đọc **tuần tự**. |
| B | **Không chỉnh được chi tiết caption** | `{ds}` sinh cứng mỗi món 1 dòng `"<n>. <tên Kho> · <giá>"` (`dsLines`). Không sửa được tên hiển thị, không thêm ghi chú hay tình trạng từng món, không đổi mẫu dòng. Có sẵn `items.webSpec` và ghi chú caption trong Drive (`readCaptionNote`) mà chưa dùng. |
| C | **Ảnh bị giảm độ phân giải** | (1) Xem trước chỉ hiện **ảnh 600 px** (khung FB) hoặc **scale 0.5** (nút "Xem trước"), nhìn mờ. (2) Bài tổng cũ lưu khung **1080×1350 JPEG 0,15 MB** (bài #30 trên máy Long). (3) Khung chuẩn 2048×2560 lớn hơn mức 2048 px Facebook giữ lại, nên FB tự thu nhỏ và nén lại (5.38.0 đã tạm xử lý lúc đăng). (4) Nhồi nhiều ảnh vào 1 khung thì mỗi ảnh còn rất ít điểm ảnh: 24 ảnh/khung chỉ còn khoảng 370×370 px mỗi ảnh. |

**Mục tiêu:** viết lại luồng Bài tổng sao cho:
- mở và chỉnh **mượt** (có số đo cụ thể ở mục 7);
- caption **chỉnh được tới từng món**;
- ảnh lên Facebook **nét nhất có thể** trong giới hạn của Facebook;
- **không** làm hỏng lịch đăng, giới hạn an toàn, giá tự đồng bộ, logo và ký gửi.

---

## 1. Bối cảnh nghiệp vụ (đọc để hiểu Long cần gì)

- Long bán gậy billiards cũ (ngọn, chuôi, nhảy, phá, bao…). Kho nằm ở **Notion** (đồng bộ vào bảng `items`), ảnh nằm ở **Google Drive** (thư mục `Kho/<loại>/<STT tên món>/...`), hàng ký gửi nằm ở `SGC/...`.
- Radar tự đăng bài vào khoảng 150 nhóm Facebook bằng 3 tài khoản: `ba` (Bá Long), `gb` (Gia Bảo), `er` (Eric Ngô). Mỗi tài khoản có **giọng caption riêng**. Caption dùng **spintax** `{a|b}`.
- **Bài tổng** = 1 bài chứa nhiều món (tối đa 24 món, mỗi món tối đa 4 ảnh). Khách hỏi bằng **số thứ tự** ("lấy số 3").
- Giá **luôn lấy theo Kho Notion lúc đăng** (`{giá}`, `{giá mx}`, trong `{ds}` cũng vậy). Long viết giá kiểu `1mx`, `2m5`, `1mx trung`. Caption **không được dùng chữ "hình" hay "video"** (`postBanned`).
- Món trong bài tổng mà **đã bán** thì bài tạm dừng, Long bấm "Bỏ món đã bán và ghép lại" (`rebuildTong`).
- Bài tổng và bài lẻ của **cùng một món** không được lên **cùng nhóm trong cùng ngày** (`tongClash`).

---

## 2. Bản đồ code hiện tại

### 2.1 Giao diện
| Tệp | Vai trò |
|---|---|
| `public/post-tong.js` (khoảng 276 dòng) | Toàn bộ UI Bài tổng: danh sách (`list`), hộp thoại tạo/sửa (`open` → `draw` → `drawMembers`), chọn món (`pickList`, gom nhóm `groupControl`), chọn ảnh (checkbox), xem trước khung ghép (`preview` → `POST /api/post/collage/preview`), caption từng acc (textarea + `captionPrices.show` + `POST /api/post/preview`), lưu (`save` → `POST /api/post/job`). |
| `public/fb-frame.js` | Khung "giả Facebook" xem trước bài. Mỗi lần sửa → `POST /api/post/fb-preview` (debounce 300 ms, `fb-frame-calib.js`). |
| `public/random-caption.js`, `public/random-caption-ui.js` | "Random caption", có chế độ bundle (`openBundle`) chèn `{ds}` / `{ds chi tiết}`. |
| `public/caption-prices.js` | Báo "giá gõ tay" chưa thành ô giá. |
| `public/index.html` | Nút `data-pt-new`, `<script src="/post-tong.js">`, CSS chung. |

### 2.2 Máy chủ
| Chỗ | Vai trò |
|---|---|
| `server.js` `'POST /api/post/collage/preview'` | Ghép **từ ảnh gốc Drive** với `scale:.5`, trả **base64 JPEG trong JSON** (nặng). |
| `server.js` `'GET /api/post/drive-photos'` → `src/drive.js postFolderPhotos` | Liệt kê tên ảnh trong thư mục của món. **Không trả kích thước ảnh.** |
| `server.js` route `/drive-photo` | Trả **nguyên tệp gốc**, header `Cache-Control: private, no-cache` (trong khi `send()` mặc định là `no-store`). **Không có bản thu nhỏ, không có ETag.** |
| `server.js` `'POST /api/post/preview'` | Đổi giá gõ tay, `fillDs`, đếm spintax, trả 3 mẫu. Nhẹ. |
| `server.js` `'POST /api/post/fb-preview'` → `src/fb-preview.js preview/imageList` | Với bài tổng: **ghép collage từ ảnh gốc** (`makeCollage(...,{scale:.5,lossless:true})`), rồi `watermark.render(...,{maxSide:600})`. Có cache theo key (stat của mọi tệp + wm + frames), nhưng **đổi món, ảnh hoặc thứ tự là ghép lại từ đầu**. |
| `server.js` `'POST /api/post/job'` → `PostStore.saveTong` → `buildCollage` | Kiểm tra món, ghép **khung PNG lossless 2048×2560** (`collage.REVISION = 2`), chuyển vào `media/<id>/tong-<uuid>-<k>.png`, lưu `pjob.collage = {frames, files, builtAt, sig, revision}`. |
| `server.js` `'POST /api/post/job/rebuild'` → `rebuildTong` | Bỏ món đã bán, đánh số lại, ghép lại. |

### 2.3 Lõi
| Tệp / hàm | Vai trò |
|---|---|
| `src/collage.js` | `makeCollage(files,{frames,width=2048,height=2560,gap=12,bg,numbers,order,scale,lossless})`. Bố cục dạng "justified rows" bằng quy hoạch động (`bestRows`, `layout`), giữ tỉ lệ ảnh (`fit:'contain'`), viền champagne, huy hiệu số (`badge`). `splitEven` chia món vào các khung theo **số ảnh**, không theo món. |
| `src/poster.js` `dsLines(j, detail)` / `fillDs` | `{ds}` → `"n. tên · giá mx"`, `{ds chi tiết}` → giá đầy đủ. Tên = `items.name`. |
| `src/poster.js` `captionFor(j, acc)` | Bài tổng: `fillDs` rồi `PriceSync.fillPrices`. |
| `src/poster.js` `collageFiles`, `collageSig`, `upgradeCollage` | Đường dẫn ảnh Drive và chữ ký. `upgradeCollage`: lúc đăng, nếu `collage.revision !== REVISION` thì thử ghép lại từ Drive (chữ ký khớp thì dùng, lệch thì dùng bản cũ và ghi cảnh báo). |
| `src/poster.js` `AccountRunner.prepareImages` | Lúc đăng: nâng cấp khung cũ, chèn logo (`watermark.apply`), **5.38.0**: xuất đúng 2048 px cạnh dài (`watermark.fbReady`). |
| `src/watermark.js` | `render(src,out,opts,{maxSide})`, `apply`, `fbReady`, `needsFb`. `FB_SIDE = 2048`. |
| `src/poster.js` `soldMembers`, `tongIssue`, `tongClash`, `jobItems`, `tongMix` | Luật nghiệp vụ, **giữ nguyên**. |

### 2.4 Dữ liệu
- `pjob` (một bài đăng): `kind='tong'`, `members` (JSON `[{itemId, n, photos:[relPathDrive...]}]`), `captions` (JSON `{acc: text}`), `images` (tên tệp trong `media/<id>/`), `collage` (JSON), `wm` (logo riêng bài), `lists`, `ignoredPrices`, `extraPrices`…
- `items` (Kho Notion): `id,name,status,cost,price,url,keys,keysMine,updatedAt,notionPosted,notionSaleStatus,soldPrice,saleDate,customerIds,customerPending,stt,webSpec,priceUp,priceWeb`.
  **`webSpec`** = thông số đăng web, nguồn tốt để gợi ý ghi chú từng món.
- Ảnh đã ghép: `data/media/<jobId>/tong-*.png|jpg`. Cache xem trước: `data/media/<jobId>/fbprev/`.
- Thư mục data trên máy Long giờ ở **`E:\Long\LC-Radar-data`** (`radar/data-dir.txt`, 5.36.0). Lấy đường dẫn bằng `require('./src/data-dir').resolveDataDir()` hoặc `DATA_DIR` / `MEDIA_DIR` sẵn có. **Không ghi cứng `radar/data`.**

### 2.5 Test liên quan (phải cập nhật hoặc giữ xanh)
`test/test-tong.js`, `test/test-collage.js`, `test/test-fb-preview.js`, `test/test-watermark.js`, `test/test-v538-post.js`.
Một số test đang **khẳng định đúng hành vi cũ** (ví dụ "khung PNG 2048×2560", "cache 600px"). Khi đổi thiết kế thì sửa test theo đặc tả mới, **không xoá cho qua**.

---

## 3. Bằng chứng đo trên máy Long (21/12/2026)

- Bài tổng #30 "Bài tổng 8 món", lưu 20/12 19:03: `media/30/tong-7efaad91-...-1.jpg` = **1080×1350, 149.765 byte**, `collage` **không có `revision`** (bản cũ trước 5.31). Caption `ba`: `"{Mời anh em xem qua|Anh em tham khảo} danh sách bên em.\n{ds}\n{Ưng số nào anh nhắn em số đó nhé.|...}"`. Mỗi món 1 ảnh.
- Ảnh Drive và ảnh ký gửi: **3024×3024 tới 5712×4284 px, 1,4–4,8 MB/ảnh** (ví dụ ký gửi #28 "Tarik Sakura" `IMG_6771.jpg` 4284×5712, 4,81 MB). Ảnh Kho đã qua app (`mx*.jpg`) thường 1536×2048 hoặc 2048×2048, 0,2–0,7 MB.
- Một bài tổng 24 món × 4 ảnh = **96 ảnh gốc khoảng 200–400 MB**. Đó là lượng dữ liệu hộp thoại tải về chỉ để hiện ảnh thu nhỏ, và lượng máy chủ phải giải mã mỗi lần ghép xem trước.
- `send()` trong `server.js` đặt mặc định `Cache-Control: no-store`, riêng `/drive-photo` đặt `private, no-cache`, không có ETag/Last-Modified. Kết quả là trình duyệt **tải lại toàn bộ** mỗi lần `drawMembers()` gán lại `innerHTML`.
- Facebook giữ ảnh tối đa **2048 px cạnh dài**. Ảnh lớn hơn thì FB tự thu nhỏ và nén lại. Khuyến nghị phổ biến: xuất 2048 px, sRGB, JPEG chất lượng khoảng 80–90, làm sắc nhẹ khi thu nhỏ. Tham khảo:
  - https://havecamerawilltravel.com/photographer/images-photos-facebook-sizes-dimensions-types
  - https://havecamerawilltravel.com/facebook-profile-picture/
  - https://www.naturettl.com/upload-photos-facebook-best-quality-possible/

  Đây là kinh nghiệm cộng đồng, **không phải tài liệu chính thức của Meta**. Phải tự kiểm chứng (mục 7.3).

---

## 4. Yêu cầu

### 4.1 Chức năng (giữ nguyên)
1. Chọn 1–24 món còn hàng, mỗi món 1–4 ảnh từ thư mục Drive của món (bài ký gửi: thư mục `srcDir`).
2. Thứ tự món = số trên ảnh = số trong `{ds}`. Đổi thứ tự được.
3. 1–4 khung ảnh ghép, có huy hiệu số, giữ tỉ lệ ảnh (không cắt mất cây gậy).
4. Caption **riêng từng tài khoản**, có spintax, `{giá}` / `{giá mx}` / `{ds}` / `{ds chi tiết}` vẫn hoạt động. Bài đang có giữ nguyên caption, **migration không làm đổi chữ đã đăng**.
5. Gom nhóm theo hãng / tầm giá (`/api/post/insights?key=bundle-options`) và Random caption cho bài tổng vẫn dùng được.
6. Danh sách nhóm đăng (`lists`), bật/tắt, xoá, "Bỏ món đã bán và ghép lại", tạm dừng khi có món bán. Mọi luật `tongIssue` / `tongClash` / giới hạn an toàn giữ nguyên.
7. Logo (`watermark`): khung ghép được chèn logo theo cấu hình chung hoặc riêng bài như hiện tại.
8. Khung giả Facebook (`fb-frame`) vẫn xem được bài tổng.

### 4.2 Chức năng mới
**B1. Chi tiết từng món trong caption.**
- Mỗi món trong bài tổng có thêm các trường **tuỳ chọn**:
  - `label`: tên hiển thị trong caption. Mặc định là `items.name`. Sửa được, ví dụ "Ngọn Revo 12.4 Radial" thành "Revo 12.4 radial lướt".
  - `note`: ghi chú hoặc tình trạng ngắn của món, **cho phép spintax**. Nút "Gợi ý" lấy từ `items.webSpec` hoặc ghi chú caption Drive (`readCaptionNote`); Long sửa rồi mới lưu.
  - `showPrice`: hiện hoặc ẩn giá của món trong danh sách (mặc định hiện).
- **Mẫu dòng** (`lineTemplate`) cho cả bài, mặc định giống hiện tại: `{số}. {tên}{ · {giá mx}}{ — {ghi chú}}`. Phần trong `{ · …}` tự bỏ khi trống. Có vài mẫu dựng sẵn để chọn, ví dụ:
  - `{số}. {tên} · {giá mx}`
  - `{số}. {tên} — {ghi chú} · {giá mx}`
  - `#{số} {tên}\n   {ghi chú}\n   Giá: {giá mx}`
- `{ds}` dùng `lineTemplate`. `{ds chi tiết}` như cũ nhưng giá đầy đủ. Bài cũ không có `lineTemplate` thì ra **đúng chữ như hiện tại** (bắt buộc có test).
- Giá trong dòng **vẫn lấy từ Kho lúc đăng** (không lưu số cứng vào `note`). Nếu Long gõ giá tay vào `note` thì cảnh báo giống `captionPrices` hiện tại.
- Chữ cấm (`hình`, `video`) và `capIssues` được kiểm cả `label` / `note`.
- Chỉnh từng món ngay trong thẻ món, có **xem trước dòng `{ds}` của món đó** cập nhật tức thì ở phía trình duyệt (không gọi máy chủ mỗi phím).

**B2. Chế độ ảnh** (cần Long chốt mặc định, xem mục 9):
- **Khung ghép** (như hiện tại): 1–4 khung.
- **Khung mục lục + ảnh chi tiết**: khung 1 là ảnh ghép có số (mục lục), sau đó là **ảnh rõ của từng món** (ảnh đầu của mỗi món, đóng số góc ảnh), xuất 2048 px. Giới hạn tổng số ảnh mỗi bài (đề xuất ≤ 12, cấu hình được) để tải lên nhanh và ít rủi ro.
- App **gợi ý số khung** theo mật độ: mỗi khung nên ≤ 6 ảnh, tối đa 9 ảnh. Vượt quá thì cảnh báo "Ảnh mỗi món sẽ nhỏ, nên tăng số khung hoặc dùng chế độ mục lục". Hiện cảnh báo kèm **kích thước hiệu dụng mỗi ảnh** (ví dụ "mỗi ảnh khoảng 540×540 px sau khi lên Facebook").

### 4.3 Phi chức năng
- **Hiệu năng (đo được):** xem mục 7.1.
- **Chất lượng ảnh:** khung xuất **đúng 2048 px cạnh dài**. Khung 4:5 là **1638×2048**, khung vuông (nếu chọn) là **2048×2048**. Nén JPEG **một lần duy nhất** từ bản gốc khi đăng (không nén chồng nhiều lần). Thu nhỏ bằng Lanczos3, làm sắc nhẹ (unsharp sigma khoảng 0.5–0.7) khi thu nhỏ hơn 1.3 lần. Màu sRGB, bỏ EXIF.
- **An toàn:** không thêm thao tác Facebook mới. Số ảnh mỗi bài không vượt mức đang dùng ở bài lẻ (tối đa 30 theo `fb-preview`). Đăng nhiều ảnh hơn có thể chậm, cần đo thời gian tải lên.
- **Bền:** lưu bài tổng là **nguyên tử** như `buildCollage` đang làm (stage → rename → COMMIT; lỗi thì dọn). Hai cửa sổ cùng sửa thì vẫn báo 409 như hiện tại.
- **Không chặn luồng máy chủ:** ghép ảnh nặng không được làm các API khác (lịch, nút Tắt app) đứng. Dùng hàng đợi giới hạn 1–2 việc ghép cùng lúc (sharp chạy trong threadpool của libuv, nhưng 96 ảnh 5 MB vẫn tốn RAM: giới hạn `sharp.concurrency()` / số ảnh giải mã song song).

---

## 5. Thiết kế đề xuất

### 5.1 Ảnh thu nhỏ có cache (giải quyết phần lớn lag)
- Endpoint mới `GET /drive-thumb?dir=&f=&w=` với `w ∈ {160, 320, 640, 1280}`:
  - Giữ nguyên kiểm tra an toàn đường dẫn như `drivePhotoFile` (không cho ra ngoài thư mục Drive gốc).
  - `sharp(src,{limitInputPixels}).rotate().resize(w,w,{fit:'inside',withoutEnlargement:true,fastShrinkOnLoad:true}).jpeg({quality:80,mozjpeg:true})`.
  - Cache đĩa: `DATA_DIR/thumbs/<sha1(realPath|size|mtimeMs|w)>.jpg`. Có sẵn thì trả luôn. Dọn tệp không dùng hơn 30 ngày trong `db.cleanup` hoặc việc dọn định kỳ.
  - Header: `Cache-Control: private, max-age=31536000, immutable` (URL đã chứa `v=<mtimeMs>`) và `ETag`.
  - Dùng chung cho Bài tổng, chọn ảnh bài lẻ (`pe_photo_list`), bìa danh sách (`row.cover`), Kho… **Đừng chỉ sửa riêng Bài tổng.**
- `GET /api/post/drive-photos` trả thêm cho mỗi ảnh: `w, h` (đã xoay theo EXIF), `size`, `mtimeMs`, `thumb` (URL). Kích thước đọc bằng `sharp().metadata()`, có cache theo `path|mtime|size` trong bộ nhớ hoặc SQLite (bảng `photo_meta`).
- Thêm biến thể **gộp nhiều món một lần**: `GET /api/post/drive-photos?itemIds=a,b,c`. Phía trình duyệt đọc **song song có giới hạn** (ví dụ 4 cùng lúc), thay cho vòng `await` tuần tự hiện tại.

### 5.2 Giao diện không vẽ lại cả khối
- Viết lại `post-tong.js` theo kiểu **trạng thái và vẽ từng phần**:
  - thêm hoặc bỏ món thì chỉ thêm hoặc xoá **thẻ của món đó**;
  - tick ảnh thì chỉ đổi lớp hoặc độ mờ của ảnh đó;
  - đổi thứ tự thì di chuyển node (không `innerHTML` lại cả danh sách).
- Danh sách chọn món: giữ `slice(0,60)` hoặc ảo hoá. Ô tìm kiếm debounce khoảng 120 ms.
- Ảnh thu nhỏ: `<img loading="lazy" decoding="async" width height src="/drive-thumb?...&w=160">`, phóng to thì dùng `w=1280`.
- **Kéo thả** để đổi thứ tự món (giữ nút ▲▼ cho bàn phím). Kéo thả ảnh trong món để chọn ảnh đại diện.
- Bố cục hộp thoại 3 cột trên màn rộng: **Món** | **Ảnh và chi tiết từng món** | **Xem trước** (khung ghép + caption + khung Facebook). Màn hẹp thì xếp dọc. Tham khảo `docs/ui-audit.md` và các biến CSS sẵn có (`--s1`, `--fs-sm`…).

### 5.3 Xem trước khung ghép tức thì ở trình duyệt
- Tách thuật toán bố cục `bestRows` / `layout` / `splitEven` của `src/collage.js` ra một module **dùng chung được ở cả Node và trình duyệt** (giống cách `public/fb-frame.js` dùng `typeof module==='object'`), ví dụ `public/collage-layout.js`. `src/collage.js` `require` lại module này để **một nguồn sự thật duy nhất**, bố cục xem trước và bản đăng trùng khít.
- Trình duyệt có tỉ lệ ảnh (từ `w,h` ở 5.1) thì tự tính ô và vẽ lên `<canvas>` bằng **ảnh thumb 640**, kèm viền và huy hiệu số giống bản thật. Cập nhật **ngay** khi tick ảnh, đổi thứ tự hay đổi số khung, không cần gọi máy chủ.
- Nút **"Xem bản đăng thật"** gọi máy chủ ghép **đúng như lúc đăng** (1638×2048, có logo) cho 1 khung đang xem, trả **URL tệp** (không base64 trong JSON) để Long phóng to soi nét. Dùng cache theo chữ ký.
- `fb-frame` khi xem bài tổng: dùng ảnh canvas hoặc ảnh "bản thật" mới nhất, **không** tự ghép từ ảnh gốc mỗi lần sửa caption. Tách gọi `fb-preview` thành 2 phần: **chữ** (rẻ, gọi theo debounce) và **ảnh** (chỉ khi ảnh đổi, dùng cache). Hiện `imageList` đã có cache theo key nhưng vẫn `stat` toàn bộ tệp mỗi lần, và mỗi lần đổi món thì ghép lại từ đầu bằng ảnh gốc.
- Bỏ endpoint `POST /api/post/collage/preview` (base64 JPEG scale .5) hoặc chuyển sang dùng chung cơ chế "bản đăng thật".

### 5.4 Ảnh xuất cho Facebook
- Đổi kích thước khung trong `src/collage.js`: `WIDTH=1638, HEIGHT=2048` cho 4:5 (hoặc `2048×2048` nếu Long chọn vuông). Tăng `REVISION` lên 3 để bài cũ được ghép lại từ Drive lúc đăng (`upgradeCollage`) và lúc mở sửa.
  - Lề `pad`, `gap`, độ dày viền, cỡ huy hiệu số đang tính theo `width`, cần kiểm lại cho đẹp ở 1638 px.
  - Ảnh con resize bằng `kernel:'lanczos3'` (đã có), **thêm làm sắc nhẹ** cho ô bị thu nhỏ hơn 1.3 lần.
- Lưu bản gốc khung dạng **PNG lossless** đúng kích thước đăng (như hiện tại, nhưng 1638×2048). Lúc đăng, `watermark.apply` chèn logo và nén **JPEG một lần** (`JPEG = {quality: 92, chromaSubsampling:'4:4:4'}` hoặc 90 với mozjpeg, đo dung lượng). `fbReady` (5.38.0) sẽ không phải thu nhỏ nữa.
- Chế độ **mục lục + chi tiết** (B2): ảnh chi tiết của món lấy **trực tiếp ảnh gốc Drive** → `render(...,{maxSide:2048})` → đóng huy hiệu số góc trên trái (tái dùng `badge`) → logo theo cấu hình. Thứ tự: khung mục lục trước, chi tiết theo số.
- Cảnh báo mật độ: `hiệu dụng ≈ sqrt(1638*2048 / số_ảnh_trong_khung)` px mỗi ảnh. Dưới khoảng 500 px thì cảnh báo vàng, dưới khoảng 380 px thì cảnh báo đỏ.

### 5.5 Mô hình dữ liệu
```jsonc
// pjob.members (bài tổng) – thêm trường tuỳ chọn, bài cũ không có vẫn chạy như cũ
[{ "itemId": "...", "n": 1, "photos": ["Kho/6. Bao/053 .../IMG_6015.JPG"],
   "label": "Bao Crical trắng",          // tuỳ chọn, mặc định items.name
   "note": "{lướt|đẹp} 95%, khoá kéo êm", // tuỳ chọn, cho spintax
   "showPrice": true }]                   // tuỳ chọn, mặc định true
// pjob.collage – thêm
{ "frames": 2, "files": [...], "sig": "...", "revision": 3,
  "mode": "khung" | "muc-luc",            // B2
  "lineTemplate": "{số}. {tên}{ · {giá mx}}{ — {ghi chú}}",
  "size": "4x5" | "vuong" }
```
- Không cần đổi lược đồ SQLite (đều là JSON trong cột sẵn có). Nếu thêm bảng `photo_meta` hoặc `thumbs` thì tạo bằng `CREATE TABLE IF NOT EXISTS` trong khởi tạo, giống các migration nhỏ trong `PostStore`.
- `saveTong` kiểm tra: `label` ≤ 80 ký tự, `note` ≤ 300 ký tự, không xuống dòng thừa, áp `capIssues` và chữ cấm. `lineTemplate` chỉ được chứa các token cho phép.
- `dsLines(j, detail)` đọc `lineTemplate` / `label` / `note` / `showPrice`. **Bắt buộc có test**: bài không có trường mới thì chuỗi ra **y hệt** hiện tại.
- `signature` hay `sig` của khung **không** phụ thuộc `label`/`note` (đổi chữ không ghép lại ảnh).

### 5.6 Lưu và ghép không làm đơ app
- Ghép khi lưu: đưa vào **hàng đợi ghép** (1 việc mỗi lần). API `POST /api/post/job` trả về khi xong (giữ tính nguyên tử) **hoặc** đổi sang trả `{jobId, pending:true}` rồi UI hỏi trạng thái. Chọn cách nào cũng phải giữ bảo đảm "lỗi giữa chừng không để bài dở dang" (test `ghép lỗi giữa các khung...`).
- Thời gian ghép ghi qua `timedJob(db,'tong.build',...)` để `Khám tổng quát` (`npm run kham`, `src/doctor.js`) thấy được.
- Khi đang ghép: nút **Tắt app** vẫn phải tắt ngay (luật trong `AGENTS.md`). Ghép dở thì bỏ, bài cũ giữ nguyên.

---

## 6. Kế hoạch làm (chia nhỏ để review từng bước)

1. **Đo trước khi sửa:** thêm số đo thời gian (`timedJob` phía máy chủ, `public/lag.js` / `/api/perf/report` phía UI) cho mở hộp thoại, thêm món, tick ảnh, gõ caption, xem trước, lưu. Ghi số nền với một bài 24 món × 4 ảnh **giả** (tạo ảnh bằng sharp trong test, không dùng ảnh thật).
2. **Ảnh thumb + metadata** (5.1) và đổi mọi chỗ hiện ảnh Drive nhỏ sang thumb. Viết test cho an toàn đường dẫn, cache và header.
3. **Module bố cục dùng chung** (5.3, phần thuật toán) và test bố cục trình duyệt khớp `makeCollage` (so `cells`).
4. **Viết lại UI `post-tong.js`** (5.2 + canvas xem trước). Giữ đủ chức năng 4.1.
5. **Caption từng món** (B1): dữ liệu, `dsLines` mới, UI thẻ món, gợi ý từ `webSpec` / ghi chú Drive, kiểm chữ cấm, test tương thích ngược.
6. **Kích thước xuất 2048** (5.4), `REVISION=3`, cảnh báo mật độ, "Xem bản đăng thật".
7. **Chế độ mục lục + chi tiết** (B2), làm sau khi Long chốt.
8. Hàng đợi ghép (5.6), dọn endpoint cũ, cập nhật `fb-preview` cho bài tổng.
9. Cập nhật `HUONG-DAN.md` (mục phiên bản: Long đọc được, không thuật ngữ khó), tăng phiên bản theo `AGENTS.md`, `npm test` xanh.

Mỗi bước là một bản nhỏ đăng được. Không gộp tất cả vào một commit khổng lồ.

---

## 7. Tiêu chí nghiệm thu

### 7.1 Hiệu năng (máy của Long, bài 24 món × 4 ảnh, ảnh Drive 3–5 MB)
| Thao tác | Hiện tại (ước, cần đo ở bước 1) | Mục tiêu |
|---|---|---|
| Mở hộp thoại sửa tới lúc thấy đủ thumb | nhiều giây, tải hàng trăm MB | ≤ 1,5 s lần đầu, ≤ 0,5 s lần sau (cache) |
| Tick hoặc bỏ 1 ảnh, đổi thứ tự 1 món | tải lại toàn bộ ảnh + ghép lại xem trước FB | phản hồi ≤ 100 ms, canvas cập nhật ≤ 300 ms, **0 lần** gọi ghép ảnh gốc |
| Gõ caption | gọi `preview` + `fb-preview` | không giật (input ≤ 50 ms), mẫu cập nhật ≤ 500 ms |
| Thêm 1 món | vẽ lại cả hộp thoại, đọc ảnh tuần tự | ≤ 300 ms tới khi thấy thumb |
| Lưu (ghép 4 khung) | vài chục giây, không có tiến độ | có thanh tiến độ, ≤ 20 s, app không đơ |
| Bộ nhớ máy chủ khi ghép | chưa đo | tăng ≤ 600 MB, trả lại sau khi xong |

### 7.2 Chức năng
- Mọi mục ở 4.1 chạy như cũ, test cũ xanh (sửa test theo đặc tả mới khi đặc tả đổi có chủ đích).
- Bài cũ (không có `label`/`note`/`lineTemplate`, `collage.revision` 2 hoặc thiếu) mở ra, sửa, lưu, đăng được. Caption ra **y hệt** khi không chỉnh gì.
- Món bán → tạm dừng → "Bỏ món đã bán và ghép lại" giữ `label`/`note` của các món còn lại và đánh số lại đúng.
- Chữ cấm hay giá gõ tay trong `label`/`note` có cảnh báo.

### 7.3 Chất lượng ảnh
- Tệp gửi Facebook: đúng **1638×2048** (4:5) hoặc **2048×2048** (vuông), JPEG sRGB, nén đúng 1 lần từ PNG gốc khung.
- Kiểm chứng thật: Long đăng thử 1 bài tổng ở **một nhóm** (hoặc chế độ chạy thử có sẵn), tải lại ảnh từ Facebook (mở ảnh, "Tải xuống") và so kích thước. Ảnh tải về phải giữ **2048 px cạnh dài**, chữ số trên huy hiệu đọc rõ khi phóng to trên điện thoại. Ghi kết quả vào `HUONG-DAN.md`.
- Cảnh báo mật độ hiện đúng ngưỡng.

---

## 8. Rủi ro và lưu ý

- **Đổi kích thước khung** làm thay đổi bố cục bài đang chạy. `REVISION=3` sẽ ghép lại từ Drive lúc đăng. Nếu ảnh Drive đã đổi hoặc mất thì dùng bản lưu cũ (như `upgradeCollage` hiện tại) và ghi cảnh báo. **Không** chặn đăng vì lý do này.
- **Nhiều ảnh hơn mỗi bài** (chế độ mục lục) thì tải lên lâu hơn, dễ "Gõ chữ không đủ" hay quá thời gian ở `postToGroup`. Phải đo thời gian và giữ giới hạn số ảnh.
- **Thumb cache** có thể phình to. Phải dọn định kỳ và không đặt trong `radar/`.
- **Drive for desktop** có thể là ổ ảo, ảnh "chỉ trên mây". Đọc lần đầu chậm thì thumb phải có trạng thái "đang tải" và không làm treo cả danh sách.
- Hiện có **2 AI cùng sửa repo** (Claude và Codex). Luôn `git fetch` / `pull --rebase` trước khi đẩy. Phiên bản lấy số cao hơn số đang có trên `main`.
- Không đụng tới thư mục profile Chrome (`profile*`) và dữ liệu trong `E:\Long\LC-Radar-data`.

---

## 9. Câu hỏi cần Long chốt (trước bước 6–7)

1. **Khung mặc định:** 4:5 (1638×2048, chiếm nhiều chỗ trên bảng tin điện thoại) hay vuông (2048×2048)?
2. **Chế độ ảnh mặc định:** chỉ khung ghép như cũ, hay "khung mục lục + ảnh chi tiết từng món"? Tối đa bao nhiêu ảnh mỗi bài?
3. **Mẫu dòng `{ds}` mặc định:** giữ `n. tên · giá mx`, hay thêm ghi chú (`n. tên — ghi chú · giá mx`)?
4. **Ghi chú từng món:** dùng chung cho cả 3 tài khoản, hay mỗi tài khoản một ghi chú riêng (giọng khác nhau)? Đề xuất: **dùng chung**, vì giọng riêng đã nằm ở caption bao quanh.
5. Có cần **ẩn giá** từng món (món "ib giá") không?

---

## 10. Phụ lục: đoạn code then chốt hiện tại (để đối chiếu)

```js
// src/poster.js – {ds}
dsLines(j, detail = false) {
  return (j.members || []).map(m => { const it = this.memberInfo(m), price = PriceSync.validPrice(it.price);
    return `${m.n}. ${it.name}${price ? ' · ' + (detail ? PriceSync.exactLabel(price) : PriceSync.priceMx(price)) : ''}`; }).join('\n');
}
fillDs(text, j) { return String(text).replace(/\{\s*ds\s+chi\s+tiết\s*\}/giu, () => this.dsLines(j, true)).replace(/\{\s*ds\s*\}/giu, () => this.dsLines(j, false)); }
```
```js
// server.js – ảnh Drive gửi nguyên tệp, không cache
if (u.pathname === '/drive-photo') {
  const f = await drivePhotoFile(drive.root(), u.searchParams.get('dir') || '', u.searchParams.get('f') || '');
  if (!f) return send(res, 404, 'Không có', 'text/plain; charset=utf-8');
  return send(res, 200, await fs.promises.readFile(f), ..., { 'Cache-Control': 'private, no-cache' });
}
```
```js
// public/post-tong.js – tick 1 ảnh là vẽ lại toàn bộ danh sách món (và toàn bộ <img> ảnh gốc)
if (d.ptPhoto !== undefined) { ...; drawMembers(); return; }
// drawMembers(): box.innerHTML = S.members.map(... `<img src="/drive-photo?...">` ...)
```
```js
// src/collage.js
const WIDTH = 2048, HEIGHT = 2560, GAP = 12, REVISION = 2;   // 2560 > 2048: Facebook tự thu nhỏ
```
```js
// src/fb-preview.js – bài tổng: mỗi lần đổi món/ảnh/thứ tự → ghép lại từ ảnh gốc, rồi thu về 600 px để xem
const framesOut = await collage.makeCollage(inputs.map(i=>i.file), {frames, order:..., scale:.5, lossless:true});
await wm.render(input.file, preview, opts, {maxSide:600});
```

---

## 11. Việc đã làm sẵn liên quan (đừng làm lại)

- **5.38.0** (`watermark.fbReady`, `needsFb`, `render(...,{maxSide:2048})` trong `apply`): mọi ảnh gửi Facebook được thu về **≤ 2048 px cạnh dài**, làm sắc nhẹ khi thu nhỏ mạnh, logo chèn sau khi thu. Khung 2048×2560 hiện **được thu về 1638×2048 lúc đăng**. Khi đổi `collage.js` sang xuất thẳng 1638×2048 thì bước thu này thành không cần, nhưng **giữ `fbReady`** làm lưới an toàn cho ảnh lẻ và ảnh ký gửi.
- **5.31.0** (Codex): khung PNG lossless 2048×2560, `REVISION=2`, `upgradeCollage` lúc đăng.
- Lỗi đã biết của bài #30: bản lưu 1080×1350. Sau khi làm xong, mở bài và lưu lại (hoặc để `REVISION=3` tự ghép lại) là hết.

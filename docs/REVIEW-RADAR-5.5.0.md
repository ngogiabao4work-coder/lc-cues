# LC Radar 5.5.0 · Quản trị website

14/12/2026 · [Repo LC Cues](https://github.com/ngogiabao4work-coder/lc-cues) · [Bản đối chiếu 5.4.3](https://github.com/ngogiabao4work-coder/lc-cues/commit/f5c0b80f2f0f5bb0065f8adb063284b1c0b7f259)

## Sử dụng

Mở **Quản trị web** trong Radar trên máy tính. Các chức năng quản trị chạy trong app. Website khách xem chỉ nhận bản công khai. Không cần tạo tài khoản admin mới.

| Mục | Chức năng |
| --- | --- |
| Tổng quan | Số cây trong lần đăng gần nhất, số ảnh và cây thiếu thông tin trong bản trên máy, kết nối Kho, tự đăng và hoạt động gần đây. |
| Sản phẩm | Lọc, sửa thông số, giá web, ẩn hoặc hiện, chọn ảnh bìa, chép link. Thay đổi ô Kho cần xác nhận ghi Notion. |
| Ảnh và video | Xem ảnh thu nhỏ, mở cây cần đổi ảnh, kéo đổi thứ tự, ẩn ảnh, dán link video Drive, nối thư mục với Kho. |
| Giao diện | Phông, cỡ logo, màu nền, màu chữ, màu nền ảnh, số cột máy tính, số cây đã bán, hiện hoặc ẩn khối thu gậy. Nút Dùng màu kem đặt lại hai màu nền. |
| Trang chủ | Tiêu đề, lời giới thiệu, nội dung thu gậy và tối đa ba cây nổi bật. Chọn từ bản trên máy. Khi xuất, chỉ cây đang bán và được hiển thị mới xuất hiện. |
| Chính sách và liên hệ | Khu vực, Messenger, Zalo, tiêu đề và nội dung chính sách. Chính sách cần có nội dung và được bật mới hiển thị. |
| SEO và thống kê | Tiêu đề, mô tả trang chủ, mẫu hiển thị, thống kê theo loại cây, video, số lượt xử lý lỗi, liên kết sơ đồ website và Google Analytics. |
| Hóa đơn | Tạo, xem, chép và tải PNG. Mở phần QR và câu đổi trả để chỉnh phần riêng trên hóa đơn. Giữ xác nhận ghi CSKH và chọn bán riêng. |
| Xuất bản | Xem trước, đăng ngay, chỉnh lịch 10 phút, xem nhật ký và lỗi. |

**Khi chỉnh giao diện, trang chủ hoặc liên hệ**, khung xem trước dùng bản đã dựng trên máy. Gõ thay đổi để xem thử trong khung. Lưu nhanh ghi cấu hình và không dựng lại toàn bộ ảnh ngay. Lưu và xem trước dựng lại bản trên máy. Khi đang bật tự đăng, cả hai cách lưu đều có thể lên web ở lượt tiếp theo. Nếu muốn giữ bản nháp qua nhiều lượt kiểm tra, tắt tự đăng trước khi lưu. Tự đăng cần Radar đang chạy, Drive đọc được và Kho đồng bộ thành công.

**Google Analytics 4** mặc định tắt. Trong SEO và thống kê, nhập mã đo lường G-… của luồng web, bật công tắc, lưu và đăng. Kiểm tra báo cáo thời gian thực trên Google Analytics. Tắt công tắc và đăng lại để gỡ mã khỏi bản công khai. Không nhập khóa API hay cả đoạn JavaScript. Số khách truy cập xem trong tài khoản Google Analytics của chủ website. Các biểu đồ ngay trong Radar phản ánh nội dung bản dựng trên máy. Cần xem xét thông báo quyền riêng tư và sự đồng ý của khách trước khi bật.

## Phạm vi thay đổi để review

- `radar/public/index.html`, `web.css`, `web.js` đổi tab Web thành khu quản trị. Nền sáng #F8F3E8 và mặt thẻ #FFFCF5. Bảng màu riêng khi tối không đổi. Không ghi đè logo và CSS riêng ở máy sử dụng. Chặn bỏ thay đổi chưa lưu khi chuyển mục. Dữ liệu hai mục sản phẩm và ảnh dùng chung tối đa 25 giây khi chuyển qua lại. Quét lại và các thay đổi đã lưu tải lại dữ liệu.
- `radar/src/web/settings.js` bổ sung bố cục, SEO, chính sách và GA4 với giá trị mặc định cho cấu hình cũ. ID phải đúng định dạng cho phép, không nhận script. Không đổi schema SQLite. Thông tin GA4 lưu riêng khỏi site công khai đến khi bật.
- `radar/src/web/routes.js` thêm GET `/api/web/overview`, đọc trạng thái phát hành và tóm tắt từ catalog đã dựng trên máy. Không gọi Notion, không quét Drive, không trả QR, giá hay ảnh gốc. Dữ liệu chỉ có sau khi đã dựng. GET `/api/web/status?compact=1` không gửi ảnh QR. API cũ giữ tương thích. Xem trước cho phép hai file sitemap và robots cụ thể.
- `radar/src/web/thumbnails.js` chỉ nhận đường dẫn ảnh đã qua kiểm tra thư mục gốc. Ảnh WebP giữ tỷ lệ, cạnh dài tối đa 224 px. Tối đa hai lượt nén song song, gộp yêu cầu trùng, nhớ 64 ảnh theo đường dẫn và thông tin tệp. Không thay ảnh gốc hoặc ảnh 600/1600 trên website.
- `radar/src/web/build.js` và `template/` cập nhật màu kem, thẻ SEO tĩnh đã mã hóa ký tự, liên kết chuẩn, sitemap chỉ chứa trang chủ và cây đang bán, robots, phần nổi bật, bố cục và chính sách. Chính sách tắt không xuất nội dung nháp. QR và câu đổi trả của hóa đơn không đưa vào site.json. Giữ bộ lọc trường riêng tư, ẩn giá đã bán, quy tắc tính giá và cơ chế băm của 5.4.3.
- Khung xem nhanh nhận thay đổi sau 140 ms ngừng nhập, kiểm tra nguồn và cửa sổ gửi, chỉ trong đường dẫn xem trước cùng nguồn. Không tạo tệp, ghi Kho hay gửi lệnh xuất bản cho mỗi phím gõ.
- GA4 chỉ nạp trên HTTPS của lccues.com hoặc www.lccues.com ở cửa sổ chính khi có ID đã bật. Dùng cơ chế [đo trang của Google](https://developers.google.com/analytics/devguides/collection/ga4/views) và sự kiện `view_item` khi mở cây. Không gửi thủ công thêm page_view. Không thêm mã vào Radar, hóa đơn hay bản xem trước. Chưa thử báo cáo của một tài khoản GA4 thật.
- Đồng bộ số phiên bản, cập nhật hướng dẫn. Không thêm phụ thuộc, thay đổi lịch Facebook hoặc tạo thêm dịch vụ quản trị công khai.

## Kết quả đo trên Windows

Dùng Node 26.13.0, SQLite tạm và dữ liệu sinh riêng. Cùng 60 thư mục gồm 40 cây đang bán, 20 cây đã bán và 180 ảnh mẫu. Mỗi lần đọc thư mục Drive trong phép đo mở mục được yêu cầu chờ 4 ms, thời gian thực phụ thuộc bộ hẹn giờ của Windows.

| Phép đo | 5.4.3 | 5.5.0 |
| --- | --- | --- |
| Ba lượt xử lý yêu cầu mở Web (ms) | 1017.30 / 1023.65 / 1023.45 | 1.88 / 0.69 / 0.64 |
| JSON phản hồi lần mở đầu | 33.129 byte | 4.852 byte |
| Dữ liệu 20 ảnh danh sách | 1.504.340 byte | 60.160 byte |

Ở 5.4.3 màn hình đầu là danh sách đầy đủ. Ở 5.5.0 là Tổng quan gọn, khi cần danh sách mới đọc Drive. Đo trực tiếp hàm xử lý trên máy chủ, không tính thời gian vẽ Chrome. Ảnh thử cùng nguồn ảnh bìa mẫu của repo. Tỷ lệ giảm không đại diện mọi ảnh của cửa hàng. Ảnh mới vẫn phải đọc và nén lần đầu. Máy chủ vẫn phải đồng bộ Kho khi đăng hoặc quét thủ công.

## Kiểm thử

- 164 kiểm tra cơ bản, 184/184 bài kiểm thử, 20/20 bài giao diện chung trên Chrome. Kiểm tra dữ liệu Git và khoảng trắng đạt.
- `test/test-web.js` kiểm tra Tổng quan khi mất Drive, QR, mã GA4 hợp lệ và bị từ chối, bật tắt, bảo vệ chính sách nháp, mã hóa HTML, sitemap, thay ảnh cùng tên, giới hạn cạnh dài và dùng chung ảnh.
- `test/test-web-browser.js` kiểm tra 9 mục, số lần gọi API, xem thay đổi trước lưu, SEO và chính sách, hóa đơn và chép ảnh, hủy đăng, màn hẹp và link từng cây. Bài thử dùng mã GA4 giả và chặn yêu cầu Google. Tên miền được mô phỏng bằng trang mẫu localhost, không đăng lên hosting.

Chạy trong thư mục radar của một bản sao dùng thử, không dùng thư mục dữ liệu thật. Cập nhật đường dẫn Chrome nếu cần.

```powershell
$env:LCR_DATA_DIR = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid()))).FullName
$env:LCR_NO_OPEN = '1'
$env:LCR_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm.cmd ci
npm.cmd test
node --test test/test-v433-ui-browser.js
node test/test-web-browser.js
node scripts/check-tracked-data.js
```

Để tái hiện phép đo, giải nén gói review riêng vào thư mục có quyền ghi. Đặt hai bản sao repo tại base và new, lần lượt ở 5.4.3 và 5.5.0, cài phụ thuộc trong radar của từng bản. Từ thư mục chứa các script chạy lệnh sau.

```powershell
foreach ($radar in @('.\base\radar', '.\new\radar')) {
  $env:NODE_PATH = (Resolve-Path (Join-Path $radar 'node_modules')).Path
  node --require .\bench-slow.cjs .\bench-admin.cjs $radar
}
```

## Điểm cần kiểm tra khi bàn giao

1. So sánh nội dung đã đăng với bản trên máy. Thống kê bản dựng có thể khác Kho mới cập nhật. Khi sửa đồng thời trên hai cửa sổ, nên tải lại trước khi lưu để tránh bản cấu hình cũ ghi đè.
2. Kiểm tra khung xem trước và website thật sau khi đổi bố cục, số cột, thông tin liên hệ và trạng thái đã bán. Màn hẹp vẫn dùng bố cục di động.
3. Thử bật và tắt Analytics với mã do chủ website cung cấp, kiểm tra không gửi lượt xem từ bản nháp. Kiểm tra cấu hình đo tự động trong tài khoản nếu thấy trùng số.
4. Khi cần hoàn tác, sao lưu cấu hình và giao diện cục bộ trước. Dừng tự đăng, dùng bản nguồn 5.4.3 và bản web đã lưu phù hợp, kiểm tra bản xem trước trước khi đăng lại. Phiên bản cũ không có các trường cấu hình mới.

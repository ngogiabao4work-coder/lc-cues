# LC Radar 5.4.3 · Giảm khựng khi chạy nền

Ngày 14/12/2026 · [Repo LC Cues](https://github.com/ngogiabao4work-coder/lc-cues) · Bản đối chiếu [5.4.2, a8fd84a](https://github.com/ngogiabao4work-coder/lc-cues/commit/a8fd84a289b97c8cd116c0a08c36b5fae844191e)

## Kết luận cho người sử dụng

Nên giữ quản trị Web trong Radar trên máy tính ở quy mô hiện tại. Khi Drive phản hồi chậm, bản cũ có thể làm cả yêu cầu rất nhỏ phải đợi. Bản mới chuyển phần đọc thư mục định kỳ sang luồng riêng. Tổng thời gian chờ Drive có thể tăng một chút, trong khi Radar vẫn nhận được thao tác khác.

Đã tái hiện một nguyên nhân gây khựng. Chưa có bằng chứng mọi lần chậm trên máy đang dùng đều do Drive. Thử nghiệm dùng dữ liệu mẫu và không bật lịch Facebook, gọi Notion thật hay đưa dữ liệu lên Hostinger.

## Kết quả đo

Windows, Node 26.13.0, SQLite tạm. Đơn vị thời gian trong bảng là mili giây. Dãy ba số là ba lượt liên tiếp ở lần đo cuối. Dấu phẩy giữa các số dùng để tách lượt.

| Phép đo | 5.4.2 | 5.4.3 |
| --- | --- | --- |
| Phản hồi HTTP chậm nhất từng lượt khi Drive báo đổi ảnh | 1011, 1009, 1020 | 2, 2, 2 |
| Khoảng ngắt dài nhất giữa hai nhịp hẹn giờ 10 ms trong lúc quét | 1043, 1045, 1039 | 25, 21, 21 |
| Tổng thời gian quét thư mục | 1027, 1029, 1023 | 1263, 1241, 1242 |
| Lượt tự đăng khi Web không đổi, đã có bộ nhớ đệm | 4196, 4297, 4487 | 140, 143, 127 |
| Dựng Web lần đầu, gồm chuyển ảnh | 27233 | 26322 |
| Dựng lại khi đổi một giá | 4416 | 3767 |
| Dung lượng JSON cần đọc cho thông báo ở ngoài tab Đăng bài | 41 182 byte | 28 byte |

- **Phản hồi HTTP** dùng hai tiến trình. Tiến trình ngoài sửa tệp ảnh mẫu để kích hoạt theo dõi Drive, chờ 25 ms giữa các yêu cầu tuần tự tới `/api/app/version` trong 3,3 giây. Mỗi lượt đều xác nhận mốc quét Drive đã tăng. Một đợt đo 5.4.3 trước khi chỉnh xử lý lúc Worker kết thúc ghi nhận 12, 3 và 13 ms. Đây là độ phản hồi của máy chủ nội bộ trên localhost. Thời gian Chrome vẽ giao diện và tốc độ mạng ngoài chưa được đo.
- **Quét Drive** dùng 60 thư mục sản phẩm, 40 còn hàng và 20 đã bán. Trình thử yêu cầu hệ điều hành chờ 4 ms mỗi lần đọc một thư mục mẫu. Windows có thể làm tròn thời gian chờ. Mốc 10 ms là chu kỳ đặt trước của bộ đo. Khoảng ngắt quan sát được bao gồm cả chu kỳ đó. Không dùng con số tuyệt đối làm cam kết cho máy khác.
- **Tự đăng** dùng 180 tệp JPEG mẫu từ tài nguyên có trong repo, mỗi tệp khoảng 75 KB, thay đổi dữ liệu cuối tệp để có mã băm riêng. Không thêm độ trễ Drive ở phép đo này. Giả lập phản hồi thành công của Hostinger và Kho. Lượt đầu gọi hàm đăng một lần, ba lượt giữ nguyên không gọi thêm, đổi giá thì gọi thêm đúng một lần và giá hiển thị khớp quy tắc. Không chờ 10 phút thực giữa các lượt.
- **Thông báo** dùng 24 bài mẫu ở trạng thái tắt, 24 nhóm giả và 2.500 bình luận mẫu. So sánh số byte JSON của dữ liệu cần cho cùng một chỉ báo trên menu. Tab Đăng bài vẫn lấy dữ liệu chi tiết khi mở.

## Những gì đã sửa

### Drive và Kho

- `radar/src/drive-reader.js` và `radar/src/drive.js` dùng Worker của Node để chạy lại đúng hàm duyệt thư mục cũ. Worker chỉ nhận đường dẫn và trả danh sách, không có kết nối DB. Luồng chính vẫn xử lý nối tay, đối chiếu món, cập nhật SQLite trong giao dịch và chạy các bước kiểm tra hàng đã bán.
- `radar/src/inventory-sync.js` dùng chung một lượt quét khi hẹn giờ, đồng bộ Kho và thông báo thay đổi đến cùng lúc. Các thông báo tới trong lúc đang quét được gom để đọc bù. Kết quả cũ bị bỏ nếu đã có lượt đồng bộ trực tiếp, đã đổi đường dẫn hoặc đã dừng. Lỗi đọc giữ lại danh sách gần nhất. Không tạo thư mục dựa trên lượt quét thất bại.
- Giữ các thao tác cần kết quả ngay như bán, hoàn, sắp xếp hoặc quét tay trên đường xử lý cũ. Phần này và công việc SQLite vẫn có khả năng chặn luồng chính. Worker phát sinh chi phí khởi động mỗi lượt.

### Tự đăng Web

- `radar/src/web/build.js` tính SHA-256 từ template, cấu hình Hostinger, site và danh sách công khai. Tên tệp WebP đã chứa SHA-256 của ảnh đầu vào. Ảnh thay cùng tên vẫn được nhận ra. Kiểm tra trường riêng tư, đọc ảnh và kiểm tra lỗi vẫn chạy.
- `radar/src/web/routes.js` chỉ nhớ mã băm trong phiên sau khi đăng thành công hoặc xác nhận bản đã đăng cùng nội dung. Khi khớp, bỏ qua sao chép ảnh, tạo trang, tạo ảnh chia sẻ và thay thư mục xem trước. Xem trước và đăng tay vẫn dựng đầy đủ. Khởi động lại sẽ có một lượt dựng đầy đủ. Không sửa lịch 10 phút, mẫu giao diện web, công thức giá hay lệnh đăng.
- Khi ảnh lỗi, bản rỗng hoặc đăng thất bại, quy tắc chặn cũ vẫn được giữ. Ảnh gốc vẫn được đọc để kiểm tra nội dung, nên có thể mất thời gian nếu Drive phải tải ảnh về.

### Giao diện và số trên menu

- `radar/server.js` thêm `GET /api/post/badges` chỉ trả số khách hỏi mới và cờ đang bận. `radar/src/db.js` đếm bình luận trực tiếp theo cùng bộ lọc và trần 5.000. Đếm bài Radar không lấy nội dung chi tiết của 200 bài đầu.
- `radar/public/index.html` và `radar/public/post-cal.js` tránh hẹn giờ gửi chồng yêu cầu, dùng chung lượt tải đầu của lịch, giảm tải khi tab bị ẩn và giữ báo khách mới. Điều khiển hiển thị thêm độ trễ cao nhất trong 5 phút bên cạnh p99. Giữ nguyên phím tắt.
- Đồng bộ phiên bản trong giao diện, `package.json`, `package-lock.json` và cập nhật `HUONG-DAN.md`. Không thêm thư viện, sửa cấu trúc DB hay thay đổi cơ chế đăng bài Facebook.

## Kiểm thử và cách chạy lại

- `npm test` đạt 164 kiểm tra cơ bản và 180/180 bài kiểm thử. `test-inventory-sync.js` kiểm tra gộp lượt, kết quả trễ, đổi thư mục, dừng, mất Drive và giữ nối tay.
- `test-web.js` kiểm tra thay ảnh cùng tên, thay giá, cấu hình, dữ liệu nội bộ, lỗi Hostinger và xem trước. `test-v436-perf.js` đối chiếu hai API và giới hạn số bình luận.
- `test-v433-ui-browser.js` đạt 20/20 trên Chrome, gồm dùng chung yêu cầu, thông báo và điều hướng. Bài kiểm tra Alt+1 đến Alt+8 từng chọn nhầm nút thứ năm sau khi có tab Web. Đã sửa để kiểm tra đúng tên tab đích và xác nhận Web không lấy phím tắt đó.
- `test-web-browser.js` đạt đủ 5 mục, giá gõ đè, ảnh, bản xem trước, link, xuất PNG và clipboard. Kiểm tra dữ liệu Git và khoảng trắng đều đạt.

Chạy trong một bản sao riêng của repo, tại thư mục `radar`, với Node và Chrome đã cài. Đặt lại đường dẫn Chrome bên dưới nếu cần.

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

### Đo lại bằng gói review

Gói ZIP đi kèm bản gửi riêng có bản vá và ba tệp đo. Giải nén ở thư mục làm việc riêng có quyền ghi. Các tệp thử tạo thư mục tạm cạnh script. Đặt hai bản sao nguồn riêng biệt trong `base` và `new` tại đó, lần lượt ở commit gốc và bản 5.4.3. Cài phụ thuộc ở cả hai bản, dùng cùng phiên bản Node. Từ thư mục giải nén chạy lần lượt các lệnh sau.

```powershell
foreach ($radar in @('.\base\radar', '.\new\radar')) {
  $env:NODE_PATH = (Resolve-Path (Join-Path $radar 'node_modules')).Path
  node .\http-bench.cjs $radar
  node --require .\bench-slow.cjs .\bench-latency.cjs $radar
}
```

Script chỉ dùng thư mục thử, cổng localhost tạm và dữ liệu sinh ra khi chạy. Các số đo có thể dao động theo tải máy. Nên đối chiếu cả kết quả nghiệp vụ lẫn thời gian. Không áp dụng bản vá hai lần nếu mã nguồn đã ở 5.4.3.

## Điểm cần coder xem kỹ

1. Đang đọc Drive mà bán hoặc hoàn một món, đổi thư mục hay tắt ứng dụng. Xác nhận kết quả cũ không ghi đè trạng thái mới và không làm mất nối tay.
2. Thay ảnh cùng tên, đổi giá hoặc ẩn sản phẩm sau một lượt đăng thất bại. Xác nhận lần sau vẫn thử lại và trang đã bán luôn ẩn giá.
3. Vừa gõ vừa chuyển tab, mở lịch từ đường dẫn trực tiếp và kiểm tra báo khách mới khi trình duyệt chạy nền. Không thêm hoạt động Facebook thật vào thử nghiệm.
4. Nếu còn chậm, ghi lại giờ, tab, thao tác, p99 và mức cao nhất trong Điều khiển cùng dòng nhật ký “Chậm” nếu có. Đối chiếu thời gian với truy vấn SQLite, tạo ảnh, Chrome và mạng trước khi quyết định tách dịch vụ.

## Hoàn tác

Trước khi quay lại phiên bản cũ, sao lưu thay đổi giao diện cục bộ và dữ liệu riêng. Khi không còn đơn hay phiên đăng đang chạy, có thể dùng bản nguồn 5.4.2 hoặc tạo PR hoàn tác thay đổi 5.4.3. Không cần hạ phiên bản cơ sở dữ liệu. Không đưa dữ liệu riêng hay tệp giao diện đang sửa vào bản vá công khai.

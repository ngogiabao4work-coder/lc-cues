# Ký gửi trong Radar 5.16.0 · 18/12/2026

## Cách dùng

1. Trong thư mục ảnh Drive mà Radar đang dùng, đặt ảnh dưới `Ký Gửi/<người gửi>/<món>` hoặc `Ký Gửi/<người gửi>/<loại>/<món>`. Tên thư mục người gửi là khoá. Đổi tên hiển thị trong Radar để không mất liên kết. Hỗ trợ JPG, PNG, WebP như phần Đăng bài.
2. Mở **Đăng bài → Ký gửi**. Radar đọc Drive khi khởi động, mỗi 5 phút, khi mở lại sau 1 phút hoặc khi bấm Đồng bộ Drive. Thêm người gửi bằng cách tạo thư mục, kể cả thư mục rỗng. Sửa tên, liên hệ, ghi chú trong **Người gửi**.
3. Chọn **Chi tiết** để đặt tên, giá đăng, khoản hoàn về và ghi chú riêng. Có thể dùng 2tr5, 2500k hoặc số đồng. Phần “hoàn về” trong tên thư mục chỉ tạo gợi ý, cần bấm chọn rồi lưu. Xem lại caption và ảnh trước khi đăng.
4. **Tạo bài** chép tối đa 30 ảnh vào bản nháp. Chọn tài khoản và viết caption. Sau đó lưu và bật đăng. Bài đã tạo giữ bộ ảnh đã chọn. Muốn đổi ảnh thì vào Sửa bài → Chọn ảnh. Giá đăng của bài và tab Giá dùng chung dữ liệu.
5. **Đã bán** ghi giá chốt thực tế và tiền cần trả. **Trả chủ** dừng đăng, giữ lịch sử, không tính bán. Hai thao tác này đóng món, không xoá Drive. **Đối soát → Ghi đã trả** xác nhận đã thanh toán toàn bộ ngoài app. Lãi gộp bằng giá chốt trừ khoản hoàn về, chưa trừ chi phí khác.
6. Khoản nợ được lưu trong SQLite kể cả khi ổ Drive mất kết nối. Thư mục bị mất không đồng nghĩa đã bán. Nếu cần ngừng đăng bằng ảnh cũ, chọn Tạm dừng.

## Các điểm cần review

- `radar/src/consign.js`, `server.js` và `public/post-kygui.js` quản lý ba bảng riêng `kg_owner`, `kg_item`, `kg_event`. Tránh nhập trùng theo đường dẫn và mã bài. Đổi tên cùng nguồn dùng định danh thư mục trên ổ đồng bộ khi ổ giữ nguyên định danh. Nhận đường dẫn SGC cũ khi chuyển vào Ký Gửi. Không bao giờ gộp theo tên sản phẩm gần giống. Không bắt buộc có mã Notion. Nếu đổi ổ, đổi người gửi hoặc tạo lại thư mục, kiểm tra liên kết trước khi tạo bài mới.
- API thay đổi nội bộ kiểm tra phiên bản bản ghi, giá hiện hành và gói cập nhật SQLite trong một giao dịch. Nội dung ghi chú và khoản hoàn về không đưa vào bảng bài đăng. Không tự chèn giá gốc vào caption. Loại thư mục Ký Gửi khỏi đường quét web khi không có thư mục Kho. Không thay đổi dịch vụ đăng Facebook.
- `src/consign-mix.js` và `src/poster.js` tính lượt gửi chung mọi tài khoản. Lượt đã gửi, chờ duyệt và chưa xác định được tính một lần. Bỏ thử, lỗi, bỏ qua, dừng, chưa vào nhóm. Chuyển phần dư của tổng lượt qua ngày, không cộng dồn suất thiếu khi không đủ hàng. Ví dụ 80 lượt đủ điều kiện gồm 70 hàng nhà và 10 ký gửi.
- Lịch tự động cân đối trong các khung còn hợp lệ, luân phiên nguồn và món, giữ thời gian nghỉ, giới hạn tài khoản, nhóm và phiên khoá. Khi chuyển phiên bản, giới hạn theo tổng lượt còn lại của lịch tự xếp có sẵn. Trước khi gửi, kiểm tra lại các lượt thực trong giao dịch giữ chỗ. Thiếu lượt hàng nhà, thiếu caption, ít nhóm phù hợp hay tài khoản bị tạm dừng có thể làm tỷ lệ thực thấp hơn 1/8. Bài tổng và bình luận không tiêu thêm suất theo số món.
- Test chính ở `test/test-consign.js` và `test/test-post-drive-photos-browser.js`. Chạy `npm test` trong radar. Đặt LCR_CHROME tới Chrome rồi chạy thêm `node --test --test-concurrency=1 test/test-post-drive-photos-browser.js test/test-v433-ui-browser.js`. Dữ liệu mẫu, không gửi bài thật.

## Sao lưu riêng

Tạo thư mục riêng chỉ chủ tài khoản truy cập ở gốc My Drive, ngoài thư mục ảnh. Kiểm tra quyền trên Drive trước khi cấu hình và sau khi đổi quyền chia sẻ. Tệp cấu hình cục bộ `radar/data/kg-private.json` gồm hai trường `folder` (đường dẫn tuyệt đối) và `identity` (ba giá trị dev, ino, birthtimeMs từ Node fs.stat với bigint, nối bằng dấu hai chấm). Dữ liệu và cấu hình không đưa vào Git.

Radar kiểm tra định danh ổ và thư mục, không kiểm tra trực tuyến quyền Google. Nếu thiếu cấu hình, đổi ổ, thư mục bị thay hoặc không ghi được, tab báo lỗi và dữ liệu vẫn ở SQLite. Khi có thay đổi, dữ liệu được ghi tạm rồi đổi tên thành kg-YYYY-MM-DD.json, một bản mỗi ngày. Tệp có thông tin nhạy cảm về người gửi, tiền, lịch sử chốt, thông tin bài và tên ảnh. Không chia sẻ thư mục này. Google Drive for desktop đồng bộ tệp lên Drive.

Khi cần phục hồi, ưu tiên bản sao SQLite của Radar và thư mục ảnh. JSON là bản đối chiếu riêng cho ký gửi, không khôi phục tự động hay ghi đè dữ liệu. Kiểm tra bản sao ở môi trường tách riêng, đối chiếu theo mã KG, đường dẫn và mã bài trước khi nhập lại. Không lấy nguyên trạng thái bật đăng từ bản sao để tránh đăng trùng.

# LC Cues

Bộ công cụ bán gậy billiards của **LC Cues** (HCM – Bình Dương).

| Thư mục | Là gì |
|---|---|
| `radar/` | **LC Radar**: app chạy trên máy Windows. Quét nhóm Facebook tìm khách cần mua, lên lịch đăng bài, đồng bộ kho Notion và thư mục ảnh Google Drive. Node.js + SQLite, giao diện web ở `http://localhost:5177`. |
| `radar/src/web/` | Web lccues.com lấy dữ liệu từ Kho và Drive. Quản lý tại tab Web. [Hướng dẫn](radar/HUONG-DAN.md). |

## Mở lần đầu trên Windows

Cài [Node.js](https://nodejs.org/) bản 24 LTS kèm npm (đang dùng Node 22 thì cần từ 22.13). Tải repo rồi mở thư mục [radar](radar/):

- Muốn cập nhật được về sau: cài [Git](https://git-scm.com/) rồi chạy `git clone https://github.com/ngogiabao4work-coder/lc-cues.git`.
- Chỉ xem thử: **Code → Download ZIP** rồi giải nén. Bản ZIP không dùng được nút **Cập nhật** và `Cap-nhat.bat`.

1. Nhấp đúp `Cai-dat.bat` và chờ thông báo cài xong.
2. Mở `Chay-LC-Radar.bat`. Khi giao diện hiện ra, chọn **Radar** và mở **Hướng dẫn**. Bản tải từ GitHub bắt đầu với dữ liệu riêng trên máy của bạn, nên danh sách ban đầu có thể trống.
3. Để kết thúc phiên làm việc, bấm **Tắt app**. Lần sau chỉ cần mở lại `Chay-LC-Radar.bat`.

### Chọn màn hình theo việc cần làm

| Bạn muốn làm gì? | Mở mục nào? | Kiểm tra điều gì? |
| --- | --- | --- |
| Tìm khách đang cần mua cơ | **Radar** | Đọc bài gốc để biết khách hỏi mẫu nào, ở đâu và ngân sách bao nhiêu. |
| Chuẩn bị bài bán hàng | **Đăng bài** | Đối chiếu ảnh, giá và mô tả với món hàng trong kho trước khi đăng. |
| Đánh giá nguồn tin | **Chấm điểm nhóm** | So sánh các nhóm sau khi đã thu thập dữ liệu. |
| Quản lý nội dung trên website | **Quản trị web** | Kiểm tra nội dung và kết nối website trước khi xuất bản. |

Ví dụ, khi gặp bài tìm cơ dưới 3 triệu đồng ở TP.HCM, hãy đọc lại yêu cầu trong **Radar**, đối chiếu với hàng có sẵn rồi mới chọn mẫu để giới thiệu. Xem [hướng dẫn LC Radar](radar/HUONG-DAN.md) để thiết lập từng chức năng.

## Chạy LC Radar bằng dòng lệnh
```
cd radar
npm ci
npm start
```
Trình duyệt tự mở khi app sẵn sàng. Dùng hằng ngày thì mở `Chay-LC-Radar.bat`, vì chỉ cách này tự mở lại sau khi cập nhật.

## Cập nhật và khôi phục dữ liệu
- **Cập nhật:** bấm **Cập nhật lên …** dưới số phiên bản khi có bản mới, hoặc chạy `Cap-nhat.bat`. Máy phải ở nhánh `main` và không có sửa đổi riêng.
- **Sao lưu:** Radar tự lưu cơ sở dữ liệu mỗi ngày vào `radar/data/backup/`, giữ 7 bản. Bản này không gồm ảnh trong `radar/data/media/`. **Cài đặt → Sao lưu hằng tuần lên Drive** chép thêm một bản ra ngoài máy.
- **Khôi phục:** bấm **Tắt app**. Trong `radar/data/`, đổi tên `radar.db`, `radar.db-wal`, `radar.db-shm` (nếu có) để giữ lại, chép bản `backup/radar-<ngày giờ>.db` cần lấy ra và đặt tên `radar.db`, rồi mở lại app.

Nếu đã chuyển data sang ổ khác, dùng thư mục ghi trong `radar/data-dir.txt` thay cho `radar/data/`.

Hướng dẫn và lịch sử phiên bản: `radar/HUONG-DAN.md`.

## Kiểm thử
```
cd radar
npm test
```

Bài thử riêng cho tab Web dùng Chrome trong thư mục tạm. Đặt biến môi trường `LCR_CHROME` trỏ tới Chrome rồi chạy `node test/test-web-browser.js` trong `radar/`.

## Dữ liệu không có trong repo
Repo public nên **không chứa**: cơ sở dữ liệu, phiên đăng nhập Facebook, API key, kho Notion, ảnh. Tất cả nằm trong `radar/data/` trên máy và bị loại bởi `.gitignore`. Riêng tên và link các nhóm Facebook mẫu có trong repo (`radar/src/post-lists-seed.json`), nạp sẵn khi mở app lần đầu.

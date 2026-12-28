# LC Cues

Bộ công cụ bán gậy billiards của **LC Cues** (HCM – Bình Dương).

| Thư mục | Là gì |
|---|---|
| `radar/` | **LC Radar**: app chạy trên máy Windows. Quét nhóm Facebook tìm khách cần mua, lên lịch đăng bài, đồng bộ kho Notion và thư mục ảnh Google Drive. Node 22 + SQLite, giao diện web ở `http://localhost:5177`. |
| `radar/src/web/` | Web lccues.com lấy dữ liệu từ Kho và Drive. Quản lý tại tab **Quản trị web**. [Hướng dẫn](radar/HUONG-DAN.md). |

## Mở lần đầu trên Windows

Tải repo bằng **Code → Download ZIP**, giải nén rồi mở thư mục [radar](radar/). Cài [Node.js](https://nodejs.org/) bản 24 LTS kèm npm. Nếu dùng Node 22, chọn từ 22.13 trở lên.

1. Nhấp đúp `Cai-dat.bat` và chờ thông báo cài xong.
2. Mở `Chay-LC-Radar.bat`. Khi giao diện hiện ra, chọn **Radar** và mở **Hướng dẫn**. Bản tải từ GitHub bắt đầu với dữ liệu riêng trên máy của bạn, nên danh sách ban đầu có thể trống.
3. Để kết thúc phiên làm việc, bấm **Tắt app**. Lần sau chỉ cần mở lại `Chay-LC-Radar.bat`.

### Chọn màn hình theo việc cần làm

| Bạn muốn làm gì? | Mở mục nào? | Kiểm tra điều gì? |
| --- | --- | --- |
| Tìm khách đang cần mua cơ | **Radar** | Đọc bài gốc để biết khách hỏi mẫu nào, ở đâu và ngân sách bao nhiêu. |
| Chuẩn bị bài bán hàng | **Kênh Facebook** | Đối chiếu ảnh, giá và mô tả với món hàng trong kho trước khi đăng. |
| Đánh giá nguồn tin | **Chấm điểm nhóm** | So sánh các nhóm sau khi đã thu thập dữ liệu. |
| Quản lý nội dung trên website | **Quản trị web** | Kiểm tra nội dung và kết nối website trước khi xuất bản. |

Ví dụ, khi gặp bài tìm cơ dưới 3 triệu đồng ở TP.HCM, hãy đọc lại yêu cầu trong **Radar**, đối chiếu với hàng có sẵn rồi mới chọn mẫu để giới thiệu. Xem [hướng dẫn LC Radar](radar/HUONG-DAN.md) để thiết lập từng chức năng.

## Chạy LC Radar bằng dòng lệnh
1. Cài Node.js từ 22.13 trở lên.
2. Trong `radar/`, chạy `Cai-dat.bat` một lần.
3. Mở `Chay-LC-Radar.bat`. Trình duyệt tự mở khi app sẵn sàng.

Hướng dẫn và lịch sử phiên bản: `radar/HUONG-DAN.md`.

## Kiểm thử
```
cd radar
npm test
```

Bài thử riêng cho tab Web dùng Chrome trong thư mục tạm. Đặt biến môi trường `LCR_CHROME` trỏ tới Chrome rồi chạy `node test/test-web-browser.js` trong `radar/`.

## Dữ liệu không có trong repo
Repo public nên **không chứa**: cơ sở dữ liệu, phiên đăng nhập Facebook, API key, kho Notion, danh sách nhóm, ảnh. Tất cả nằm trong `radar/data/` trên máy và bị loại bởi `.gitignore`.

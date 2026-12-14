# LC Cues

Bộ công cụ bán gậy billiards của **LC Cues** (HCM – Bình Dương).

| Thư mục | Là gì |
|---|---|
| `radar/` | **LC Radar**: app chạy trên máy Windows. Quét nhóm Facebook tìm khách cần mua, lên lịch đăng bài, đồng bộ kho Notion và thư mục ảnh Google Drive. Node 22 + SQLite, giao diện web ở `http://localhost:5177`. |
| `radar/src/web/` | Web lccues.com lấy dữ liệu từ Kho và Drive. Quản lý tại tab Web. [Hướng dẫn](radar/HUONG-DAN.md). |

## Chạy LC Radar
1. Cài Node.js 22 trở lên.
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

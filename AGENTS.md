# Hướng dẫn cho AI lập trình (ChatGPT / Codex / Claude)

- Việc đang làm: **catalog thống nhất**. Đọc hết `docs/KE-HOACH-CATALOG.md` trước khi sửa gì. Mục ghi "CHƯA CHỐT" thì hỏi Long, không tự quyết.
- Code chính ở `radar/` (Node 22, SQLite qua `node:sqlite`, không framework giao diện). Phần catalog mới đặt trong `radar/src/catalog/` theo bước 3 của kế hoạch.
- Mỗi thay đổi: chạy `cd radar && npm test` phải qua hết; thêm test cho tính năng mới; tăng `version` trong `radar/package.json`; thêm mục mới ở **đầu** `radar/HUONG-DAN.md` (tiếng Việt, ngắn).
- Repo public: **không bao giờ** commit dữ liệu thật (giá thu, tên khách, số điện thoại khách, token, cookie, file trong `radar/data/`).
- Web catalog chỉ được dùng trường công khai trong danh sách trắng. Giá thu, tên khách, ghi chú nội bộ không được xuất hiện trong file build.
- Không tự động hoá Facebook thêm ngoài những gì đã có.
- Viết giải thích cho Long bằng tiếng Việt, ngắn gọn.

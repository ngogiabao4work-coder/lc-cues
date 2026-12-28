# Hướng dẫn cho AI lập trình (ChatGPT / Codex / Claude)

Đọc hết file này trước khi sửa. Viết giải thích cho Long bằng tiếng Việt, ngắn gọn.

Việc đang chờ và khu vực mỗi AI phụ trách: `docs/YEU-CAU-VA-KE-HOACH.md`. Làm xong thì cập nhật file đó.

## App là gì
- **LC Radar** (`radar/`): app chạy trên máy Windows của Long. Node 22, SQLite qua `node:sqlite`, giao diện web thuần (không framework) ở `http://localhost:5177`.
- Phần Long đang dùng thật, ưu tiên giữ ổn định:
  1. **Radar + Kênh Facebook** (tên cũ: Đăng bài): quét nhóm Facebook (`src/scanner.js`, `src/match.js`), tab Khách (`src/inbox.js`, `src/mess-feed.js`, `tien-ich-messenger/`), lịch đăng / up / bình luận / đối soát (`src/poster.js`, `src/consign-mix.js`, `src/publication-review.js`).
  2. **Quản trị web + Hoá đơn**: web lccues.com đăng qua Hostinger CLI (`src/web/`), showroom, hoá đơn, bán hàng (`src/sales.js`).
  3. **Thị trường / Chấm điểm nhóm** (`src/market*.js`, `src/needs*.js`).
- Dữ liệu gốc: Kho Notion (`src/inventory-sync.js`) và thư mục ảnh Google Drive (`src/drive*.js`).
- Catalog Notion / Firebase **đã bỏ** (từ 5.4.1). Không thêm lại.

## Nguyên tắc khi sửa
- **Đang dọn dẹp, không đắp thêm.** Trước khi viết code mới, tìm xem đã có hàm làm việc đó chưa và dùng lại. Không thêm lớp "tương thích bản cũ" nếu không thật cần.
- Thay đổi nhỏ, một việc một lần. File mới thì đặt đúng nhóm, đừng nhét thêm vào `poster.js`, `db.js`, `server.js` hay script trong `public/index.html` (mấy file này đã quá to, đang được tách dần).
- Mỗi thay đổi: `cd radar && npm test` phải qua hết; thêm test cho tính năng mới; tăng `version` trong `radar/package.json`, `radar/package-lock.json` và `UI_VERSION` trong `radar/public/index.html`; thêm mục mới ở **đầu** `radar/HUONG-DAN.md` (tiếng Việt, ngắn).
- Mục nào chưa rõ ý Long thì hỏi, không tự quyết. Không tự xoá tính năng Long đang dùng.

## An toàn
- Repo public: **không bao giờ** commit dữ liệu thật (giá thu, tên khách, số điện thoại khách, token, cookie, file trong `radar/data/`).
- Web chỉ được dùng trường công khai trong danh sách trắng. Giá thu, tên khách, ghi chú nội bộ không được xuất hiện trong file build.
- Không tự động hoá Facebook thêm ngoài những gì đã có. Giữ các giới hạn an toàn khi đăng (khoảng nghỉ, mức tối đa/ngày, cảnh báo của Facebook).
- Nút **Tắt app** phải tắt ngay; chỉ khởi động lại để cập nhật và "Lưu phiên và đóng" mới chờ điểm dừng an toàn.

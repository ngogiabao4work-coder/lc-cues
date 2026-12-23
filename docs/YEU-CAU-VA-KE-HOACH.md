# LC Radar · Yêu cầu và kế hoạch

Cập nhật: 23/12/2026, bản 5.54.0. Đây là danh sách việc chung cho Long, Claude và ChatGPT.
Làm xong việc nào thì chuyển việc đó xuống mục 5, ghi số bản. Repo công khai: không ghi tên khách, giá thu, tên nhóm hay số liệu thật vào đây.

## 1. Làm theo thứ tự này

| # | Việc | Ai làm | Trạng thái | Cần gì để bắt đầu |
|---|---|---|---|---|
| 1 | Bảng Nhóm duyệt lâu, chia theo tài khoản | Claude | Chờ Long xem demo | Không |
| 2 | Ngưng up ở nhóm không có ô bình luận | Claude | Chờ Long đồng ý | Không, làm chung bản với việc 1 được |
| 3 | Chỉnh số lần up mỗi bài | Long xem số, Claude sửa | Chờ số liệu | Bảng Tỷ lệ up chạy thật 3–4 ngày |
| 4 | Kiểm tra trả lời khách bằng câu hỏi thật | Long gửi, Claude sửa | Chờ Long | File câu hỏi đã che số điện thoại và link, gửi riêng, không đưa lên repo |
| 5 | Sửa tiếp phần Đăng bài | Long ghi ý, Claude làm | Chờ Long | Danh sách ý ở mục 3 |
| 6 | Web lccues.com và giao diện chung | ChatGPT | Làm theo yêu cầu của Long | Xem mục 4 để khỏi giẫm chân |

Vì sao xếp vậy: bài chờ duyệt 2–3 ngày làm mất khách nhiều nhất nên đi đầu. Việc 2 nhỏ, đỡ mở bài vô ích. Việc 3 và 4 cần số thật, làm sớm là đoán.

## 2. Mô tả từng việc

### Việc 1 · Bảng Nhóm duyệt lâu

**Vấn đề:** trước đây bài đăng lên ngay, nay nhiều nhóm bắt chờ 2–3 ngày. Long chưa biết do nhóm duyệt mọi người hay chỉ duyệt một tài khoản, nên khó quyết định chuyển bài.

**Cần có:**
- Mỗi nhóm: từng tài khoản đã gửi, đã lên, còn chờ bao nhiêu bài, thường chờ bao lâu.
- Một câu gợi ý cho mỗi nhóm:
  - Tài khoản nào cũng chờ: nhóm duyệt mọi người, chuyển tài khoản không giúp được.
  - Chỉ một tài khoản chờ: thử chuyển bài sang tài khoản khác.
  - Gửi nhiều mà không lên bài nào: nên bỏ nhóm.
  - Mới có một tài khoản hoặc quá ít bài: ghi "chưa đủ số để so".
- Chỉ hiện số tổng, không hiện link từng bài.

**Dữ liệu:** đọc bảng `ppost` (`acc`, `gid`, `status`, `postedAt`, `publishedAt`, `confirmedAt`). Không mở Facebook thêm lần nào.

**Giới hạn:** nếu Facebook không cho giờ lên chính xác thì dùng lúc Radar kiểm tra thấy bài. Phải ghi rõ là gần đúng.

**Xong khi:** test có đủ bốn trường hợp gợi ý, bài chưa đối soát không bị tính là bị từ chối, màn hình điện thoại không tràn ngang.

### Việc 2 · Ngưng up ở nhóm không có ô bình luận

**Vấn đề:** gặp bài không có ô bình luận, Radar hẹn thử lại sau 40–90 phút và cứ mở lại bài đó.

**Cần có:**
- Hai lần liên tiếp không thấy ô bình luận thì ngưng up ở nhóm đó vài ngày, chỉ với tài khoản đang gặp lỗi.
- Hiện tên nhóm và lý do cho Long thấy, có nút cho up lại.
- Vẫn đọc bình luận của khách như cũ.

**Chỗ sửa:** đoạn up bài trong `radar/src/poster.js` (tìm "Chưa mở được ô bình luận đúng bài"). Luật mới đặt ở file riêng.

**Xong khi:** test chứng minh một lần lỗi thì chưa ngưng, hai lần thì ngưng, tài khoản khác không bị ảnh hưởng, mạng chậm không bị tính nhầm.

### Việc 3 · Chỉnh số lần up

Long gửi ảnh thẻ **Tỷ lệ up** ở kỳ 7 ngày. Nếu phần bỏ lượt chủ yếu vì hết lượt trong ngày thì **giảm** số lần up mỗi bài. Không nâng giới hạn an toàn của tài khoản.

### Việc 4 · Kiểm tra trả lời khách bằng câu thật

Dùng câu khách hỏi thật để tìm câu app đọc sót hoặc nhận nhầm. Trong test chỉ viết lại mẫu câu, không chép nguyên văn.

## 3. Ý tưởng chờ Long chọn

Long ghi thêm vào đây, mỗi ý một dòng. Đủ vài ý thì làm chung một bản để giao diện khỏi đổi nhiều lần.

- [ ] Đăng bài: Long nói còn nhiều chỗ muốn sửa, chưa ghi cụ thể.
- [ ] Vòng quét có thể dừng lặng lẽ khi Chrome chết giữa chừng. Cần xem lại và báo cho Long.
- [ ] Menu Radar: xem mục nào ít dùng thì gom lại.
- [ ] Ảnh trên web: làm cho đồng bộ hơn.
- [ ] Đồng bộ màu: hiện chỉ áp dụng cho nền tối của khung ghép, ảnh riêng từng món giữ màu gốc. Mở rộng hay không là do Long.

## 4. Phân việc để hai AI không giẫm chân

| Người | Phụ trách | Khu vực code |
|---|---|---|
| **Long** | Chốt ý, thử trên Facebook thật, gửi số liệu, cho phép gộp | Không cần sửa code |
| **Claude** | Đăng bài, Trang chủ Radar, quét nhóm, đối soát, khách hỏi | `radar/src/*.js`, `radar/public/post-*`, `radar/public/dashboard.*` |
| **ChatGPT** | Web lccues.com, màu sắc và kiểu chữ | `radar/src/web/`, `radar/public/web*`, `radar/public/theme-lccues.css` |

**File dùng chung**, sửa ít nhất có thể: `radar/server.js`, `radar/public/index.html`, `radar/package.json`, `radar/package-lock.json`, `radar/HUONG-DAN.md`.

**Luật chung:**
1. Lấy `main` mới nhất trước khi bắt đầu và trước khi gộp.
2. Mỗi bên làm trên nhánh riêng. Một lúc chỉ một bên gộp vào `main`.
3. Chỉ chốt số bản ngay trước khi gộp, lấy số kế tiếp của `main`. Ngày 23/12 hai bên cùng đặt 5.52.0 nên phải đổi số.
4. Giao diện mới thì cho Long xem demo trước. Sửa lỗi nhỏ thì làm luôn.
5. Gộp khi GitHub xanh hết và Long đồng ý.
6. Theo `AGENTS.md`: dùng lại hàm có sẵn, không nới giới hạn an toàn, không đưa dữ liệu thật lên repo.

## 5. Yêu cầu đã làm

### Kho và giao diện bán hàng
| Yêu cầu của Long | Kết quả | Bản |
|---|---|---|
| Tách Kho, tinh gọn Đăng bài và Quản trị web | Chọn món từ Kho sang bài đơn hoặc bài tổng, xem ảnh cạnh caption, gom menu web và sửa lựa chọn Ô liu | 5.55.0 |

### Đăng bài và tài khoản
| Yêu cầu của Long | Kết quả | Bản |
|---|---|---|
| Phần đăng bài khó nhìn | Lịch có chế độ Ngày, khối Tuần dễ đọc hơn | 5.40.0 |
| Chuyển bài từ tài khoản này sang tài khoản khác | Chuyển một hoặc nhiều bài, gồm bài tổng và ký gửi | 5.54.0 |
| Bài đăng phải hiện cả ký gửi | Hiện chung danh sách, có nhãn và ô lọc | 5.54.0 |
| Đối soát chạy ngầm sau 3 tiếng | Tự kiểm tra khi tài khoản rảnh, tối đa 6 nhóm mỗi giờ | 5.49.0 |
| Test giao diện lịch bị đỏ | Sửa để không phụ thuộc giờ chạy | 5.47.1 |

### Bài tổng
| Yêu cầu của Long | Kết quả | Bản |
|---|---|---|
| Không tạo được bài tổng | Làm lại màn hình, báo rõ thiếu gì | 5.40.0 |
| Gộp ảnh không giảm độ phân giải, kèm ảnh riêng từng món | Ảnh riêng lấy từ ảnh gốc, cạnh dài tối đa 2048 px, là cỡ Facebook nhận | 5.40.0 |
| Hai kiểu khung | Lưới kín và Cây chủ lực | 5.40.0 |
| Ghi chú từng món, kéo đổi số | Có trong thẻ món | 5.41.0 |
| Khung đẹp hơn, có logo ở cả hai kiểu | Viền be, dải logo, tự canh ảnh | 5.42.0 |
| Bấm vào ô để đổi ảnh | Đổi ảnh, thứ tự, cây chính ngay trên khung | 5.43.0 |
| Mẫu theo loại, sửa từng chữ, tắt số, chỉnh viền | Có trong mục Chọn món và Kiểu ảnh | 5.44.0 |
| Ảnh có chung bộ màu | Đồng bộ nền tối trong khung ghép, không tách nền bằng AI | 5.45.0 |
| Facebook làm nhảy số thứ tự | Đổi cách gõ, sai số thì dừng, có mục Cần sửa chữ | 5.45.1 |

### Khách hỏi và báo cáo
| Yêu cầu của Long | Kết quả | Bản |
|---|---|---|
| Trả lời trên Facebook rồi mà Radar vẫn nhắc | Tự nhận ra câu đã trả lời, có nút Đã trả lời rồi | 5.45.2, 5.47.1 |
| Khách hỏi mà app không trả lời | Nhận thêm nhiều kiểu câu, chừa 20% lượt cho khách, ghi lý do chưa trả lời | 5.50.0 |
| Báo cáo gọn, chỉ xem tổng quát, không trùng | Gom về Trang chủ | 5.49.0 |
| Đưa Khách hỏi lên Trang chủ | Nằm trên cùng Trang chủ | 5.51.0 |
| Bảng tỷ lệ up chỉ có số tổng | Mỗi tài khoản một dòng, kèm lý do bỏ lượt | 5.51.0 |

### Cảnh báo và cài đặt
| Yêu cầu của Long | Kết quả | Bản |
|---|---|---|
| Hay báo tài khoản bị Facebook cảnh báo | Không còn đọc nhầm bài viết, nội quy và khung chat | 5.45.3–5.48.1 |
| Tìm nguyên nhân thật của thông báo "thử" | Do test chạy trên máy Long. Test không còn hiện thông báo | 5.54.0 |
| Tab trình duyệt không có logo | Đã thêm | 5.40.0 |
| Cài FFmpeg báo lỗi winget | Tải thẳng, không cần winget | 5.48.1 |

### Web và giao diện, làm cùng ChatGPT
| Phần | Bản |
|---|---|
| Ảnh nền trình chiếu trang chủ web | 5.46.0, 5.46.1 |
| Xem kho và chọn cơ trên điện thoại | 5.47.0 |
| Chuyển giao diện Mới hoặc Cũ | 5.48.0 |
| Giao diện Ô liu cho web | 5.52.0 |
| Giao diện Ô liu và cát cho Radar | 5.53.0 |

## 6. Mẫu ghi yêu cầu mới

```
Việc:
Đang bị gì:
Muốn thành sao:
Màn hình nào:
Có ảnh chụp không:
Gấp hay từ từ:
```

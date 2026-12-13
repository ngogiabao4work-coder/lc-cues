# PHẦN 1/20 – Kiểm kê giao diện và đo hiện trạng

**LC Radar 4.3.30 → 4.3.30** · 12/12/2026 · Giờ Việt Nam

## Đã làm

- Rà 11 trang trên menu và đủ 7 tab con của Đăng bài. Chụp thêm hồ sơ khách và Ký gửi, tổng cộng 19 màn ở mỗi kích thước và chế độ màu.
- Đo mở lại Radar và Bình luận với 300 dòng mỗi tab. Đo cả Radar tự làm mới khi dữ liệu giữ nguyên và khi có một bài mới.
- Tái hiện Bình luận mới chưa hiện trong tab đang mở và Đăng bài mở trống dù đã tải dữ liệu. Lưu ảnh, dữ liệu đo và các bước tái hiện bên dưới.
- Kiểm kê màu, cỡ chữ, khoảng cách và bo góc theo vị trí file. Kiểm tra nút, emoji, tương phản và vùng cuộn trên màn nhỏ.

## Điều ảnh hưởng nhiều nhất khi bán hàng

1. **Đăng bài có thể mở trống sau khi em ở tab khác.** App đã tải ngầm 6 món. Khi mở tab, máy chủ báo dữ liệu giữ nguyên nên giao diện bỏ qua lần hiển thị đầu. Tải lại trang hiện đủ 6 món và 3 tài khoản. [Lúc mở từ tab khác](ui-audit-assets/canh-bao/dang-bai-mo-tu-tab-khac-1366.png) · [Sau khi tải lại](ui-audit-assets/canh-bao/dang-bai-sau-tai-lai-1366.png)
2. **Bình luận có thể khiến em bỏ sót người vừa hỏi.** Trong phép thử, có một bình luận mới nhưng danh sách đang mở vẫn giữ nguyên sau 32 giây. Bấm lại tab thì bình luận xuất hiện. [Kết quả theo dõi](ui-audit-assets/tu-cap-nhat.json)
3. **Trên màn 390 px, phần em vừa chọn có thể nằm ngoài màn đầu.** Sáu màn con của Đăng bài đã đo bắt đầu ở khoảng 891 px từ mép trên trong mẫu có 3 tài khoản. Ở Thị trường, một ô rộng 171 px chứa bảng cần 368 px nên số lượt bị cắt ngay trong ô thẻ. [Đăng bài → Món](ui-audit-assets/390-toi/dang-mon.png) · [Thị trường](ui-audit-assets/390-sang/thi-truong.png)
4. **Mở lại Radar chưa đạt mốc 150 ms của Phần 7.** Trung vị khoảng 259–290 ms trong sáu cấu hình. Vòng kiểm tra nền nhanh hơn và khi có bài mới, Radar giữ nguyên các dòng cũ trong 30/30 lần thử.

## Bảng vấn đề

| # | Trang | Vấn đề quan sát được và ảnh hưởng | Mức độ | Phần sửa |
|---:|---|---|---|---|
| 1 | Đăng bài · Món, Khách, Nhóm, thẻ tài khoản | Khi trang chỉ có dữ liệu từ lần tải ngầm, phản hồi `same` có thể khiến danh sách và thẻ tài khoản chưa từng được vẽ. Xác nhận bằng 0 dòng trước và 6 món sau khi tải lại. `public/index.html:2223`, `public/index.html:2911`. | Cao | 11, 17 |
| 2 | Bình luận | Giữ tab mở không thấy bình luận vừa vào dữ liệu thử. Trong 32 giây có 0 lượt gọi danh sách `/api/comments`. Bộ đếm và mốc thời gian ở chỗ khác có thể đổi riêng. | Cao | 9, 17 |
| 3 | Đăng bài · Chờ lên bài, Ký gửi, Món, Khách, Nhóm, Cài đặt | Ở 390 × 844, thẻ điều khiển của 3 tài khoản đẩy vùng nội dung xuống y ≈ 891 px. Muốn biết mình vừa chọn đúng mục hay chưa phải cuộn tiếp. | Cao | 11, 18 |
| 4 | Thị trường | Hai thẻ xu hướng giữ hai cột ở 390 px. Mỗi ô rộng 171 px nhưng nội dung bảng khoảng 368 px. Số người tìm bị cắt ở bên phải và phải cuộn trong từng thẻ. [Ảnh](ui-audit-assets/390-sang/thi-truong.png) | Cao | 14, 18 |
| 5 | Radar · duyệt hàng loạt, Điều khiển · Dừng | Nền tối dùng chữ trắng trên nền xanh của **Đã nhắn** khoảng 2,0:1, trên nền đỏ hồng của **Xoá** và kiểu nút **Dừng** khoảng 2,3:1. Đã xác nhận màu tính toán của các nút trên trình duyệt. [Ảnh nút duyệt](ui-audit-assets/canh-bao/radar-nut-duyet-toi-390.png) | Cao | 4, 19 |
| 6 | Đăng bài · Món, Chấm điểm nhóm, Điều khiển, Kho gốc | Đo tại 390 px, khung bảng Món rộng 360 px trên nội dung 677 px, Chấm điểm nhóm 360 / 638, tài khoản quét 320 / 978 và Kho gốc 360 / 728. Các cột thao tác hoặc nội dung ở mép phải nằm ngoài vùng nhìn ban đầu. | Vừa | 18 |
| 7 | Radar, Kho gốc | Nhãn ý định mở menu sửa khi bấm chuột nhưng được vẽ bằng `span` có `tabIndex = -1`. Không thể chuyển focus tới nhãn bằng Tab để đổi ý định. `public/index.html:1444`. | Vừa | 7, 19 |
| 8 | Menu chính, Đăng bài · tab con | Huy hiệu hiện nguyên số **160** và **300** trong mẫu. Tab Lịch đăng và Báo cáo đều dùng `#post` và số bước trong lịch sử trình duyệt không tăng khi chuyển giữa hai tab con. | Vừa | 5 |
| 9 | Đăng bài · tab con | Khung có `role="tablist"` nhưng các nút dùng lớp `on` để báo mục chọn. Mỗi nút chưa có `role="tab"` và `aria-selected`. | Vừa | 5, 19 |
| 10 | Radar, Bình luận | Hai danh sách có khoảng 8.632 và 6.690 phần tử DOM trong thân bảng cho 300 dòng. Mở tab thay toàn bộ danh sách và chưa có trạng thái khung tải ở vị trí dòng. | Vừa | 7, 9, 17 |
| 11 | Bình luận | **Mở bài gốc** ở cấp bài. Mỗi dòng hỏi mua có **Theo dõi khách** và các nút duyệt nhưng chưa có đường đi thẳng tới chính bình luận từ dòng đó. | Vừa | 9 |
| 12 | Các trang | Nút `btn`, `ic`, `hbtn`, chip, liên kết và nút riêng có các cỡ khác nhau. Các điểm bấm như nút Lệnh và nút lọc mang kích thước dưới 40 px ở màn nhỏ. | Vừa | 4, 18 |
| 13 | Chờ lên bài, Kho gốc, Điều khiển, Đăng bài · thẻ tài khoản | Còn ký hiệu trong **Bình luận đầu & ⬆️ Up bài**, **⬇ Sao lưu JSON**, đoạn hướng dẫn nút quét và trạng thái **chỉ chạy khi em bấm 🚀 / 🧪**. Trình đổi icon chủ yếu xử lý ký hiệu ở đầu và chỉ ở một số loại phần tử. `public/index.html:2927`. | Thấp | 4 |
| 14 | Màu và kích thước dùng chung | Kiểm kê thấy 39 lượt dùng hex ngoài định nghĩa `:root` trong HTML/CSS, 16 giá trị hex khác nhau. Khoảng cách, cỡ chữ và bo góc còn được đặt riêng trong từng thẻ và mẫu HTML. [Danh sách vị trí](ui-audit-assets/kiem-ke-gia-tri-css.csv) | Vừa | 2, 3, 14 |
| 15 | Radar · nhãn “mới” | Nhãn 11 px có tương phản khoảng 4,4:1 ở mẫu sáng và tối. Nền và chữ đang lấy trực tiếp từ mã màu tại `public/index.html:457`. | Thấp | 2, 19 |
| 16 | Khách hàng · Ghi bán | Ô giá có phản hồi ngay tại chỗ. Link khách không hợp lệ được báo trong vùng thông báo chung dưới form, tách khỏi trường cần sửa trên màn nhỏ. `public/sale-record.js`, `public/index.html:2986`. | Vừa | 10, 16, 19 |
| 17 | Cài đặt · Kho hàng Notion | Ba trường khóa, database và data source xếp cạnh nhau ở 390 px. Nhãn dài phải xuống nhiều dòng, ô nhập ngắn khó xem và kiểm tra đủ ID. [Ảnh](ui-audit-assets/390-sang/cai-dat.png) | Vừa | 15, 18 |
| 18 | Điều khiển, Lịch đăng, Cài đặt, Khách hàng | Một số bước xóa hoặc hoàn tác dùng hộp xác nhận gốc của trình duyệt. Radar và Bình luận đã có thanh Hoàn tác với vị trí và phím tắt riêng. | Vừa | 4, 16 |
| 19 | Đăng bài · dấu báo đang chạy trên menu | Chấm trạng thái chạy hiệu ứng xung lặp qua `pcPulse2`. Chế độ giảm chuyển động đã có quy tắc tắt xung. `public/post-cal.css:139`. | Thấp | 4, 19 |
| 20 | Đăng bài, Khách hàng, Thị trường | Có cả giá kiểu rút gọn trong luồng bán và giá tiền đầy đủ trong hồ sơ. Cần thống nhất cách xem giá ở danh sách và giữ dữ liệu nhập chính xác khi ghi đơn. | Vừa | 3, 10 |

## Mốc hiệu năng

Mẫu đo gồm 300 bài Radar có link, 300 bình luận thuộc 30 bài gốc và dữ liệu kho, nhóm, lượt gửi minh họa. Chạy trên Chromium headless 158.0.8127.108, Node 26.13.0, qua máy chủ riêng trên loopback. Kích thước là pixel CSS. Khổ 390 px dùng mô phỏng điện thoại và cảm ứng. Cả hai chế độ màu dùng cùng bộ dữ liệu 300 dòng trước mỗi lượt đo.

- **Mở tab** tính từ lúc bấm tab trong app đã mở đến khung vẽ kế tiếp sau khi 300 dòng xuất hiện. Ghi một lần mở đầu và sáu lần mở lại. Thời gian gồm đọc API, dựng nội dung và khung vẽ của trình duyệt.
- **Vẽ 300 dòng** tính từ khi giải mã xong JSON đến lúc DOM chứa đủ dòng. Phép đo tập trung vào bước dựng danh sách.
- **DOM** đếm các phần tử HTML trong thân danh sách và trong toàn bộ section hiện tại. Radar tính cả vạch bài cũ nếu có. Bình luận tính cả 30 tiêu đề nhóm.

| Khổ · màu | Tab | Mở đầu (ms) | Mở lại trung vị (ms) | Biên 6 lần mở lại (ms) | Vẽ 300 dòng (ms) | DOM thân / toàn tab |
|---|---|---:|---:|---:|---:|---:|
| 1.366 · sáng | Radar | 432,8 | 290,3 | 257,4–323,3 | 29,6 | 8.632 / 8.689 |
| 1.366 · sáng | Bình luận | 233,7 | 196,6 | 193,5–236,4 | 27,7 | 6.690 / 6.729 |
| 1.366 · tối | Radar | 222,6 | 271,2 | 235,8–301,0 | 28,2 | 8.632 / 8.689 |
| 1.366 · tối | Bình luận | 147,6 | 216,5 | 188,9–224,9 | 24,0 | 6.690 / 6.729 |
| 1.920 · sáng | Radar | 210,5 | 262,8 | 255,4–306,9 | 29,0 | 8.632 / 8.689 |
| 1.920 · sáng | Bình luận | 153,7 | 199,8 | 159,7–216,9 | 23,9 | 6.690 / 6.729 |
| 1.920 · tối | Radar | 208,2 | 259,1 | 246,2–276,1 | 26,1 | 8.632 / 8.689 |
| 1.920 · tối | Bình luận | 147,1 | 201,8 | 179,3–225,3 | 24,9 | 6.690 / 6.729 |
| 390 · sáng | Radar | 267,4 | 264,1 | 244,8–312,1 | 33,0 | 8.632 / 8.689 |
| 390 · sáng | Bình luận | 203,0 | 194,9 | 169,3–217,4 | 23,8 | 6.690 / 6.729 |
| 390 · tối | Radar | 223,3 | 261,9 | 246,9–303,5 | 31,4 | 8.632 / 8.689 |
| 390 · tối | Bình luận | 174,8 | 190,6 | 180,6–232,8 | 23,5 | 6.690 / 6.729 |

Để so sánh ở Phần 17, dùng cùng khổ, thiết lập trình duyệt, dữ liệu mẫu và mốc đo. Phiên LC Radar đang dùng vẫn có tác vụ nền trong lúc kiểm kê trên máy này. [Số liệu từng lần đo](ui-audit-assets/moc-do-tho.json) · [Môi trường đo](ui-audit-assets/moi-truong-measure.json)

### Tự cập nhật

Radar chạy theo chu kỳ khoảng **10,00 giây**, đo khoảng cách giữa hai lần gọi liên tiếp khi tab mở. Bảng dưới ghi trung vị từ lúc gọi chính hàm tự làm mới đến khi hàm hoàn tất, năm lần mỗi tình huống ở mỗi cấu hình. Trường hợp có bài mới kiểm tra mã dòng mới và việc giữ nguyên phần tử của dòng cũ, đồng thời vẫn giữ 300 dòng.

| Khổ · màu | Radar giữ nguyên (ms) | Radar thêm 1 bài (ms) | Thêm đúng và giữ dòng cũ |
|---|---:|---:|---:|
| 1.366 · sáng | 6,6 | 33,2 | 5/5 |
| 1.366 · tối | 5,1 | 24,8 | 5/5 |
| 1.920 · sáng | 5,0 | 17,3 | 5/5 |
| 1.920 · tối | 4,1 | 15,7 | 5/5 |
| 390 · sáng | 4,5 | 18,8 | 5/5 |
| 390 · tối | 5,3 | 20,7 | 5/5 |

Bình luận ghi nhận **0 lượt tự gọi danh sách trong 32,02 giây** ở khổ 1.366 px. Sau khi bấm lại tab, bình luận mới xuất hiện. Lần làm mới thủ công đó mất 168,1 ms tới khung vẽ theo phép đo. [Dữ liệu chu kỳ](ui-audit-assets/tu-cap-nhat.json)

## Kiểm kê màu, cỡ chữ, nút và màn nhỏ

- **1.187 vị trí giá trị ghi cứng** được trích từ quy tắc CSS, thuộc tính `style` trong giao diện/mẫu HTML và màu trên thuộc tính SVG. Tệp CSV ghi file, dòng, loại giá trị và biểu thức. Con số này đếm từng lần xuất hiện, kể cả khi một giá trị lặp lại trong cùng dòng. [Kiểm kê CSS](ui-audit-assets/kiem-ke-gia-tri-css.csv)
- Kết quả DOM của **114 lượt mở màn** không ghi nhận tràn ngang toàn trang trong mẫu đã chạy. Các vùng cuộn ngang cục bộ và nội dung bị cắt ở 390 px được tách riêng. [Kiểm kê DOM](ui-audit-assets/kiem-ke-man-hinh.json) · [Đo vùng cuộn, đối chiếu màu và bàn phím](ui-audit-assets/chi-tiet-man-nho.json)
- Impeccable báo 10 cảnh báo và 2 lưu ý qua quét nguồn. Đã đối chiếu các cặp màu tương phản thấp với trạng thái nút, kiểm tra quy tắc chấm xung và xem hai viền đánh dấu trạng thái trên lịch. Cảnh báo cỡ chữ 10,5 px nằm ở chữ **LC** trong logo. [Kết quả quét nguồn](ui-audit-assets/kiem-tra-impeccable.json)

| Tiêu chí kỹ thuật | Điểm / 4 | Ghi nhận |
|---|---:|---|
| Trợ năng | 2 | Có vòng focus dùng chung. Nhãn sửa ý định và tương phản nút ở nền tối còn thiếu. |
| Hiệu năng | 2 | Tự chèn Radar nhanh. Mở lại danh sách 300 dòng còn chậm hơn mục tiêu. |
| Hệ màu và cỡ | 2 | Hai chế độ cùng dùng token nền tảng. Màu, khoảng cách và cỡ chữ cục bộ còn nhiều. |
| Màn nhỏ | 2 | Radar và Bình luận đọc theo dòng. Một số bảng và thẻ ở chỗ khác cần cuộn bên trong. |
| Tính nhất quán | 3 | Archivo, sprite Lucide, nút phím tắt, Hoàn tác và các bước ghi bán đã có nền dùng chung. |
| **Tổng** | **11/20** | Mốc đối chiếu cho lần rà soát Phần 20. |

## Ảnh mốc trước cải tiến

Ảnh chụp vùng nhìn đầu. Khổ desktop dùng 1.366 × 900 và 1.920 × 1.080. Khổ nhỏ dùng 390 × 844. Có **114 ảnh chính** và **15 ảnh vị trí hoặc trạng thái bổ sung**, với dữ liệu minh họa.

| Màn | 1.366 px | 1.920 px | 390 px |
|---|---|---|---|
| Khách hàng · Nguồn mới | [Sáng](ui-audit-assets/1366-sang/khach-hang.png) · [Tối](ui-audit-assets/1366-toi/khach-hang.png) | [Sáng](ui-audit-assets/1920-sang/khach-hang.png) · [Tối](ui-audit-assets/1920-toi/khach-hang.png) | [Sáng](ui-audit-assets/390-sang/khach-hang.png) · [Tối](ui-audit-assets/390-toi/khach-hang.png) |
| Khách hàng · Hồ sơ | [Sáng](ui-audit-assets/1366-sang/ho-so-khach.png) · [Tối](ui-audit-assets/1366-toi/ho-so-khach.png) | [Sáng](ui-audit-assets/1920-sang/ho-so-khach.png) · [Tối](ui-audit-assets/1920-toi/ho-so-khach.png) | [Sáng](ui-audit-assets/390-sang/ho-so-khach.png) · [Tối](ui-audit-assets/390-toi/ho-so-khach.png) |
| Radar | [Sáng](ui-audit-assets/1366-sang/radar.png) · [Tối](ui-audit-assets/1366-toi/radar.png) | [Sáng](ui-audit-assets/1920-sang/radar.png) · [Tối](ui-audit-assets/1920-toi/radar.png) | [Sáng](ui-audit-assets/390-sang/radar.png) · [Tối](ui-audit-assets/390-toi/radar.png) |
| Bình luận | [Sáng](ui-audit-assets/1366-sang/binh-luan.png) · [Tối](ui-audit-assets/1366-toi/binh-luan.png) | [Sáng](ui-audit-assets/1920-sang/binh-luan.png) · [Tối](ui-audit-assets/1920-toi/binh-luan.png) | [Sáng](ui-audit-assets/390-sang/binh-luan.png) · [Tối](ui-audit-assets/390-toi/binh-luan.png) |
| Đăng bài · Lịch đăng | [Sáng](ui-audit-assets/1366-sang/dang-lich.png) · [Tối](ui-audit-assets/1366-toi/dang-lich.png) | [Sáng](ui-audit-assets/1920-sang/dang-lich.png) · [Tối](ui-audit-assets/1920-toi/dang-lich.png) | [Sáng](ui-audit-assets/390-sang/dang-lich.png) · [Tối](ui-audit-assets/390-toi/dang-lich.png) |
| Đăng bài · Chờ lên bài | [Sáng](ui-audit-assets/1366-sang/dang-cho.png) · [Tối](ui-audit-assets/1366-toi/dang-cho.png) | [Sáng](ui-audit-assets/1920-sang/dang-cho.png) · [Tối](ui-audit-assets/1920-toi/dang-cho.png) | [Sáng](ui-audit-assets/390-sang/dang-cho.png) · [Tối](ui-audit-assets/390-toi/dang-cho.png) |
| Đăng bài · Ký gửi | [Sáng](ui-audit-assets/1366-sang/dang-ky-gui.png) · [Tối](ui-audit-assets/1366-toi/dang-ky-gui.png) | [Sáng](ui-audit-assets/1920-sang/dang-ky-gui.png) · [Tối](ui-audit-assets/1920-toi/dang-ky-gui.png) | [Sáng](ui-audit-assets/390-sang/dang-ky-gui.png) · [Tối](ui-audit-assets/390-toi/dang-ky-gui.png) |
| Đăng bài · Món | [Sáng](ui-audit-assets/1366-sang/dang-mon.png) · [Tối](ui-audit-assets/1366-toi/dang-mon.png) | [Sáng](ui-audit-assets/1920-sang/dang-mon.png) · [Tối](ui-audit-assets/1920-toi/dang-mon.png) | [Sáng](ui-audit-assets/390-sang/dang-mon.png) · [Tối](ui-audit-assets/390-toi/dang-mon.png) |
| Đăng bài · Khách | [Sáng](ui-audit-assets/1366-sang/dang-khach.png) · [Tối](ui-audit-assets/1366-toi/dang-khach.png) | [Sáng](ui-audit-assets/1920-sang/dang-khach.png) · [Tối](ui-audit-assets/1920-toi/dang-khach.png) | [Sáng](ui-audit-assets/390-sang/dang-khach.png) · [Tối](ui-audit-assets/390-toi/dang-khach.png) |
| Đăng bài · Báo cáo | [Sáng](ui-audit-assets/1366-sang/dang-bao-cao.png) · [Tối](ui-audit-assets/1366-toi/dang-bao-cao.png) | [Sáng](ui-audit-assets/1920-sang/dang-bao-cao.png) · [Tối](ui-audit-assets/1920-toi/dang-bao-cao.png) | [Sáng](ui-audit-assets/390-sang/dang-bao-cao.png) · [Tối](ui-audit-assets/390-toi/dang-bao-cao.png) |
| Đăng bài · Nhóm | [Sáng](ui-audit-assets/1366-sang/dang-nhom.png) · [Tối](ui-audit-assets/1366-toi/dang-nhom.png) | [Sáng](ui-audit-assets/1920-sang/dang-nhom.png) · [Tối](ui-audit-assets/1920-toi/dang-nhom.png) | [Sáng](ui-audit-assets/390-sang/dang-nhom.png) · [Tối](ui-audit-assets/390-toi/dang-nhom.png) |
| Đăng bài · Cài đặt | [Sáng](ui-audit-assets/1366-sang/dang-cai-dat.png) · [Tối](ui-audit-assets/1366-toi/dang-cai-dat.png) | [Sáng](ui-audit-assets/1920-sang/dang-cai-dat.png) · [Tối](ui-audit-assets/1920-toi/dang-cai-dat.png) | [Sáng](ui-audit-assets/390-sang/dang-cai-dat.png) · [Tối](ui-audit-assets/390-toi/dang-cai-dat.png) |
| Thị trường | [Sáng](ui-audit-assets/1366-sang/thi-truong.png) · [Tối](ui-audit-assets/1366-toi/thi-truong.png) | [Sáng](ui-audit-assets/1920-sang/thi-truong.png) · [Tối](ui-audit-assets/1920-toi/thi-truong.png) | [Sáng](ui-audit-assets/390-sang/thi-truong.png) · [Tối](ui-audit-assets/390-toi/thi-truong.png) |
| Chấm điểm nhóm | [Sáng](ui-audit-assets/1366-sang/cham-diem-nhom.png) · [Tối](ui-audit-assets/1366-toi/cham-diem-nhom.png) | [Sáng](ui-audit-assets/1920-sang/cham-diem-nhom.png) · [Tối](ui-audit-assets/1920-toi/cham-diem-nhom.png) | [Sáng](ui-audit-assets/390-sang/cham-diem-nhom.png) · [Tối](ui-audit-assets/390-toi/cham-diem-nhom.png) |
| Điều khiển | [Sáng](ui-audit-assets/1366-sang/dieu-khien.png) · [Tối](ui-audit-assets/1366-toi/dieu-khien.png) | [Sáng](ui-audit-assets/1920-sang/dieu-khien.png) · [Tối](ui-audit-assets/1920-toi/dieu-khien.png) | [Sáng](ui-audit-assets/390-sang/dieu-khien.png) · [Tối](ui-audit-assets/390-toi/dieu-khien.png) |
| Cài đặt | [Sáng](ui-audit-assets/1366-sang/cai-dat.png) · [Tối](ui-audit-assets/1366-toi/cai-dat.png) | [Sáng](ui-audit-assets/1920-sang/cai-dat.png) · [Tối](ui-audit-assets/1920-toi/cai-dat.png) | [Sáng](ui-audit-assets/390-sang/cai-dat.png) · [Tối](ui-audit-assets/390-toi/cai-dat.png) |
| Người đăng | [Sáng](ui-audit-assets/1366-sang/nguoi-dang.png) · [Tối](ui-audit-assets/1366-toi/nguoi-dang.png) | [Sáng](ui-audit-assets/1920-sang/nguoi-dang.png) · [Tối](ui-audit-assets/1920-toi/nguoi-dang.png) | [Sáng](ui-audit-assets/390-sang/nguoi-dang.png) · [Tối](ui-audit-assets/390-toi/nguoi-dang.png) |
| Tools | [Sáng](ui-audit-assets/1366-sang/tools.png) · [Tối](ui-audit-assets/1366-toi/tools.png) | [Sáng](ui-audit-assets/1920-sang/tools.png) · [Tối](ui-audit-assets/1920-toi/tools.png) | [Sáng](ui-audit-assets/390-sang/tools.png) · [Tối](ui-audit-assets/390-toi/tools.png) |
| Kho gốc | [Sáng](ui-audit-assets/1366-sang/kho-goc.png) · [Tối](ui-audit-assets/1366-toi/kho-goc.png) | [Sáng](ui-audit-assets/1920-sang/kho-goc.png) · [Tối](ui-audit-assets/1920-toi/kho-goc.png) | [Sáng](ui-audit-assets/390-sang/kho-goc.png) · [Tối](ui-audit-assets/390-toi/kho-goc.png) |

Ảnh nội dung Đăng bài sau khi cuộn ở 390 px · [Chờ lên bài](ui-audit-assets/390-toi/dang-cho-noi-dung.png) · [Ký gửi](ui-audit-assets/390-toi/dang-ky-gui-noi-dung.png) · [Món](ui-audit-assets/390-toi/dang-mon-noi-dung.png) · [Khách](ui-audit-assets/390-toi/dang-khach-noi-dung.png) · [Nhóm](ui-audit-assets/390-toi/dang-nhom-noi-dung.png) · [Cài đặt đăng bài](ui-audit-assets/390-toi/dang-cai-dat-noi-dung.png).

## File và kiểm thử

| Hạng mục | Kết quả |
|---|---|
| File bàn giao | `docs/ui-audit.md` và thư mục `docs/ui-audit-assets/`. |
| Mã nguồn kiểm kê | Phiên bản 4.3.30. So với 4.3.29, phần thay đổi liên quan trực tiếp tới mốc này là `content-visibility: auto` ở dòng Radar và Bình luận. |
| Sao lưu | Báo cáo và ảnh là file mới của phần kiểm kê. |
| `npm test` | **103/103 đạt, 0 lỗi**, cùng bộ kiểm tra lõi 164/164. [Nhật ký](ui-audit-assets/npm-test.txt) |
| Kiểm thử giao diện liên quan | **22/22 mục đạt, 0 lỗi**. Gồm `test-v39-ui.js`, `test-v433-ui-browser.js`, `test-v433-radar.js`, Báo cáo, chọn ảnh Drive, Ghi bán và kiểm tra món thiếu thông tin bán. [Nhật ký](ui-audit-assets/test-ui.txt) |

Ảnh và số đo lấy từ bản nguồn nguyên trạng chạy với SQLite riêng. Trạng thái của thao tác trên điện thoại là kết quả mô phỏng trong Chromium. Phép đo thao tác kéo lịch trên thiết bị thật và đánh giá axe-core thuộc các phần sau.

**Phần tiếp theo trong tài liệu là Phần 2 · Gom màu, khoảng cách và bo góc thành biến.** Gõ **tiếp** để thực hiện phần đó. Khi một phần có bản sửa giao diện, chờ các lượt quét và đăng đang chạy xong rồi tắt hẳn LC Radar và mở lại để nạp bản mới.

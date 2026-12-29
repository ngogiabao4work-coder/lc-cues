# LC Radar · Yêu cầu và kế hoạch

Cập nhật: 29/12/2026, bản mới nhất 5.83.1. Đây là danh sách việc chung cho Long, Claude và ChatGPT.
Làm xong việc nào thì chuyển việc đó xuống mục 5, ghi số bản. Repo công khai: không ghi tên khách, giá thu, tên nhóm hay số liệu thật vào đây.

## 1. Việc còn lại

| # | Việc | Ai làm | Trạng thái | Cần gì để bắt đầu |
|---|---|---|---|---|
| 1 | Dùng thử bản 5.58.0 với Kho, web và Facebook thật | Long | Chờ Long | Xem mục 2 |
| 2 | Kiểm tra trả lời khách bằng câu hỏi thật | Long gửi, Claude sửa | Chờ Long | File câu hỏi đã che số điện thoại và link, gửi riêng, không đưa lên repo |
| 3 | Sửa tiếp phần Đăng bài | Long ghi ý, Claude làm | Chờ Long | Danh sách ý ở mục 3 |
| 3b | Xem câu tự trả lời đầu tiên của bản 5.73.0 trên Facebook thật | Long | Chờ Long | Tự trả lời vẫn báo không mở được ô thì chụp gửi Claude |
| 3c | Tin Messenger của 3 acc tự vào tab Khách (5.76.0, sửa lỗi ở 5.78.0) | Claude làm, Long thử | Đã làm, chờ Long thử với 1 acc | Mới qua test trang giả. Nối tiện ích ở `radar/tien-ich-messenger`, so số tin một buổi. Thiếu tin thì bấm Gửi khuôn trang |
| 3d | Kênh Facebook: ba mức đăng, thanh up và bình luận đầu, chạy nhẹ sau khi hết nghỉ (5.77.0) | Claude làm, Long thử | Đã làm, chờ Long chọn mức | Mới qua test trang giả. Chọn mức trước khi acc hết nghỉ, sau 1 tuần xem acc nào còn bị cảnh báo |
| 3e | Làm gọn toàn app, gom màn, sửa lỗi giá ký gửi và nhóm quét (5.82.0) | Claude làm, Long thử | Đã làm, chờ Long dùng thử | Mới qua test với dữ liệu giả. Xem lại giá up của món ký gửi từng hạ giá. Câu chỉ đường ở `radar/src/web/routes.js` còn ghi Điều khiển → Drive → Notion, ChatGPT đổi thành Kho → Cần kiểm tra → Thư mục ảnh |
| 4 | Web lccues.com và giao diện chung | ChatGPT | Làm theo yêu cầu của Long | Xem mục 4 để khỏi giẫm chân |

## 2. Cần Long xem sau khi cập nhật 5.58.0

Các phần này đã qua test bằng trang giả, chưa chạy trên Facebook thật.

- **Kho:** đăng web một lần, sau đó đổi giá một món và xem Kho có báo đúng một món chưa lên web không. Mở Kho có chậm không.
- **Nhóm duyệt lâu:** xem gợi ý có khớp với những gì Long thấy không. Bài thiếu dấu vết chờ duyệt thì không có giờ chờ, nên số ban đầu có thể ít.
- **Ngưng up:** xem mục Đang ngưng up có đúng những nhóm không có ô bình luận không. Sai thì bấm Up lại và chụp gửi Claude.
- **Gợi ý số lần up:** chỉ hiện khi đủ 3 ngày và 30 lượt, và phần bỏ do hết lượt đủ lớn.
- **Quét tự mở lại:** thử tự đóng cửa sổ Chrome đang quét. Radar phải dừng và báo, không tự mở lại.

- **Số lượng (5.62.0):** thử với một dòng ghi 2 cây: ghi bán một cây rồi xem Notion có dòng mới Đã bán và dòng gốc còn 1 không.
- **Nhóm đăng bài (5.65.0):** bấm Dùng cách chia mới, xem mục Cần em xem và Nhóm chưa tham gia, vài ngày sau xem số nhóm đã gửi có tăng không.
- **Đăng dò (5.63.0):** acc đang bị hạn chế thì xem dòng Đăng dò ở Sức khoẻ tài khoản có ra đúng kết quả thật trên Facebook không.
- **Đóng bài theo Notion (5.63.0):** sau lần đồng bộ đầu, mở bộ lọc Đã đóng xem có bài nào bị đóng nhầm không.

## 3. Ý tưởng chờ Long chọn

Long ghi thêm vào đây, mỗi ý một dòng. Đủ vài ý thì làm chung một bản để giao diện khỏi đổi nhiều lần.

- [ ] Đăng bài: đợt đầu đã làm ở 5.63.0. Long nói còn chỗ muốn sửa thêm, chưa ghi cụ thể.
- [ ] Khách hỏi giá, địa chỉ, cân nặng: app chỉ đáp "ib em nha". Muốn đáp đúng ý thì Long chốt câu mẫu và cho phép nêu giá.
- [ ] Ảnh trên web: làm cho đồng bộ hơn.
- [ ] Đồng bộ màu: hiện chỉ áp dụng cho nền tối của khung ghép, ảnh riêng từng món giữ màu gốc. Mở rộng hay không là do Long.

## 4. Phân việc để hai AI không giẫm chân

| Người | Phụ trách | Khu vực code |
|---|---|---|
| **Long** | Chốt ý, thử trên Facebook thật, gửi số liệu, cho phép gộp | Không cần sửa code |
| **Claude** | Kho, Kênh Facebook, Khách, Trang chủ Radar, quét nhóm, đối soát, khách hỏi | `radar/src/*.js`, `radar/public/warehouse*`, `radar/public/prices.*`, `radar/public/post-*`, `radar/public/dashboard.*` |
| **ChatGPT** | Web lccues.com, Story, màu sắc và kiểu chữ | `radar/src/web/`, `radar/public/web*`, `radar/src/story-*`, `radar/public/story*`, `radar/public/theme-lccues.css` |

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
| Tìm chức năng trùng, làm giao diện khoa học hơn từ đầu tới cuối app | Radar gọn và tải dần, gom Người đăng, Tools, Kho gốc vào Radar, Ký gửi và thư mục ảnh vào Kho, nhóm quét vào Chấm điểm nhóm. Trang chủ nhắc tiền chưa trả chủ và COD, nhóm đăng có số khách và đơn, sửa giá up ký gửi không đổi theo. | 5.82.0 |
| Nghe và chọn nhạc trong Story | Hai bản nhạc gốc, thư viện trên trình duyệt và nút nghe, ghép ngay trên bảng TikTok khi khớp một tệp theo tên bài và nghệ sĩ. | 5.81.0 |
| Story trong Radar | Mở trình soạn và lịch trong cùng cửa sổ. Quay lại Kênh Facebook hoặc hồ sơ Kho đang sửa. | 5.79.1 |
| Story từ Kho và gợi ý nhạc | Chọn món ngay trong trình soạn hoặc mở từ hồ sơ Kho, giữ nháp theo món, kiểm tra lại ảnh và giá khi tải. Gợi ý nhạc TikTok toàn cầu theo Tokchart. | 5.79.0 |
| Rà soát Story | Sửa giá viết tắt, nháp xung đột, nghe nhạc khi tua và hoàn tác, đóng và quay lại sau chỉnh lịch, nút trên màn hình hẹp. | 5.76.1 |
| Story đợt 3 | Đánh giá quyền và đối soát hồ sơ, Trang. Soạn ảnh và video cục bộ, cắt đoạn, chỉnh lớp, chọn nhạc, cân tiếng và xuất MP4 hoặc JPEG dọc. | 5.75.0 |
| Story ảnh đợt 2 | Lịch ngoại tuyến 5 tin mỗi hồ sơ, chỉnh từng tin và giờ, kiểm tra Kho và ảnh công khai, duyệt lại tin đổi, xem liền và tải JPEG theo lô. | 5.74.0 |
| Rà soát Story đợt 1 | Giữ cỡ chữ khi đổi lớp, đổi ô giữ góc ảnh, thu phóng bằng hai ngón, xem hình thu nhỏ của mẫu và vùng che. Kiểm tra lưu lại khi rớt kết nối và cùng chỉnh ở hai cửa sổ. | 5.72.1 |
| Story ảnh đợt 1 | Đăng bài → Story mở trình soạn với hai món mẫu, ba bố cục, chỉnh chữ, ảnh, logo, lưu nháp, dùng lại mẫu và xuất JPEG 1080 × 1920. | 5.72.0 |
| Radar kéo về bài không phải gậy | App từng tự thêm nhầm một nhóm bán đồ khác. Giờ chỉ tự thêm nhóm có bài nhắc tới gậy, tự loại nhóm lạc đề và ẩn bài nó kéo về. | 5.71.0 |
| Đọc đúng khách mua, giá và bài đã bán | Một bộ đọc giá dùng chung, chỉ chặn người tổ chức giải, bài sửa hoặc đăng lại thì cập nhật, ghép link theo cả bài. | 5.67.0 |
| Hoàn đơn, bán lẻ từng cây, ký gửi lên Notion | Hoàn đơn tự thử lại từng bước, thư mục nối theo STT, mỗi món ký gửi có dòng KG trên Notion | 5.68.0 |
| Bài đăng | Tự xoá bài quá 1 tháng (Long tự bật), tự gắn ảnh khi bật bài, gộp mục Đã đăng, mỗi acc một khung, không mất chữ khi cập nhật | 5.70.0 |
| Web lccues.com | Chỉ giữ lại cây bị vướng kèm lý do, đọc lại web thật sau khi đăng, món cọc ghi Đang giữ, Trang chủ báo lỗi web và yêu cầu của khách | 5.69.0 |
| Mức hạn chế của Facebook | Trang chủ ước tính từng acc bị chặn bao nhiêu %. Món bị 3 nhóm từ chối thì dừng riêng món đó, có bản sửa gợi ý. | 5.66.0 |
| Nhóm đăng bài chia theo hãng | Riêng từng hãng và chung, AI xếp tên mơ hồ, tối đa 200 nhóm. Điểm quét không còn loại nhóm khỏi chỗ đăng. Mỗi acc 140 lần một ngày. | 5.65.0 |
| Đơn giản hoá Radar, đợt 2 | Trang chủ ưu tiên khách và việc cần xử lý, bấm số để xem chi tiết. Điều khiển gập phần chỉnh tài khoản và công cụ xử lý trục trặc. | 5.64.0 |
| Đơn giản hoá Radar, đợt 1 | Kho có hai điểm bấm trên thẻ, Chờ lên bài đưa Ghi bán vào Thêm, Bài đăng còn bốn cột. | 5.59.0 |
| Cảnh báo Facebook đúng thực tế hơn | So bài lên của từng acc với acc khác trong cùng nhóm, tự dừng 72 giờ, ghi được ngày Facebook hạn chế. | 5.60.0 |
| Đơn giản hoá Radar, đợt 3 | Menu còn năm mục, kết luận lên đầu Thị trường và Chấm điểm nhóm, Cài đặt đăng bài còn ba ô. | 5.61.0 |
| Radar trừ số lượng | Đọc cột Số lượng trong Kho Notion. Ghi bán một cây thì tách dòng riêng cho cây đó, dòng gốc trừ 1 và vẫn đăng. | 5.62.0 |
| Bỏ nhóm Thêm lựa chọn, hẹn giờ và lịch sử giá trên web | Chỉ hiện giá hiện tại. Gỡ Hẹn thử, Giữ cây 30 phút và nhóm thao tác phụ. Chặn tạo lịch và giữ cây mới, giữ tra cứu mã cũ. | 5.57.0 |
| Tách Kho, tinh gọn Đăng bài và Quản trị web | Chọn món từ Kho sang bài đơn hoặc bài tổng, xem ảnh cạnh caption, gom menu web và sửa lựa chọn Ô liu | 5.55.0 |
| Kho nối với giá và sản phẩm trên web | Hồ sơ món gom ảnh, giá, web, bài đăng. Kho báo món chưa khớp web và đăng web tại chỗ | 5.58.0 |
| Bỏ phần thừa sau khi có Kho | Bỏ mục Giá trong Đăng bài và mục Sản phẩm trong Quản trị web, mọi việc cũ làm trong Kho. Chờ lên bài bỏ nút Đồng bộ Notion và Quét thư mục | 5.58.0 |

### Đăng bài và tài khoản
| Yêu cầu của Long | Kết quả | Bản |
|---|---|---|
| Tìm nguyên nhân 3 acc bị dừng, làm lại phần đăng | Nguyên nhân chính là gửi quá nhiều, chạy lại quá sớm làm bị chặn tiếp. Đổi tên tab thành Kênh Facebook, thanh up và bình luận đầu trên đầu trang, ba mức đăng, hết nghỉ chạy nhẹ 3 ngày, bỏ Lịch sử gửi | 5.77.0 |
| Dọn mục Bài đăng | Có ảnh món, nút Sửa, chọn acc bằng nút tên. Bỏ Đăng ngay, Chạy thử, Bản nháp. Bài đóng trên Notion hoặc trong Ký gửi thì tự đóng và ẩn đi. | 5.63.0 |
| Đăng dò khi acc bị hạn chế | Mỗi ngày acc đang nghỉ gửi đúng một bài. Bài lên thì chạy lại, chưa lên thì nghỉ tiếp. Tắt được. | 5.63.0 |
| Phần đăng bài khó nhìn | Lịch có chế độ Ngày, khối Tuần dễ đọc hơn | 5.40.0 |
| Chuyển bài từ tài khoản này sang tài khoản khác | Chuyển một hoặc nhiều bài, gồm bài tổng và ký gửi | 5.54.0 |
| Bài đăng phải hiện cả ký gửi | Hiện chung danh sách, có nhãn và ô lọc | 5.54.0 |
| Đối soát chạy ngầm sau 3 tiếng | Tự kiểm tra khi tài khoản rảnh, tối đa 6 nhóm mỗi giờ | 5.49.0 |
| Biết nhóm nào duyệt lâu, theo từng tài khoản | Bảng Nhóm duyệt lâu kèm gợi ý, trong Nhóm đăng bài | 5.56.0 |
| Vài nhóm không có ô bình luận | Hai bài khác nhau liên tiếp không có ô thì ngưng up nhóm 5 ngày, chỉ với tài khoản đó. Một bài bị khoá thì thôi up riêng bài đó | 5.56.0 |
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
| Gom khách của 3 acc về một chỗ | Tab Khách gom theo người từ bình luận và tin dán tay, có Hẹn, Ghi bán, gộp người. Không tự đọc Messenger. | 5.73.0 |
| Tự trả lời không gửi được câu nào | Nhận đúng ô trả lời nằm dưới bình luận, đọc bài mới trước khi bài cũ chiếm hết lượt. Chưa thử trên Facebook thật. | 5.73.0 |
| Trả lời trên Facebook rồi mà Radar vẫn nhắc | Tự nhận ra câu đã trả lời, có nút Đã trả lời rồi | 5.45.2, 5.47.1 |
| Khách hỏi mà app không trả lời | Nhận thêm nhiều kiểu câu, chừa 20% lượt cho khách, ghi lý do chưa trả lời | 5.50.0 |
| Báo cáo gọn, chỉ xem tổng quát, không trùng | Gom về Trang chủ | 5.49.0 |
| Đưa Khách hỏi lên Trang chủ | Nằm trên cùng Trang chủ | 5.51.0 |
| Bảng tỷ lệ up chỉ có số tổng | Mỗi tài khoản một dòng, kèm lý do bỏ lượt | 5.51.0 |
| Chỉnh số lần up theo số liệu | Radar tự gợi ý giảm, có nút đổi ngay | 5.56.0 |
| Nhận khách hỏi kỹ hơn | Thêm nhiều kiểu hỏi, bớt đáp nhầm người bán và tin rác | 5.56.0 |

### Cảnh báo và cài đặt
| Yêu cầu của Long | Kết quả | Bản |
|---|---|---|
| Gỡ nốt code của tab Bình luận cũ | Bỏ 7 đường gọi API và các hàm chỉ tab đó dùng, giữ nguyên dữ liệu | 5.80.1 |
| Dọn hằng tuần: lỗi sập app và code thừa | Ổ đầy hoặc dữ liệu bị khoá không làm tắt app hay kẹt tài khoản đăng, Cây sản phẩm hỏng thì tự dùng bản lưu | 5.80.0 |
| 39 lỗi Long đã duyệt, chia 6 nhóm | Xong cả 6 nhóm. Xem [VIEC-SUA-DOT-NAY.md](VIEC-SUA-DOT-NAY.md) | 5.65.0–5.70.0 |
| Hay báo tài khoản bị Facebook cảnh báo | Không còn đọc nhầm bài viết, nội quy và khung chat | 5.45.3–5.48.1 |
| Tìm nguyên nhân thật của thông báo "thử" | Do test chạy trên máy Long. Test không còn hiện thông báo | 5.54.0 |
| Vòng quét dừng mà không báo | Tự mở lại có giới hạn, quá thì dừng và báo rõ | 5.56.0 |
| Lọc bài trong Radar theo 3 ngày hoặc 1 ngày | Đổi lựa chọn 1 giờ thành 1 ngày | 5.56.1 |
| Tab trình duyệt không có logo | Đã thêm | 5.40.0 |
| Cài FFmpeg báo lỗi winget | Tải thẳng, không cần winget | 5.48.1 |

### Web và giao diện, làm cùng ChatGPT
| Phần | Bản |
|---|---|
| Chân trang và trình đơn khách chỉ còn các mục mua bán, liên hệ. Radar đặt bố cục chung cho mọi khách. | 5.83.1 |
| Radar xanh nỉ. Website đổi Mắt rồng, Nét chữ ký, Vân gỗ lúc 0 giờ Việt Nam. Xem từng bản trong Quản trị web → Giao diện. | 5.83.0 |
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

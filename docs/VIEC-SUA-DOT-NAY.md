# LC Radar · Việc đã duyệt, bàn từng nhóm rồi mới làm

Lập 24/12/2026, sau đợt soát bản 5.63.0. Đã sửa xong cả 6 nhóm, từ 5.65.0 đến 5.70.0. Giữ file này để tra lại.
**Luật của đợt này:** Long duyệt làm hết các nhóm còn lại (24/12), chỗ chưa chốt thì Claude chọn phương án an toàn và ghi rõ. Mỗi nhóm ra bản riêng, test xanh mới gộp.
Số thứ tự giữ nguyên theo danh sách Long đã duyệt. **Long bỏ: 1, 2, 7, 8.** Đường dẫn tính từ `radar/`.

| Nhóm | Gồm | Trạng thái |
|---|---|---|
| 1. Nhóm đăng bài | 5, kho 200 nhóm, mức đăng mỗi ngày | Xong ở 5.65.0 |
| 2. Tình trạng acc Facebook | 3, 4, 6 | Xong ở 5.66.0 |
| 3. Khách hỏi và đọc giá | 9 đến 17 | Xong ở 5.67.0 |
| 4. Bán, hoàn đơn, ký gửi | 18 đến 26 | Xong ở 5.68.0 |
| 5. Web lccues.com | 27 đến 36 | Xong ở 5.69.0 |
| 6. Bài đăng và giao diện | 6, 37 đến 43, xoá bài quá 1 tháng | Xong ở 5.70.0 |

## Nhóm 1 · Nhóm đăng bài

Long chốt 24/12: chia theo hãng (riêng và chung, đăng cả hai), nhóm các tỉnh đăng bình thường, thay 8 danh sách cũ, mỗi acc 140 lần một ngày rồi giảm khi bị Facebook cảnh báo.

- [x] **Kho nhóm, tối đa 200:** gom mọi nhóm Radar biết, xếp theo tên, tên mơ hồ thì hỏi AI, còn lại Long tự chọn. `src/group-pool.js`, `public/post-groups.js`
- [x] **Tách điểm quét khỏi chỗ đăng:** nhóm chỉ ngưng đăng khi Long tắt, không liên quan gậy, hoặc từ 2 acc đã gửi mà chưa bài nào lên. `src/group-pool.js` `read`
- [x] **Mức đăng mỗi ngày:** 140 cho mỗi acc, đổi một lần khi lên 5.65.0. Acc bị cảnh báo trong 14 ngày giữ mức đã hạ. `src/poster.js` `raiseLimits`
- [x] **Thường xuyên và thỉnh thoảng (5.65.1):** nửa số nhóm đăng thường xuyên, nửa thỉnh thoảng, lượt đăng 2:1. `src/group-pool.js` `alternate`
- [x] **5.** Nhóm vẫn tốt bị bỏ vì trong trang có bài chia sẻ đã xoá. `src/poster.js` `isGone`

**Chờ Long thử trên máy:** bấm **Dùng cách chia mới**, xem lại mục Cần em xem, cho từng acc tham gia các nhóm còn thiếu.

## Nhóm 2 · Tình trạng acc Facebook (xong, 5.66.0)

- [x] **3.** Một nhóm từ chối bài dò không làm acc nghỉ thêm, hai nhóm liền nhau mới tính. Trang chủ có khung Mức hạn chế của Facebook cho từng acc. `src/post-probe.js`, `src/acc-limits.js`, `public/dashboard.js`
- [x] **4.** Món bị 3 nhóm từ chối thì dừng riêng món đó, chỉ chỗ đáng nghi và gợi ý bản sửa, không phạt acc. `src/post-refused.js`, `public/post-refused.js`
- [x] **6.** Món vừa bán, đổi giá hay sửa giữa phiên chỉ bỏ món đó. `src/poster.js` `execPlan`

**Claude tự chọn:** ngưỡng 3 nhóm trong 7 ngày (`GROUPS` trong `src/post-refused.js`).

## Nhóm 3 · Khách hỏi và đọc giá (xong, 5.67.0)

- [x] **9.** Nhiều khách hỏi trong một lượt đọc thì báo đủ số người và tên. `src/comment-replies.js` `newBuyersText`
- [x] **10.** Khách mua viết "đánh hạng H", "rank I" không còn bị chặn. Chỉ tự chặn bài tổ chức giải, không đè danh sách tin cậy. Đọc lại bài 30 ngày và gỡ người bị chặn oan. `src/post-hints.js`, `src/post-refresh.js`
- [x] **11.** Một bộ đọc giá dùng chung cho Radar, Khách hỏi, Thị trường, Săn hàng. Tách giá bán, cọc, ship, bù, giá mua mới, quà tặng, số điện thoại. `src/price-text.js`
- [x] **12.** Khách tìm Revo, Cynergy khớp hàng trong kho dù tên món không ghi chữ carbon. `src/needs-match.js`
- [x] **13.** "Ai cần bán… ib em" là người mua. `src/post-hints.js`
- [x] **14.** Acc vào nhóm nào cũng đọc 0 bài thì báo, không bỏ nhóm. `src/scan-skip.js`
- [x] **15.** Đăng lại món cũ thì mở bài mới, theo ngày mới, vẫn nhớ ngày đăng lần đầu. `src/post-refresh.js` `repost`
- [x] **16.** Bài sửa thành ĐÃ BÁN hoặc đổi giá thì kho cập nhật. `src/post-refresh.js` `known`
- [x] **17.** Hai bài mở đầu giống nhau không lấy nhầm link, người đăng. `src/story-index.js`
- [x] Giá rao trong Thị trường cần từ 3 bài có giá. Ô "Dọn bài trùng" ghi đúng 7 ngày như app đang làm, em đổi số thì theo số đó.

**Chưa làm:** tự quét lại sau khi mở app, vì Long chưa chọn.

## Nhóm 4 · Bán, hoàn đơn, ký gửi (xong, 5.68.0)

- [x] **18.** Dòng nhiều cây: bán ngoài app hỏi 1 cây hay cả dòng, giá vốn nhân đúng số cây. `src/item-remove.js`, `src/market-capital.js`
- [x] **19.** Cây khách trả, bán lại thì mất doanh thu lần sau. Giờ hoàn đơn xoá giá, ngày, khách của lần cũ trên Notion, sổ hoàn vẫn giữ trong máy. `src/match.js`, `src/sales.js`
- [x] **20.** Hoàn đơn kẹt khi Drive cấp lại số thư mục hoặc đang khoá ảnh. Từng bước được lưu và tự thử lại. `src/sale-photos.js`
- [x] **21.** Khách trả món ký gửi thì dòng Notion về Còn hàng. `src/consign-notion.js`
- [x] **22.** Thư mục ảnh chỉ tự nối theo STT, tên giống thì gợi ý. `src/drive.js`
- [x] **23.** Notion về Còn hàng mà Radar vẫn Đã bán: hỏi là khách trả hay nhập thêm. `src/reopened.js`
- [x] **24.** So khách theo tài khoản Facebook, kiểu link nào cũng nhận. `src/customer-match.js`
- [x] **25.** Dùng lại tên thư mục ký gửi thì cây mới có mã KG riêng. `src/consign.js`
- [x] **26.** Tự tạo dòng "KG012 · tên" trên Notion, đổi theo khi bán, trả chủ, khách trả. `src/consign-notion.js`

**Claude chọn khi Long chưa chốt:** tự tạo dòng KG (tắt được trong Cài đặt), cây khách trả giữ lại dòng gốc, bán 1 cây thì phần còn lại vẫn đăng, nhập thêm thì bài cũ dừng tới khi có ảnh mới.

## Nhóm 5 · Web lccues.com (xong, 5.69.0)

- [x] **27.** Giá thu gõ tắt trong tên hoặc mô tả lọt lên web. `src/web/build.js`
- [x] **28.** Món giữ cọc vẫn hiện còn hàng. `src/web/drive-scan.js`
- [x] **29.** Link cũ của món đã gỡ mở ra trang vỡ. `src/web/hostinger.htaccess`
- [x] **30.** Web tự đăng lỗi mà Trang chủ không báo. `src/dashboard.js`
- [x] **31.** Báo Đã đăng khi chưa kiểm lại web thật. `src/web/deploy.js`
- [x] **32.** Bị chặn đăng web mà không nói món nào, ô nào. `src/web/build.js`
- [x] **33.** Một ảnh hỏng chặn cả web. `src/web/deploy.js`
- [x] **34.** Máy chủ showroom giữ bản kho riêng. `src/showroom/server.js`
- [x] **35.** Mọi khách web chung một hạn mức gửi. `src/showroom/server.js`
- [x] **36.** Ảnh nhỏ bị phóng to. `src/web/images.js`
- [x] Khách gửi yêu cầu từ web thì báo ở Trang chủ. Khỏi đọc lại toàn bộ ảnh Drive mỗi 10 phút.

**Đã chọn:** món giữ cọc ghi "Đang giữ", vẫn xem được. Số 34 và 35 cần cập nhật máy chủ showroom mới có tác dụng.

## Nhóm 6 · Bài đăng và giao diện (xong, 5.70.0)

- [x] **Xoá bài đăng quá 1 tháng.** Xoá trên Facebook, mặc định tắt, Long tự bật. Tối đa 10 bài/ngày mỗi acc, cách nhau ít nhất 25 phút, món đã bán trước, bài có khách hỏi trong 7 ngày thì để lại, acc bị cảnh báo thì ngừng 7 ngày. Chỉ bấm khi khớp link, chữ bài, menu của mình và hộp hỏi xoá. `src/post-expire.js`. Chưa thử được trên Facebook thật.
- [x] **37.** Bật bài chưa có ảnh thì tự gắn ảnh từ thư mục, thư mục trống thì hỏi. `src/job-photos.js`, `public/post-jobs.js`
- [x] **38.** Còn chữ chưa lưu thì không tự tải lại sau cập nhật. `public/app-exit.js`
- [x] **39.** Đối soát lượt gửi đợi hai bảng vẽ xong mới cuộn. `public/post-report.js`
- [x] **40.** Tên món dài xuống dòng. `public/post-layout.css`
- [x] **41.** Món thiếu giá báo Nhập giá. `public/caption-prices.js`
- [x] **42.** Bỏ chữ chỉ tới Chạy thử, Đăng ngay. `public/index.html`, `docs/HUONG-DAN-TONG-THE.md`
- [x] **43.** Lưu lỗi thì công tắc bài về chỗ cũ. `public/post-jobs.js`
- [x] Bỏ mục Đã đăng ở Chờ lên bài, cảnh báo của nó chuyển sang Bài đăng. Mỗi acc một khung ở Tài khoản (`public/acc-health.js`). Bỏ kiểu dáng dưới 600px và thanh menu dưới đáy, vì app chỉ mở được trên máy chạy nó.

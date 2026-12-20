# LC Cues · Máy chủ showroom

Ứng dụng khách, máy chủ showroom và Radar cùng dùng giao ước này. Các đường dẫn bắt đầu bằng `/api/showroom`. Dịch vụ chạy độc lập với Radar. Mỗi yêu cầu có một mã tra cứu riêng tư, không cần tạo tài khoản.

## Chạy thử trên máy

1. Dùng Node 22.13 trở lên và các thư viện trong `radar/package-lock.json`. Tạo bản xem thử từ mục Web của Radar để có thư mục `web-dist`.
2. Tại `radar`, thiết lập biến môi trường riêng cho máy chủ. Khóa `LC_SHOWROOM_ADMIN_TOKEN` cần tối thiểu 32 ký tự ngẫu nhiên. Chuyển cùng khóa đó cho tiến trình Radar để đọc hộp thư. Trong môi trường thật, lưu khóa trong trình quản lý bí mật và dùng lại sau khi khởi động.
3. Lệnh PowerShell bên dưới tạo khóa dùng thử trong phiên hiện tại. Máy chủ chỉ nghe tại `127.0.0.1`. Mở `http://127.0.0.1:8787/`. Dừng bằng Ctrl+C.

```powershell
$env:LC_SHOWROOM_ADMIN_TOKEN = node -p "require('node:crypto').randomBytes(32).toString('base64url')"
$env:LC_SHOWROOM_DATA_DIR = "$PWD/data/showroom"
$env:LC_SHOWROOM_PUBLIC_DIR = "$PWD/data/web-dist"
$env:LC_SHOWROOM_PORT = '8787'
$env:LC_SHOWROOM_URL = 'http://127.0.0.1:8787'
node src/showroom/server.js
```

Khi mở Radar, tiến trình Radar cần nhận cùng `LC_SHOWROOM_URL` và `LC_SHOWROOM_ADMIN_TOKEN`. Dùng URL gốc HTTPS của máy chủ khi đặt ở xa. Hai biến đặt ở cửa sổ PowerShell chỉ có hiệu lực trong cửa sổ đó và các tiến trình được mở từ cửa sổ này.

Để hoạt động khi máy cá nhân tắt, đặt dịch vụ trên máy chủ Node chạy liên tục với ổ đĩa bền vững. Đặt `LC_SHOWROOM_DATA_DIR` ngoài `LC_SHOWROOM_PUBLIC_DIR`. Dùng reverse proxy HTTPS cùng tên miền cho cả web và API, chuyển nguyên Host. Nếu cần phân biệt hạn mức theo IP sau proxy, đặt `LC_SHOWROOM_TRUST_PROXY=1` khi proxy cục bộ ghi đè `X-Forwarded-For` bằng IP khách. Giữ bản xuất công khai và `catalog.json` của dịch vụ đồng bộ bằng cách thay toàn bộ thư mục công khai sau mỗi lần dựng. Việc tải bản tĩnh lên Hostinger bằng lệnh hiện có chỉ xuất giao diện.

## Phía khách

- `GET /status` trả `{ok:true,held:["001","K03"]}` cho các mã đang giữ. Catalog thiếu, hỏng, có mã bị trùng hoặc thiếu trạng thái bán trả 503. Khi đó các lượt chưa hết hạn vẫn được bảo lưu đến lúc đọc được kho. Mỗi mã giữ riêng, kể cả khi dùng cùng bộ ảnh.
- `GET /history?code=007&unit=<unitKey>` trả `{points:[{at,price}]}` theo thời gian tăng dần, tối đa 30 mốc giá công khai trong 90 ngày. Lấy `unit` từ `catalog.json` khi có. Mã đã rời kho trả 404, đổi cây trả 409, kho lỗi trả 503. Chỉ tính giá mà dịch vụ đã đọc được. Dịch vụ kiểm tra khi mở, khi xử lý giao dịch và mỗi phút. Mã rời kho hoặc đổi cây sẽ mất chuỗi cũ.
- `POST /requests` nhận JSON `{kind, code?, name?, contact, message, budget?, asking?, appointment?, consent:true, photos?, requestId}`. Mỗi lần gửi tạo `requestId` bằng `crypto.randomUUID()`. Thử lại sau lỗi mạng phải dùng cùng mã và nội dung. Trả `{id, token, kind, code, status, createdAt, updatedAt, expiresAt, reply}`. Mã HTTP 201 cho lần đầu, 200 khi gửi lại. Mã 409 khi nội dung đổi hoặc cây không còn trống.
- Với `hold`, gửi thêm `expectedUnit` bằng `unitKey` trong bản đang xem nếu có và `expectedPrice` bằng giá nguyên VND hoặc null khi hỏi giá. Khác cây hay khác giá trả 409. Khóa 32 ký tự hex đại diện cho một cây cụ thể, tách biệt với mã bán có thể dùng lại. Bản cũ thiếu khóa cần đối chiếu thủ công khi ảnh hoặc tên thay đổi.
- `GET /track` và `POST /cancel` gửi `Authorization: Bearer <token>` của riêng yêu cầu. Cùng dạng kết quả như lúc tạo, lược bỏ `token`. Khách tự hủy khi đang ở `new` hoặc `reviewing`, hoặc ngừng nhận tin `hunt` / `alert` đã xác nhận. Sau khi chốt, khách liên hệ cửa hàng để đổi.
- Với `alert`, trang gửi thêm `expectedTargets:[{code,unitKey,displayPrice}]`. Dùng null khi thiếu khóa hoặc giá. Mỗi mã chỉ có một lần và phải khớp với các mã khách chọn. Nếu một cây vừa đổi giá hoặc được thay bằng cây khác, dịch vụ trả 409 và hủy toàn bộ lần ghi. Yêu cầu cũ vẫn được đọc theo định dạng cũ.
- Khi có kết quả, `GET /track` và chi tiết yêu cầu trong Radar bổ sung `matches:[{code,reason,unitKey?}]`. Theo dõi giá căn cứ giá lúc đăng ký, trạng thái giữ và ngân sách. Tìm cơ chỉ lấy hàng mới xuất hiện sau yêu cầu, còn trống và hợp tiêu chí. Khách tra bằng mã để xem kết quả. Cửa hàng chủ động liên hệ khi cần.
- `kind` gồm `inquiry` (tư vấn), `hunt` (tìm cơ), `alert` (theo dõi), `trade` (lên đời), `consign` (ký gửi), `visit` (hẹn thử), `hold` (giữ chỗ). `code` là chuỗi như `"007"` hoặc `"K03"`, bắt buộc cho giữ chỗ. Chỉ giữ mã còn bán trong `catalog.json`. Giữ chỗ tự hết hạn sau 30 phút, chưa phải giao dịch đặt cọc.
- `name` tối đa 100 ký tự, `contact` 3–150, `message` tối đa 2.000. `budget` và `asking` là số nguyên VND hoặc null. `appointment` bắt buộc khi hẹn thử, nhận giờ ISO có múi giờ hoặc giờ địa phương Việt Nam `YYYY-MM-DDTHH:mm`. `photos` tối đa 4 ảnh JPEG dạng data URL, tối đa 1 MiB mỗi ảnh, 16 megapixel, tổng JSON tối đa 6 MiB. Ảnh được nén lại và loại metadata.
- Thời điểm trong phản hồi dùng mili giây Unix. Dữ liệu thiếu là chuỗi rỗng hoặc null cho số. Mọi lỗi có dạng `{error:"Lời nhắn tiếng Việt"}`. Chỉ gửi mã tra cứu trong header, không đưa vào URL, log hoặc Analytics.

## Phía Radar

Toàn bộ API dưới đây yêu cầu `Authorization: Bearer <adminToken>` từ tiến trình máy chủ Radar. Giữ khóa quản trị ngoài thư mục public. Không chuyển khóa xuống trình duyệt.

- `GET /admin/requests?kind=hunt&status=new&code=007&q=peri&limit=30&offset=0`. Từng bộ lọc là tùy chọn. `status=active` lấy các yêu cầu chưa kết thúc. `limit` tối đa 100. Trả `{items, total, limit, offset}`, mới nhất trước.
- Mỗi phần tử có `{id, kind, code, name, contact, message, budget, asking, appointment, status, reply, photoCount, createdAt, updatedAt, expiresAt}`. `id` là UUID. Phản hồi bỏ mã tra cứu của khách, ảnh tách riêng. `appointment` là chuỗi ISO UTC hoặc rỗng.
- `GET /admin/requests/<id>` trả một phần tử như trên. Yêu cầu giữ chỗ có thêm `hold:{name?,price?,state,currentPrice?}`. Tên và giá lưu tại thời điểm giữ, `currentPrice` chỉ có khi khớp cây. `state` có thể là `same`, `removed`, `replaced`, `unknown`. Bản cũ thiếu biên nhận trả `unknown`. Khi giá thay đổi sau lúc giữ, Radar nhắc người xử lý đối chiếu với khách.
- `GET /admin/catalog` chỉ trả các mã đang bán dưới dạng `{products:[{code,name,unitKey?,displayPrice}]}`. Bấm **Đối chiếu kho** trong Hộp thư để so với bản xem thử trên máy. Chỉ kiểm tra mã, cây, tên và giá giữa hai bản xuất. Drive, Notion, ảnh, thông số và trang tĩnh ở một máy chủ khác nằm ngoài phép so sánh này.
- `GET /admin/requests/<id>/photos/0` trả JPEG. Chỉ số từ 0 đến `photoCount - 1`.
- `PATCH /admin/requests/<id>` nhận `{status?,reply?,updatedAt?}`, trả trực tiếp bản ghi đã cập nhật. Nên gửi `updatedAt` lần đọc cuối, lỗi 409 cần tải lại. `reply` tối đa 1.000 ký tự, khách sẽ nhìn thấy khi tra cứu. Không ghi thông tin nội bộ vào đây.
- `GET /admin/stats` trả `{total,active,held,byKind,byStatus,demand,overview}`. `held` là số cây giữ chỗ. `byKind` và `byStatus` là object đếm theo khóa. `demand` là danh sách tối đa 30 mã có yêu cầu tìm/theo dõi đang mở, mỗi phần tử `{code,count,minBudget,maxBudget}`, đếm liên hệ riêng biệt.
- `overview:{count,waiting,hasCatalog,topics}` đếm các liên hệ riêng đang tìm hoặc theo dõi, trong đó `waiting` đếm người có tiêu chí tìm cụ thể chưa khớp kho. Khi `hasCatalog=false` cần kiểm tra lại kho. Mỗi nhóm có `dimension` (nhu cầu, mã, hãng, dòng hoặc loại), `label`, `count`, `waiting`, `minBudget`, `maxBudget`, tối đa ba `examples` là ID yêu cầu và ba `codes` gợi ý. Một người có thể thuộc nhiều nhóm.
- `DELETE /admin/requests/<id>` chỉ dành cho hồ sơ đã kết thúc. Xóa cả ảnh, trả `{ok:true}`.

| Trạng thái | Ý nghĩa | Chuyển tiếp |
| --- | --- | --- |
| `new` | Đã tiếp nhận | reviewing, confirmed, completed, cancelled |
| `reviewing` | Đang xử lý | confirmed, completed, cancelled |
| `confirmed` | Đã xác nhận | shipping, completed, cancelled |
| `shipping` | Đang giao | completed, cancelled |
| `completed` | Hoàn tất | Kết thúc |
| `cancelled` | Đã hủy | Kết thúc |
| `expired` | Hết hạn | Kết thúc |

Trạng thái `expired` do hệ thống đặt. Khi xác nhận giữ hàng, thời hạn tăng thành 24 giờ kể từ lúc xác nhận. Khi đang giao, đơn cũ vẫn giữ lịch sử kể cả khi mã đã chuyển sang cây mới. Sau khi hoàn tất, cây cũ còn trên catalog tiếp tục bị khóa đến khi catalog gỡ hoặc thay cây. Khi giao xong, cập nhật trạng thái bán trên Kho và xuất lại catalog trước khi mở cho người khác giữ. Trả lời, đổi trạng thái, xác nhận giữ chỗ ở đây chỉ cập nhật yêu cầu trong showroom. Mọi tác vụ liên hệ, thu tiền và ghi bán do cửa hàng quyết định.

## Lưu dữ liệu và thử lại

- Dịch vụ lưu yêu cầu và ảnh riêng trong SQLite ở `LC_SHOWROOM_DATA_DIR`. Mỗi giờ hệ thống cho hết hạn những hồ sơ mới, đang xử lý hoặc đã xác nhận mà 180 ngày chưa cập nhật. Hồ sơ đã hủy, đã hoàn tất hoặc hết hạn được xóa cùng ảnh sau 90 ngày tính từ lần cập nhật cuối.
- Khi gửi lại cùng `requestId` và nội dung, dịch vụ trả về trạng thái hiện tại cùng mã tra cứu ban đầu trong thời gian còn hồ sơ, kể cả khi khởi động lại. Hãy lưu mã tra cứu sau khi nhận. Nếu yêu cầu giữ chỗ đã hết hạn, muốn giữ lần nữa cần tạo yêu cầu mới.
- Mỗi tiến trình giới hạn 180 lượt đọc/ghi API khách mỗi phút và 20 lượt gửi trong 10 phút trên mỗi IP, tối đa 8 lần nhận nội dung gửi đồng thời. Mỗi liên hệ tạo tối đa 8 yêu cầu trong 10 phút trên cơ sở dữ liệu chung.
- Trong tab đang sử dụng, mục Tra cứu giữ thông tin lần gửi chưa nhận được phản hồi tối đa 24 giờ. Sau khi tải lại, tab còn mã gửi, thời điểm, loại, mã sản phẩm và các mốc đối chiếu công khai. Người dùng nhập lại đúng liên hệ, lời nhắn và ảnh để nhận biên nhận cũ.
- Nếu trình duyệt gặp lỗi 413, giảm số lượng hoặc dung lượng ảnh trước khi gửi lại. Lỗi 429 báo cần chờ rồi thử lại. Lỗi 503 khi giữ hàng báo kho đang cập nhật, khách vẫn có thể tra cứu hồ sơ đã tạo.

# Chi tiêu & Lịch (PWA)

Offline-first: mọi thao tác ghi vào máy trước (IndexedDB), có mạng và đã đăng nhập thì tự đồng bộ lên Supabase.

## Tính năng
- Danh mục thu / chi / lịch trình tự tạo, sửa, xóa, đổi màu
- Chat nhập liệu (gõ, nói tiếng Việt, chụp/chọn ảnh bill hoặc thời khóa biểu) → thẻ đề xuất → **Chấp nhận / Sửa / Từ chối** mới lưu thật
- AI thật (Gemini qua Supabase Edge Function); offline hoặc hết lượt thì tự dùng parser nội bộ (chỉ cho chữ, ảnh cần AI)
- Chia tiền với bạn (người trả + phần từng người), tính nợ, nút "Đã thanh toán"
- Bạn bè thật: kết bạn bằng mã mời; chia tiền thì bạn bè nhận yêu cầu và phải Chấp nhận; báo "đã thanh toán" thì bên kia xác nhận
- Lịch tháng, màu riêng từng sự kiện, địa điểm, ghi chú, lặp hàng ngày/tuần hoặc không lặp
- Thống kê thu/chi theo tháng và theo danh mục
- Đăng ký / đăng nhập, đồng bộ nhiều thiết bị
- Theme sáng/tối, màu chủ đạo, màu nền

## Chạy thử trên máy
```
npm install
npm run dev
```
Chưa cấu hình Supabase thì app vẫn chạy đầy đủ offline (chỉ chưa có đăng nhập, đồng bộ, AI thật).

## Cài đặt Supabase (một lần)
1. Supabase → **SQL Editor** → dán toàn bộ `supabase/schema.sql` → Run.
2. **Project Settings → API**: copy `Project URL` và `anon` (publishable) key. **Không** dùng `service_role` ở phía app.
3. **Authentication → Providers → Email**: bật. Nếu muốn đăng ký xong dùng ngay, tắt "Confirm email".
4. **Authentication → URL Configuration**: đặt Site URL là địa chỉ app trên Cloudflare (ví dụ `https://ten-app.pages.dev`), và thêm cùng địa chỉ đó vào **Redirect URLs**. Cần cho liên kết "Quên mật khẩu" trong email mở lại đúng app.
5. **AI**: lấy API key tại Google AI Studio (aistudio.google.com), rồi:
   - Edge Functions → **Secrets**: thêm `GEMINI_API_KEY`. Tùy chọn: `GEMINI_MODEL` (mặc định `gemini-3.5-flash-lite`; xem trong AI Studio model nào đang có gói miễn phí và đổi nếu cần), `AI_DAILY_LIMIT` (mặc định 60 lượt/người/ngày).
   - Edge Functions → **Deploy a new function** tên `parse`, dán nội dung `supabase/functions/parse/index.ts`. (Hoặc dùng Supabase CLI: `supabase functions deploy parse`.)

Lưu ý quyền riêng tư: gói miễn phí của Google có thể dùng nội dung gửi lên để cải thiện sản phẩm. Câu chat và ảnh bill/thời khóa biểu sẽ đi qua Google khi dùng AI. Không muốn thì không đăng nhập / không cấu hình AI, app dùng parser nội bộ.

### Bật tính năng bạn bè (một lần)
Supabase → SQL Editor → dán toàn bộ `supabase/friends.sql` → Run (chạy sau `schema.sql`; chạy lại vẫn an toàn).
Chưa chạy file này thì app vẫn dùng bình thường, chỉ chưa kết bạn được.

Cách dùng: Giao dịch → **👥 Bạn bè** → gửi mã mời cho bạn, hoặc nhập mã của bạn. Cả hai cần có tài khoản và đăng nhập.
- Chỉ **người trả tiền** gửi yêu cầu chia tiền. Người nhận bấm **Chấp nhận** thì khoản đó mới vào chi tiêu của họ; **Từ chối** thì không.
- Với bạn đã kết nối, nợ chỉ tính phần bạn đó đã chấp nhận (khoản đang chờ hiện riêng), để hai bên luôn khớp số.
- Người chưa kết bạn vẫn chỉ là **ghi chú** nợ trên máy bạn, không gửi gì đi.
- **Đã thanh toán** với bạn đã kết nối: một bên báo, bên kia **Xác nhận** thì nợ mới về 0.
- Khoản đã gửi yêu cầu thì không đổi được số tiền/cách chia; khoản bạn đã chấp nhận thì không xóa được. Cần mạng để gửi, trả lời và hủy yêu cầu.
- Các khoản ghi chú từ trước khi kết bạn vẫn chỉ nằm trên máy bạn, bạn bè không thấy.
- Bạn bè chỉ thấy nội dung từng yêu cầu bạn gửi, không bao giờ thấy chi tiêu hay lịch khác của bạn.

### Tự deploy hàm `parse` (không cần dán code nữa)
1. Supabase → Account (góc phải trên) → **Access Tokens** → tạo token. Không gửi token này cho ai.
2. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**: tên `SUPABASE_ACCESS_TOKEN`, giá trị là token vừa tạo.
3. Từ đó mỗi lần merge vào `main` có đổi file trong `supabase/functions`, GitHub tự deploy (xem tab **Actions**). Chạy tay: Actions → Deploy Supabase functions → Run workflow.

## Cloudflare Pages
- Build command: `npm run build`, output directory: `dist`
- Settings → Environment variables (Production): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (xem `.env.example`)
- Mỗi lần push lên GitHub, Cloudflare tự build lại.

## Cài lên Android
Mở địa chỉ `https://...pages.dev` bằng Chrome, menu ⋮ → "Cài đặt ứng dụng". Mở app một lần khi có mạng để lưu sẵn bản dùng offline.
Giọng nói dùng Web Speech API của Chrome, cần mạng và quyền micro.

## Quy ước đồng bộ
Mọi bản ghi có `id` (UUID), `updatedAt`, `deleted` (xóa mềm), `synced`. Kéo trước (bản `updatedAt` mới hơn thắng), đẩy sau.
Danh mục mặc định có id cố định `default-N` và không tự đẩy lên cloud cho đến khi bạn sửa.

## Chưa làm
Không còn việc nào trong danh sách này.

## Nhắc lịch (thông báo đẩy)

Trong **Cài đặt → Nhắc lịch trình** bật nhắc và chọn báo trước bao lâu (đúng giờ, 5 phút... 1 ngày, hoặc tự nhập số phút). Từng lịch có thể đặt riêng hoặc tắt trong màn sửa lịch. Lịch cả ngày được báo lúc 8 giờ sáng.

- **Chỉ cần bật trong app:** nhắc hoạt động khi app đang mở (kể cả offline).
- **Nhắc cả khi đã đóng app** (cần thiết lập một lần):
  1. Supabase → Database → Extensions: bật `pg_cron` và `pg_net`.
  2. SQL Editor: dán và chạy `supabase/notify.sql`.
  3. Merge vào `main` để GitHub Action deploy hàm `notify` (hoặc deploy tay như hàm `parse`).
  4. Trong app (đã đăng nhập): Cài đặt → bật nhắc → **Gửi thử thông báo**.
  Khóa VAPID do hàm `notify` tự tạo và lưu trong database, bạn không phải dán khóa bí mật nào.

Thông báo đẩy cũng báo khi bạn bè gửi yêu cầu chia tiền hoặc báo thanh toán (dùng chung công tắc Nhắc lịch trình trong Cài đặt).

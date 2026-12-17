# Chi tiêu & Lịch (PWA)

Offline-first: mọi thao tác ghi vào máy trước (IndexedDB), có mạng và đã đăng nhập thì tự đồng bộ lên Supabase.

## Tính năng
- Danh mục thu / chi / lịch trình tự tạo, sửa, xóa, đổi màu
- Chat nhập liệu (gõ, nói tiếng Việt, chụp/chọn ảnh bill hoặc thời khóa biểu) → thẻ đề xuất → **Chấp nhận / Sửa / Từ chối** mới lưu thật
- AI thật (Gemini qua Supabase Edge Function); offline hoặc hết lượt thì tự dùng parser nội bộ (chỉ cho chữ, ảnh cần AI)
- Chia tiền với bạn (người trả + phần từng người), tính nợ, nút "Đã thanh toán"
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
4. **Authentication → URL Configuration**: đặt Site URL là địa chỉ app trên Cloudflare (ví dụ `https://ten-app.pages.dev`).
5. **AI**: lấy API key tại Google AI Studio (aistudio.google.com), rồi:
   - Edge Functions → **Secrets**: thêm `GEMINI_API_KEY`. Tùy chọn: `GEMINI_MODEL` (mặc định `gemini-3.5-flash-lite`; xem trong AI Studio model nào đang có gói miễn phí và đổi nếu cần), `AI_DAILY_LIMIT` (mặc định 60 lượt/người/ngày).
   - Edge Functions → **Deploy a new function** tên `parse`, dán nội dung `supabase/functions/parse/index.ts`. (Hoặc dùng Supabase CLI: `supabase functions deploy parse`.)

Lưu ý quyền riêng tư: gói miễn phí của Google có thể dùng nội dung gửi lên để cải thiện sản phẩm. Câu chat và ảnh bill/thời khóa biểu sẽ đi qua Google khi dùng AI. Không muốn thì không đăng nhập / không cấu hình AI, app dùng parser nội bộ.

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
Nhóm thật với bạn bè (mỗi người một tài khoản), thông báo nhắc lịch, quên mật khẩu, sửa riêng một lần của sự kiện lặp.

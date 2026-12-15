# Chi tiêu & Lịch (PWA)

Giai đoạn 1: chạy hoàn toàn offline, dữ liệu lưu trong IndexedDB trên máy.

## Chạy thử
```
npm install
npm run dev        # mở http://localhost:5173
npm run build      # build bản production vào thư mục dist
npm run preview
```

## Cài lên Android
Deploy thư mục `dist` lên Cloudflare Pages hoặc Vercel (HTTPS), mở bằng Chrome trên Android,
chọn menu ⋮ → "Cài đặt ứng dụng" / "Thêm vào màn hình chính".

## Đã có
- Danh mục thu / chi / lịch trình tự tạo, sửa, xóa, đổi màu
- Giao dịch, chia tiền với bạn (người trả + phần từng người), nút "Đã thanh toán"
- Lịch tháng, màu theo loại hoặc màu riêng từng sự kiện, địa điểm, ghi chú,
  lặp hàng ngày / hàng tuần (chọn thứ, ngày kết thúc) hoặc không lặp, xóa riêng một lần
- Tổng quan + biểu đồ thu/chi 6 tháng
- Theme sáng / tối / theo máy, màu chủ đạo, màu nền

## Quy ước dữ liệu (để đồng bộ cloud ở giai đoạn 3)
Mọi bản ghi có `id` (UUID), `updatedAt`, `deleted` (xóa mềm), `synced` (0 = chưa đẩy lên Supabase).

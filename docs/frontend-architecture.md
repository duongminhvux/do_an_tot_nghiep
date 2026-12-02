# Kiến trúc frontend VocaLearn

Web và Admin Web dùng cùng luồng **Page / Component → Feature Hook → API Service → Axios Client → API Gateway**.

| Tầng | Trách nhiệm |
| --- | --- |
| Page và component | Render, điều hướng, tương tác, modal, filter, audio và bản nháp người dùng. Giữ dữ liệu phục vụ chỉnh sửa độc lập ở local state. |
| Feature hook | Gom truy vấn, mutation, lỗi và invalidation của một luồng có liên quan. Đặt ở `features/<feature>/use-*.ts`. Query đơn giản dùng ngay trong UI nếu đã gọi service và việc tách hook chỉ tạo thêm một lớp chuyển tiếp. |
| API service | Khai báo URL, method, params, payload và kiểu response. Đặt ở `services/<domain>.service.ts` hoặc cùng feature nếu service chỉ thuộc feature đó. Dùng kiểu trong `@repo/shared-types` khi hai app thực sự dùng cùng hợp đồng. |
| Axios client | Quản lý base URL, cookie, token, refresh và interceptor. Mỗi app giữ client riêng. Web xử lý phiên học viên. Admin giữ phiên quản trị, quyền và cơ chế làm mới quyền khi nhận HTTP 403. |

## Server state và cache

- Dùng TanStack Query cho dữ liệu server. Với key mới, đặt namespace nghiệp vụ ở đầu, sau đó là tài nguyên và các tham số xác định response. Hai endpoint trả dữ liệu khác nhau cần key khác nhau, kể cả khi kiểu dữ liệu tương tự.
- Khi sửa feature đang có cache, giữ các key còn được chỗ khác dùng hoặc cập nhật đồng thời tất cả nơi truy vấn và invalidate. Dùng response mutation để cập nhật cache khi server trả đủ dữ liệu. Invalidate các truy vấn phụ thuộc khi cần đọc lại từ server.
- Dùng Redux cho client state dùng chung như phiên đăng nhập, React Hook Form cho biểu mẫu có validation và local state cho tương tác. Giữ bản nháp khi request lỗi. Phân biệt lỗi đọc dữ liệu với lỗi lưu, và dùng kiểu lỗi có kiểm tra trước khi đọc response.

## Ngoại lệ

- Next.js Server Component có thể fetch ở server để giữ hành vi cache và render của Next.js.
- Gửi sự kiện khi đóng trang có thể dùng `fetch` với `keepalive` hoặc `sendBeacon`. Giữ idempotency key và event ID của các thao tác có thể gửi lại.
- Socket.IO điều khiển vòng đời trận Arena, reconnect và cập nhật presence. Giữ snapshot server làm nguồn xác định trạng thái. Khi kết hợp snapshot với HTTP, xử lý kết quả đến muộn để tránh ghi đè sự kiện mới hơn.
- Media, streaming, upload và download dùng cơ chế phù hợp với trình duyệt. Bản nháp đáp án, đồng hồ và hàng đợi lưu của lượt thi TOEIC có vòng đời riêng trong `useToeicAttempt`.

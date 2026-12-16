# Mapsteps

Website hướng dẫn GIS/BIM theo từng bước, gồm OCR chạy trong trình duyệt và trợ lý chat GIS/BIM dùng OpenAI API. Mapsteps **không tạo ảnh AI**.

Bản tiếng Trung phồn thể và thư viện cũng có file ở thư mục gốc: `zh-tw.html` và `zh-tw-tutorials.html`. Hai nút ngôn ngữ chuyển qua lại trong cùng website; bản thư mục `/zh-tw/` vẫn được giữ để tương thích.

## Đưa mã nguồn lên GitHub

Tạo repository mới (nên để Private lúc đầu nếu miu chưa muốn công khai mã), rồi tải toàn bộ file/thư mục trong gói này lên repository, giữ nguyên `tutorial-assets/`.

## Chạy thử trên máy

1. Cài Node.js 20 trở lên.
2. Sao chép `.env.example` thành `.env`.
3. Điền `OPENAI_API_KEY` trong `.env`. Không tải file `.env` lên GitHub, không dán key vào HTML.
4. Chạy `npm start`, rồi mở địa chỉ cổng được in ra.

Chat dùng OpenAI API nên tính phí riêng theo mức sử dụng. Máy chủ giới hạn mặc định 30 yêu cầu/ngày và 12 yêu cầu/phút cho mỗi địa chỉ IP. Có thể thay đổi `OPENAI_DAILY_REQUEST_LIMIT` và `OPENAI_MODEL` trong biến môi trường.

## Đưa website và chat lên mạng

GitHub Pages chỉ chạy HTML/CSS/JavaScript tĩnh, **không chạy `server.js`**. Vì vậy Pages một mình không thể giữ API key bí mật hoặc xử lý chat.

Để chạy website kèm chatbot, triển khai repository này thành Node Web Service trên dịch vụ hosting hỗ trợ Node.js (ví dụ Render): Build command `npm install`, Start command `npm start`; thêm `OPENAI_API_KEY` trong phần Environment/Secrets của hosting. Không commit `.env`. Khi chạy trên hosting, website và API được phục vụ cùng domain.

## Quyền riêng tư

Nội dung chat được gửi tới OpenAI API để tạo câu trả lời. Tệp PDF/ảnh xử lý OCR trong trình duyệt không tự gửi lên API chat. Trợ lý không thay thế yêu cầu bài tập hoặc kiểm chứng dữ liệu thực tế.

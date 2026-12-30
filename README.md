# EchoStep · Luyện nghe và nói mỗi ngày (V1)

Không gian luyện **Listening & Speaking** 20 phút mỗi ngày dành cho Hoàng (sinh viên năm hai AI & Data Science hướng tới IELTS 6.0–7.0 và du học châu Âu).

> **Lưu ý minh bạch:** EchoStep V1 không suy ra điểm IELTS từ chuỗi ngày học, tỷ lệ chép chính tả hay bài tự đánh giá. Để đạt band tổng IELTS 6.0–7.0, cần kết hợp luyện thêm **Reading** và **Writing**. Nguồn đề luyện chính thống: [IELTS Sample Test Questions](https://ielts.org/take-a-test/preparation-resources/sample-test-questions).

## Chạy nhanh (1 lệnh sau khi cài đặt)

```bash
npm install
npm run dev
```

Mở trình duyệt tại `http://localhost:5173`. API và scheduler chạy tại `http://127.0.0.1:3001`. Cơ sở dữ liệu SQLite (`./data/echostep.sqlite`) tự chạy migration và nạp sẵn 14 bài học gốc khi khởi động — **không cần khóa AI**.

### Chạy bản production local

```bash
npm run build
npm start
```

Mở `http://127.0.0.1:3001`.

### Các lệnh hữu ích

| Lệnh | Mục đích |
|---|---|
| `npm run dev` | Chạy song song server API/scheduler + Vite dev client |
| `npm run build` | Kiểm tra TypeScript, build giao diện (`dist/`) và server (`dist-server/`) |
| `npm start` | Chạy server production phục vụ `dist/` + API + scheduler |
| `npm run seed` | Chạy migration & seed 14 bài an toàn (idempotent, chạy lặp không trùng) |
| `npm test` | Chạy toàn bộ unit & integration test (Vitest) |
| `npm run reminder:check` | Chạy kiểm tra nhắc học độc lập (dùng cho Task Scheduler/cron ngoài) |

## Cấu hình `.env`

Sao chép `.env.example` thành `.env` khi muốn tùy chỉnh:

- `PORT`, `HOST`, `DB_PATH`: cổng, host và tệp SQLite.
- `INTERNAL_REMINDER_TOKEN`: khóa bí mật bảo vệ `POST /api/internal/reminders/run`.
- `REMINDER_DRY_RUN=true`: mặc định không gửi push thật. Đặt `false` khi đã cấu hình VAPID.
- `REMINDER_POLL_SECONDS=60`: chu kỳ scheduler chạy độc lập trong tiến trình server (đặt `0` nếu dùng cron ngoài).
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`: tạo bằng `npx web-push generate-vapid-keys` để bật Web Push thật. Nếu để trống, ứng dụng báo **Chưa kết nối Push** và vẫn nhắc trong app.

## Sao lưu & khôi phục dữ liệu SQLite

- **Sao lưu:** sao chép tệp `./data/echostep.sqlite` (cùng `-wal` và `-shm` nếu đang chạy, hoặc dùng `.backup` của SQLite khi server dừng):
  ```bash
  copy data\echostep.sqlite data\echostep.backup.sqlite
  ```
- **Khôi phục:** dừng server, đổi tên bản backup về `data\echostep.sqlite` rồi chạy `npm start`. Migration và seed sẽ tự đảm bảo schema đầy đủ mà không ghi đè lịch sử học.

## Kiến trúc ngắn gọn (dễ tự bảo vệ đồ án)

1. **Luồng dữ liệu:** `src/App.tsx` gọi `/api/dashboard` (kèm session cookie `HttpOnly` do server cấp — không tin `userId` client tự gửi). Mọi thao tác hoàn thành đi qua hàng đợi offline cục bộ (`src/lib/storage.ts`) với `clientOpId` chống ghi lặp và `BroadcastChannel` đồng bộ tức thì giữa nhiều tab.
2. **Bitmask tiến độ (`shared/bitmask.ts`):** giữ quy ước tương thích bảng `progress(user_id, day, mask)`: bit `1` Nghe ý chính, `2` Nghe chép, `4` Shadowing, `8` Nói tự do. Hoàn thành bằng phép `OR` nguyên tử trong SQLite (`mask = mask | ?`). Số bước hoàn thành là số bit bật (`popcount`), **không phải** giá trị `mask` (ví dụ `mask=5` là `2/4 = 50%`).
3. **So bản chép chính tả (`shared/dictation.ts`):** dùng quy hoạch động khoảng cách chỉnh sửa (Levenshtein) ở mức từ đã chuẩn hóa hoa thường, dấu câu, khoảng trắng và dấu nháy cong. Cách này giữ nguyên từ lặp (`"I had had lunch"` khác `"I had lunch"`), phát hiện đảo thứ tự và tính `WER = (thay + thiếu + thừa) / số từ chuẩn` (có thể vượt 100%, không chia cho 0).
4. **Chống nhắc trùng (`server/reminder-worker.ts`):** worker độc lập tab giữ chỗ mỗi mốc giờ bằng ràng buộc `UNIQUE(user_id, local_day, slot)` trước khi gửi, sau đó đọc lại tiến độ mới nhất để tránh nhắc nhầm nếu người học vừa hoàn thành lúc 21:59. Lỗi truy vấn DB luôn được tách khỏi trường hợp “chưa có dòng tiến độ”.
5. **Cách thêm bài thứ 15:** mở `shared/lessons-seed.ts`, thêm object mới (`id: "es-15"`, `title`, `topic`, `sentences`, `question`, `correct`, `distractor`, `evidenceSentence` 1-indexed, `speakingPrompt`, `explanationVi`, `hintVi`, `distractorReasonVi`, `shadowChunks`, `speakingHintsVi`, `variantQuestion`), sau đó chạy `npm run seed` và `npm test`. Lịch 84 ngày tự động xoay vòng cả 15 bài.

### Bài tập tự sửa nhỏ (để hiểu sâu hơn)

Mở `shared/time.ts` → hàm `calculateStreak`: thử thêm trường hợp kiểm thử trong `tests/core.test.ts` khi người học hoàn thành 3 ngày liên tiếp (`mask=15`), bỏ 1 ngày chỉ làm `mask=7` (chưa đủ 4 bước), rồi hôm nay làm `mask=15`. Kiểm tra vì sao `current` phải là `1` còn `longest` vẫn là `3`.

## Tích hợp cần cấu hình ngoài

- **Web Push thật (ngoài tab trình duyệt):** cần HTTPS + khóa VAPID trong `.env` + cấp quyền Notification trên trình duyệt/điện thoại người dùng.
- **Lịch nhắc ChatGPT của bản tham chiếu gốc:** chưa kết nối vì repo này khởi tạo mới cục bộ, không có quyền truy cập dịch vụ riêng tư bên ngoài. Không tự tạo lịch trùng.
- **V2 (AI Speaking Coach, Error DNA, Adaptive Shadowing, SRS, IELTS Simulator, 180 ngày):** chưa triển khai theo đúng phạm vi V1.

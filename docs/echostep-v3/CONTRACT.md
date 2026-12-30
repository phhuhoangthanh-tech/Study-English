# EchoStep V3 — Hợp đồng Kiến trúc & Học liệu (Listening Foundation 180 Ngày)

Tài liệu quy ước dùng chung cho 8 đợt triển khai **EchoStep V3 (`D001` → `D180`)**, xây trực tiếp trên nền EchoStep V1 + V2 (Đợt 01).

## 1. Phân tách khóa học & Tương thích ngược

| Thuộc tính | Khóa V1/V2 hiện hữu | Khóa V3 Listening Foundation |
|---|---|---|
| `courseId` | `core-84` | `foundation-180` |
| `version` | `1.0.0` | `3.1.0` (Đợt 01: `D001–D014`) |
| Quy mô | 84 ngày lịch × 14 bài luân phiên | 180 ngày học độc lập (`14+14+21+21+30+30+30+20`) |
| Tiến độ ngày | `progress(user_id, day, mask)` | `v3_day_progress(user_id, course_id, day_id, mask)` + đồng bộ bit ngày lịch cho bộ nhắc 20:30 / 22:00 |
| Chuyển khóa | Người học chọn giữ `core-84` hoặc chuyển sang `foundation-180` bất cứ lúc nào; **không xóa** dữ liệu khóa kia |

### Tách số thứ tự ngày học (`dayId`) khỏi ngày lịch (`localDay`)
- Tiến độ V3 bám theo `dayId` (`D001`..`D180`), **không** nhảy theo ngày lịch.
- Nếu người học nghỉ 1 hoặc nhiều hôm, khi mở lại ứng dụng sẽ tiếp tục đúng `dayId` đang dở (ví dụ đang làm `D003` ở `2/4` bước thì hôm sau vẫn mở `D003`), không tự nhảy cóc sang `D004`.
- Một `dayId` chỉ được tính hoàn thành khi `v3_day_progress.mask === 15` (`1 | 2 | 4 | 8`) trên **đúng `dayId` đó** (tuyệt đối không lấy `progress.mask` tổng trong ngày lịch để suy ra một bài V3 đã xong).

## 2. Quy ước 4 Bit Hoàn thành trên từng `dayId`

- **Bit `1` (Nghe trước & Nhận diện âm/ý):** Hoàn thành lượt nghe đo đầu (ẩn chữ, ẩn đáp án) và các câu nhận diện của bài. Bấm `"Không phát được"` ghi nhận lỗi kỹ thuật (`technicalError: true`), không tính sai và không tự cộng hoàn thành. Mở `"Hỗ trợ xem chữ"` gắn nhãn `usedTranscriptAssist: true`, tách khỏi tỷ lệ đúng mù lần đầu.
- **Bit `2` (Gỡ chỗ khó & Nghe chép từ/cụm):** Nghe tách từ → cụm → câu và nộp bài nghe chép từ/cụm theo đúng thứ tự từ (kế thừa bộ căn chỉnh DP V2, phân biệt lỗi chính tả, thiếu từ, nhầm từ/nghĩa và thẻ `"Chưa biết từ này"`).
- **Bit `4` (Nhắc sau quãng dừng & Shadowing):** Nghe mẫu, nhắc lại sau quãng dừng rồi nói đuổi theo cụm; kế thừa `MicRecorderController` V2 (Blob chỉ ở RAM, dọn track/timer/URL khi đổi bài; khi chưa có API chấm phát âm thật thì hiển thị `"Chưa có điểm phát âm"`).
- **Bit `8` (Tự nói & Kiểm tra chuyển giao):** Tự nói câu/cụm mục tiêu (gợi ý chỉ mở sau lần thử hoặc khi xin trợ giúp, có gắn nhãn) và hoàn thành bài **Kiểm tra chuyển giao (`transferTask`)** với ngữ liệu mới chưa xuất hiện trong phần dạy.

## 3. Thang hỗ trợ Chuyển giao & Ôn cách quãng (SRS)

1. Lượt 1 (mù, không hiện chữ): lưu kết quả `isFirstBlindAttempt: true` riêng biệt.
2. Sai lần 1 → mở gợi ý nghe nhỏ (`hint1Vi`).
3. Sai lần 2 → cho nghe chậm `0.8×` theo cụm + mở ví dụ song song cùng kỹ năng (`remediationDrill`).
4. Sai lần 3 → không khóa bài; cho phép nghỉ hoặc chuyển vào hàng đợi ôn cách quãng (`+1, +3, +7, +14` ngày theo kết quả thực) và gắn nhãn trạng thái `"Cần kiểm tra thêm"`.

## 4. Bài Đo đầu vào (Diagnostic A & B)

- **Bộ A (`diag-v3-A`, mở ở `D001`):** Tùy chọn (~10 phút), tách khỏi 4 bit tiến độ ngày. Có bước kiểm tra loa/tai nghe trước câu 1, cho phép bỏ qua bất cứ lúc nào. Gồm 12 câu mới: 3 nhận diện âm, 3 nhận diện từ/cụm, 3 bắt chi tiết, 3 hiểu ý chính. Báo cáo số câu đúng / số câu đã thử theo từng nhóm; gợi ý nhịp chậm (`0.8×`) nếu đạt `< 2/3` ở nhóm đã thử đủ 3 câu. Không tự gán band/trình độ, không tự miễn ngày học.
- **Bộ B (`diag-v3-B`, niêm phong cho `D179`):** Lưu độc lập phía máy chủ (`server/v3-diagnostic-b.ts`), không đóng gói vào bundle client Đợt 01–07; API từ chối truy cập trước `D179`.

## 5. Chuẩn 44 Âm Sư phạm & Quy tắc Âm thanh

- Mốc tham chiếu: **44 âm Anh-Anh sư phạm (RP truyền thống)** gồm `12` nguyên âm đơn, `8` nguyên âm đôi, `24` phụ âm (không đếm trùng ký hiệu). Ghi chú rõ biến thể giọng (như `/ʊə/ → /ɔː/` trong *tour*, âm `/r/` cuối từ ở Anh-Mỹ, `/ɒ/–/ɔː/`).
- **Tuyệt đối không** đưa chuỗi ký hiệu IPA (`/ʃɪp/`) vào `SpeechSynthesisUtterance`. Mọi mục phát âm đều có trường `audioText` tiếng Anh chuẩn được bộ kiểm định kiểm tra tự động.
- Không tăng/giảm tốc độ để giả làm người đọc thứ hai. Khi bài yêu cầu đổi giọng (`voiceProfile: 'contrast_b'`) mà thiết bị chỉ có 1 giọng tiếng Anh, giao diện ghi rõ `"Thiết bị chỉ có 1 giọng tiếng Anh"`.
- Không xác nhận **ĐẠT** hạng mục nghe duyệt âm thanh nếu chỉ kiểm bằng mã mà chưa có người/môi trường âm thanh thật nghe đối chiếu (ghi `CHƯA XÁC MINH`).

## 6. Lệnh Kiểm định theo Dải ngày

```bash
# Kiểm định manifest 180 ngày, bảng 44 IPA và toàn bộ học liệu đợt hiện tại
npm run verify:foundation -- --range=D001-D014

# Chạy toàn bộ unit + integration test
npm test

# Kiểm thử E2E cô lập trên DB tạm (không chạm ./data/echostep.sqlite)
npm run verify:e2e
```

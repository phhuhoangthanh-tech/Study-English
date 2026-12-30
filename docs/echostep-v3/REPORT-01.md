# Báo cáo Nghiệm thu EchoStep V3 • Listening Foundation — Đợt 01/08

- **Ngày thực hiện:** 2026-12-30
- **Phạm vi đợt:** `D001–D014` (14 ngày · Lũy kế `14/180`)
- **Commit cơ sở trước đợt này:** `bd3f0ca` (`feat(v2-01): add recording state machine, V2 contracts, and separate stress/ownIdea`)
- **Bảng đối chiếu 14 ngày × 15 cột:** [DAYS-01.csv](file:///d:/Projects/study-english/docs/echostep-v3/DAYS-01.csv) (đủ 14 dòng `D001–D014`, hơn 56 ô bước cốt lõi kiểm chứng độc lập)
- **Hợp đồng kỹ thuật V3:** [CONTRACT.md](file:///d:/Projects/study-english/docs/echostep-v3/CONTRACT.md)

## 1. Mức độ sẵn sàng thực của checkout & Tách bạch Giáo trình vs AI

- **Trạng thái nền V2 thực tế:** Repo mới hoàn thành **V2 Đợt 01/06** (`MicRecorderController` RAM-only, hợp đồng `shared/pronunciation.ts`, tách `stress` / `ownIdea`). Các đợt V2 `02–06` (API chấm phát âm thật, Error DNA nâng cao, AI Speaking Coach trực tuyến) **chưa được triển khai** trong repo.
- **Mức sẵn sàng AI chấm phát âm:** **Chưa kết nối dịch vụ ngoài** → hiển thị trung thực **`"Chưa có điểm phát âm"`** và cho phép tự luyện có nhãn, tuyệt đối không dùng điểm giả, không suy điểm phát âm từ WER hay checkbox.
- **Mức sẵn sàng Giáo trình V3 Đợt 01 (`D001–D014`):** **Hoàn chỉnh 14/14 ngày** kèm manifest 180 vị trí (`D015–D180` khóa rõ theo đợt), bảng 44 âm IPA Anh-Anh sư phạm (`12` nguyên âm đơn + `8` nguyên âm đôi + `24` phụ âm), bài đo đầu vào tùy chọn Bộ A (`12` câu mới, có kiểm tra loa và nút bỏ qua) và Bộ B (`12` câu song song niêm phong phía server cho `D179`, `0` byte rò vào bundle client).

## 2. Các tệp tạo mới / cập nhật & Lỗi phát hiện đã sửa

### Lỗi thật phát hiện và đã khắc phục trong đợt này
- **Lỗi xoay vòng cookie phiên khi đổi/khôi phục SQLite (`server/auth.ts`):** Khi trình duyệt đang giữ cookie `echostep_session` cũ mà mở trên một file DB mới (như DB kiểm thử cô lập trên cổng khác cùng `127.0.0.1` hoặc sau khi người học khôi phục file SQLite), API từng trả cứng `401` không cho vào trang. Đã sửa: giữ nguyên kiểm tra nghiêm ngặt `401` cho `Authorization: Bearer`, nhưng tự cấp lại cookie phiên mặc định mới khi cookie trình duyệt cũ không còn trong bảng `user_sessions` ở chế độ đơn người dùng (`autoProvisionDefault: true`).

### Tệp mới & sửa đổi
- **Học liệu & Kiểm định V3 (`shared/v3/*`):** `types.ts`, `ipa44.ts` (44 âm RP không trùng), `manifest.ts` (180 vị trí), `diagnostic-a.ts` (12 câu Bộ A + quy tắc `< 2/3` gợi ý nhịp `0.8×`), `days-d001-d007.ts`, `days-d008-d014.ts`, `days-wave01.ts`, `validator.ts`.
- **Backend & SQLite Migration v2 (`server/*`):** `db.ts` (Migration v2 thêm `v3_course_state`, `v3_day_progress`, `v3_attempts`, `v3_diagnostics`, `v3_srs_queue` không đụng dữ liệu V1/V2), `v3-diagnostic-b.ts` (Bộ B niêm phong server), `v3-store.ts`, `v3-routes.ts`, `validate-v3-cli.ts`, `auth.ts`, `app.ts`.
- **Static Pages & Giao diện (`src/*`):** `lib/v3-local-store.ts`, `lib/v3-api.ts`, `components/FoundationDayRoom.tsx`, `components/FoundationCourseViews.tsx`, `components/IpaChartModal.tsx`, `components/DiagnosticModal.tsx`, `App.tsx`.
- **Kiểm thử & Tài liệu:** `tests/wave03-01.test.ts`, `tests/e2e.verify.mjs`, `docs/echostep-v3/CONTRACT.md`, `docs/echostep-v3/DAYS-01.csv`, `docs/echostep-v3/REPORT-01.md`.

## 3. Kết quả kiểm thử tự động & trình duyệt

### Lệnh tái lập đầy đủ
```powershell
npm test
$env:VITE_BASE_PATH='/Study-English/'; $env:VITE_STATIC_MODE='true'; npm run build:pages
Remove-Item Env:VITE_BASE_PATH,Env:VITE_STATIC_MODE
npm run build
npm run verify:foundation -- --range=D001-D014
npm run verify:e2e
```

### Tóm tắt bằng chứng thực thi
1. **`npm run verify:foundation -- --range=D001-D014` → ĐẠT:**
   `ok: true`, `expectedCount: 14`, `authoredCount: 14`, `manifestCount: 180`, `ipaCount: 44`, `missingIds: []`, `extraIds: []`, `duplicateCorpusDays: []`, `sealedDiagnosticBCount: 12`, `errors: []`.
2. **Chứng minh validator bắt lỗi thật (`tests/wave03-01.test.ts`) → ĐẠT:**
   - Bản sao dữ liệu thử xóa `D007` → validator trả `ok: false`, `missingIds: ["D007"]`.
   - Bản sao cố tình chép trùng ngữ liệu `D001` sang `D002` → validator trả `ok: false`, `duplicateCorpusDays: [["D001", "D002"]]`.
3. **Kiểm thử cả 14 ngày × 4 bước cốt lõi (`56` ô bước + chuyển giao + static parity) → ĐẠT (`30/30` Vitest tests passed):**
   - Mỗi ngày `D001..D014` đều qua kiểm thử API cô lập: ẩn đáp án trước khi trả lời, bấm `"Không phát được"` không bị tính sai, tách riêng lượt đúng mù lần đầu (`isFirstBlind: true`) với lượt mở hỗ trợ chữ (`isFirstBlind: false`), đối chiếu nghe chép đúng thứ tự, hoàn thành Shadowing, thang hỗ trợ chuyển giao khi sai (`ladderStage: 1..3` + hẹn ôn SRS `+1, +3, +7, +14`), và đạt `mask = 15` trên đúng `dayId` ở cả SQLite lẫn `v3-local-store`.
   - Kiểm chứng không suy diễn hoàn thành ngày từ tổng bit nhiều bài: làm `2` bước `D001` + `2` bước `D002` trong cùng ngày lịch (tổng ngày lịch `mask = 15`) vẫn giữ `D001.mask = 3 (chưa xong)` và `D002.mask = 12 (chưa xong)`.
   - Kiểm chứng bỏ cách 4 ngày lịch không làm nhảy cóc `currentDayId`.
   - Kiểm chứng người học cũ nâng cấp từ V1/V2 vẫn giữ khóa `core-84` cho tới khi chủ động chuyển sang `foundation-180`.
4. **Niêm phong Bộ B (`D179`) → ĐẠT:**
   - `GET /api/v3/diagnostic/b` trả `403`.
   - Quét bundle GitHub Pages (`dist/assets/*.js`) cho `diagB-01`: `FORM_B_LEAK_COUNT: 0`.
5. **`npm run verify:e2e` trên DB tạm cô lập (`os.tmpdir()`) → ĐẠT:**
   - Không chạm `./data/echostep.sqlite` thật; xác nhận song song hồi quy V1/V2 (`14` bài gốc, lịch `84` ngày) và V3 (`D001–D014`, `44` IPA, khóa `403` Bộ B).
6. **Kiểm chứng trình duyệt thật trên DB QA riêng (`http://127.0.0.1:3195/`) → ĐẠT:**
   - `0` lỗi console, `0` request lỗi trên `27` request.
   - Đã duyệt `Hôm nay V3`, `Bảng 44 âm IPA`, `Đo đầu vào Bộ A` (thử loa + bỏ qua), toàn bộ 4 bước của `D001`, route trực tiếp `?day=D014` (`12` mẫu cuối chặng), `Lộ trình 180 ngày` (Đợt 01 mở, Đợt 02–08 khóa rõ), chuyển qua lại `V1/V2 Lộ trình 84 ngày`, và kiểm tra không tràn ngang ở cả 4 kích thước **`360px`, `390px`, `768px`, `1366px`**.

## 4. Tổng hợp Trạng thái Nghiệm thu & Hạng mục CHƯA XÁC MINH

| Nhóm tiêu chí | Kết quả | Ghi chú trung thực |
|---|---|---|
| Build full-stack & GitHub Pages (`/Study-English/`) | **ĐẠT** | Cả hai bản build sạch (`exit 0`), `0` rò rỉ Bộ B |
| Manifest 180 ngày, Validator & Bảng 44 IPA | **ĐẠT** | Đủ 44 ký hiệu chính (`12+8+24`), chứng minh validator fail khi thiếu ID/trùng bài |
| Nội dung, tương tác 4 bước, chuyển giao & lưu tiến độ `D001–D014` | **ĐẠT** | Đủ 14 ngày độc lập (`56/56` ô bước pass trên cả SQLite và `local-store`) |
| Giao diện 360 / 390 / 768 / 1366 px & Hồi quy V1/V2 84 ngày | **ĐẠT** | Kiểm chứng trực tiếp trên browser thật, 0 tràn ngang |
| Nghe duyệt âm thanh bằng tai người & Tệp thu âm người thật (`D001–D014`) | **CHƯA XÁC MINH** | Đang dùng `speechSynthesis` của thiết bị (máy đã kiểm 100% `audioText` là tiếng Anh chuẩn, không đọc chuỗi IPA thô); chưa có tệp thu âm người thật và Agent không thể nghe loa vật lý để xác nhận phát âm từng từ |
| Thu âm bằng micro vật lý & AI chấm phát âm trực tuyến | **CHƯA XÁC MINH** | Chưa kết nối API chấm phát âm thật (báo rõ `"Chưa có điểm phát âm"`); chưa bấm thu trên phần cứng micro thật |

- **Tổng kết theo ngày (`D001–D014`):** `0` ngày TRƯỢT · `14/14` ngày **ĐẠT toàn bộ tiêu chí mã nguồn, học liệu, 4 bước, chuyển giao, lưu trữ và giao diện**, nhưng giữ kết luận tổng mỗi dòng ở mức **`CHƯA XÁC MINH`** trong `DAYS-01.csv` cho tới khi có người thật nghe duyệt âm thanh trên thiết bị có giọng đọc tiếng Anh (tuân thủ nghiêm quy tắc *"Không xác nhận đạt audio khi chỉ có lời thoại / không có khả năng nghe kiểm thì ghi CHƯA XÁC MINH"*).

## 5. Hướng dẫn Rollback an toàn

- Migration v2 chỉ tạo bảng mới (`v3_*`), không sửa hay xóa bảng V1/V2 (`profiles`, `lessons`, `progress`, `attempts`).
- Để quay lui Đợt 01 V3 mà vẫn giữ nguyên dữ liệu học V1/V2: `git revert <commit-v3-wave01>` và chạy lại `npm run build && npm start`.

*Dừng tại đây sau Đợt 01/08 (`D001–D014`). Không tự chuyển sang Đợt 02 (`D015–D028`).*

# Báo cáo Nghiệm thu EchoStep V2 — Đợt 01/06

- **Ngày:** 2026-12-30
- **Nhánh / commit cơ sở:** `main` @ `03aa2fc` (`feat: add GitHub Pages static build mode and auto-deploy workflow`)
- **Trạng thái tổng quan đợt 01:** Hoàn thành triển khai kiến trúc, tách `stress`/`ownIdea`, nâng cấp máy trạng thái ghi âm và kiểm thử tự động. **Không sử dụng dữ liệu chấm điểm giả.** Còn hạng mục ghi âm bằng phần cứng mic vật lý thật ở trạng thái `CHƯA XÁC MINH`.

## 1. Khảo sát baseline & lỗi có sẵn đã phát hiện

- Không có `AGENTS.md` và không có `tests/e2e.verify.mjs` trong repo cơ sở (`Test-Path` trả `False`). Vì vậy lệnh `npm run verify:e2e` chưa khả dụng; đã bổ sung bộ test `tests/wave01.test.ts` (Vitest) và kiểm chứng UI trực tiếp trên trình duyệt thật.
- **Lỗi baseline #1:** `src/components/PracticeRoom.tsx` ánh xạ `ownIdea: shadowChecks.stress` khi hoàn thành bước Shadowing, và `server/app.ts` không cho phép trường `stress`. Đã tách độc lập ở `shared/types.ts`, `server/app.ts`, `src/lib/local-store.ts` và `PracticeRoom.tsx` (không suy diễn lại dữ liệu lịch sử đã lưu).
- **Lỗi baseline #2:** Bước Shadowing ghi cứng `"và nghe lại"` ngay cả khi người học chưa bấm phát bản ghi. Đã sửa bằng cờ `hasPlayedBack` chỉ bật khi sự kiện `<audio onPlay>` thực sự phát sinh.
- **Lỗi baseline #3:** Bước Nói tự do từng tự điền `rhythm: speakingFocus !== 'rhythm'` và `finalSounds: speakingFocus !== 'final_sounds'`. Đã sửa chỉ ghi `ownIdea: true` và `focusToImprove`.
- **Lỗi baseline #4:** `src/lib/recorder.ts` cũ thiếu trạng thái vòng đời tường minh, thiếu chống double-click, thiếu hủy track khi quyền mic resolve muộn và chưa kiểm tra Blob rỗng. Đã nâng cấp thành `MicRecorderController`.

## 2. Tệp đã tạo / sửa ở Đợt 01

| Tệp | Thay đổi |
|---|---|
| `shared/pronunciation.ts` (mới) | Hợp đồng TypeScript V2 cho vòng đời ghi âm, ngữ cảnh khóa bất biến (`RecordingContext`), consent, `AssessmentNoScoreResult` / `AssessmentEvidenceResult` (`null` + lý do, giữ `0` thật, `isOfficialIeltsBand: false`) và `hashReferenceText` |
| `shared/types.ts` | Thêm `stress?: boolean` và `'stress'` vào `AttemptRecord['speakingCriteria']` |
| `src/lib/recorder.ts` | `MicRecorderController`: `idle → requesting → recording → stopping → recorded`, lỗi `cancelled`/`micDenied`/`unsupported`/`empty`/`failed`, khóa `RecordingContext`, chống double-click, hủy track về muộn theo `generation`, tự dừng 120s, từ chối Blob rỗng, `revokeTakeUrl` |
| `src/components/PracticeRoom.tsx` | Tách `stress` khỏi `ownIdea`, bỏ gán cứng `rhythm`/`finalSounds`, theo dõi `hasPlayedBack` thực, chọn phạm vi thu (`Toàn bài` / `Câu 1..N`), hiển thị trạng thái mic, mẹo tai nghe, lựa chọn chế độ (`Chỉ luyện trên máy` vs disabled `Chấm tự động khi dừng`) |
| `server/app.ts` | Chỉ lưu các khóa boolean thực có (`rhythm`, `stress`, `finalSounds`, `ownIdea`) và chấp nhận `focusToImprove: 'stress'` |
| `src/lib/local-store.ts` | Đồng bộ logic tách `stress`/`ownIdea` với server |
| `docs/echostep-v2/ARCHITECTURE.md` (mới) | Sơ đồ dòng dữ liệu, ranh giới consent, chính sách RAM/retention, 2 phương án triển khai và danh sách biến môi trường cho Đợt 02 |
| `tests/wave01.test.ts` (mới) | 5 test kiểm tra ngữ cảnh ghi âm 14 bài, các trường hợp lỗi/race mic, tự dừng 120s, và tách `stress`/`ownIdea` trên cả API SQLite lẫn `local-store` |

## 3. Biến môi trường, Migration & Quay lui

- **Biến môi trường mới ở Đợt 01:** không có (chỉ liệt kê tên biến dự kiến cho Đợt 02 trong `ARCHITECTURE.md`, không chứa giá trị khóa).
- **Migration SQLite:** không cần migration phá hủy ở Đợt 01 (`speaking_criteria_json` lưu JSON mở, bản ghi cũ giữ nguyên).
- **Cách quay lui:** `git revert <commit-wave-01>` (an toàn vì không thay đổi schema DB hay định dạng bảng `progress`).

## 4. Ma trận kiểm thử nghiệm thu

| Mã | Đầu vào & kiểm tra | Kỳ vọng | Kết quả thực | Môi trường / loại | Trạng thái |
|---|---|---|---|---|---|
| **01-A** | Duyệt cả 14 bài, ghi âm phạm vi `sentence`, kiểm tra `RecordingContext`, `localStorage`, hủy/xóa URL | `recordingId` duy nhất, hash đúng câu, `consent: local_only`, `hasPlayedBack: false`, không lưu Blob vào `localStorage`, revoke 14 URL | Passed (`tests/wave01.test.ts`) + mở live Bước 3 & 4 trên browser | Unit (mock MediaStream/MediaRecorder) + Browser live (không bấm xin mic) | **CHƯA XÁC MINH** *(thiết bị mic vật lý thật chưa bấm thu trực tiếp)* |
| **01-B** | Từ chối mic (`NotAllowedError`), không có mic (`NotFoundError`), Blob rỗng (`0 byte`), double-click khi `requesting`, hủy khi hộp quyền đang mở (resolve muộn), dừng lặp, tự dừng 120s | Chuyển đúng trạng thái lỗi, không tạo URL giả, stop toàn bộ track về muộn, tối đa 1 take, tự dừng <= 120s | Passed toàn bộ trong `tests/wave01.test.ts` (0 rò track, 0 URL giả) | Unit kiểm thử lỗi / race với fake timers & fake MediaStream | **ĐẠT (kiểm thử lỗi tự động)** |
| **01-C** | Gửi Shadowing `{ rhythm, stress, finalSounds }` và Speaking `{ ownIdea, focusToImprove: 'stress' }` lên cả API SQLite (`:memory:`) lẫn `local-store` | Lưu độc lập `stress` và `ownIdea`, không tự điền boolean giả, `averageWerPercent` vẫn `null` khi chưa có dữ liệu | Passed (`tests/wave01.test.ts`) | Integration (SQLite `:memory:` + Node HTTP) + `local-store` | **ĐẠT** |
| **01-D** | `npm test`, build Pages (`VITE_BASE_PATH=/Study-English/ VITE_STATIC_MODE=true npm run build:pages`), `npm run build` full-stack, kiểm tra Desktop 1366px & Mobile 390px | 24/24 test pass; `dist/index.html` trỏ `/Study-English/assets/*`; build full-stack sạch; 0 lỗi console/mạng; không tràn ngang 390px | `3 test files / 24 tests passed`; cả 2 build exit `0`; browser `200 OK` (0 lỗi console, 0/25 nút tràn ngang) | Local Node 26 + Vitest 3.2.7 + Browser subagent | **ĐẠT** |

## 5. Cách chạy lại kiểm thử

```bash
npm test
# PowerShell (Windows) - bản GitHub Pages
$env:VITE_BASE_PATH='/Study-English/'; $env:VITE_STATIC_MODE='true'; npm run build:pages
Remove-Item Env:VITE_BASE_PATH,Env:VITE_STATIC_MODE
# Bản full-stack local
npm run build
```

## 6. Ghi chú tồn đọng & điều kiện trước khi sang Đợt 02

- **Chưa xác minh:** ghi âm **thật bằng micro phần cứng** (từ trình duyệt người dùng trên `http://127.0.0.1:3001` hoặc HTTPS GitHub Pages) và phát lại âm thanh thật do subagent trình duyệt không có mic vật lý; chưa có `tests/e2e.verify.mjs`.
- **Chi tiết UI nhỏ:** ở Bước 4, `<legend>` `"Tự đánh giá nói tự do"` đè nhẹ lên đường viền trên `<fieldset>` (vẫn đọc rõ, sẽ chỉnh gọn ở Đợt 03).
- **Cần người dùng cung cấp trước khi chạy test live Đợt 02:** quyết định nhà cung cấp (ví dụ Azure Speech Pronunciation Assessment), API key + region đặt trong `.env` (không gửi vào Git) và xác nhận ngân sách/mẫu audio thử nghiệm được phép.

*Dừng lại ở Đợt 01/06 theo đúng quy trình — chờ người dùng giao tệp `02-API-cham-phat-am.md`.*

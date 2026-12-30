# EchoStep V2 — Kiến trúc nền (Đợt 01/06)

Tài liệu dùng chung cho các đợt **02 → 06**. Đợt 01 chưa gọi API chấm phát âm, chưa tạo điểm máy và không thay đổi dữ liệu học cũ.

## 1. Đường đi dữ liệu hiện tại (hai chế độ)

| Chế độ | Build / Chạy | API | Nơi lưu dữ liệu | Nhắc học nền khi đóng tab |
|---|---|---|---|---|
| **Full-stack (mặc định)** | `npm run dev` (Vite proxy `/api` → `:3001`) hoặc `npm run build && npm start` | Same-origin HTTP (`/api/*`) | SQLite `./data/echostep.sqlite` (WAL) | Có (`server/reminder-worker.ts` + CLI) |
| **Static GitHub Pages** | `VITE_STATIC_MODE=true VITE_BASE_PATH=/Study-English/ npm run build:pages` | Không gọi server; dùng `src/lib/local-store.ts` | `localStorage` (`echostep_static_db_v1`) | Không (chỉ xem trước trong app) |

**Nguyên tắc bảo mật & riêng tư:**
- Bản thu (`Blob`) **chỉ nằm trong RAM** của tab trình duyệt (`RecordedTake` trong `PracticeRoom.tsx`).
- **Tuyệt đối không** lưu `Blob` / base64 audio vào `localStorage`, `sessionStorage`, `offline_queue` hay SQLite lịch sử V1.
- Khi đổi câu, đổi bước, đổi bài, thu lại, xóa hoặc unmount: gọi `MicRecorderController.cancel()`, dừng `MediaStreamTrack`, `clearInterval` và `URL.revokeObjectURL`.

## 2. Sơ đồ dòng dữ liệu ghi âm → chấm phát âm (Đợt 01 → Đợt 02)

```mermaid
flowchart LR
  User["Người học bấm Ghi âm"] --> Mode{"Chế độ phiên"}
  Mode -->|"Chỉ luyện trên máy (mặc định)"| Req["requesting (getUserMedia)"]
  Mode -->|"Chấm tự động (Đợt 02+)"| Consent{"Đã đồng ý rõ ràng?"}
  Consent -->|Chưa| LocalOnly["Giữ local_only, KHÔNG gửi"]
  Consent -->|Đã đồng ý| Req
  Req -->|"Hủy / đổi câu khi chờ quyền"| LateStop["Track về muộn -> stop() ngay"]
  Req -->|"Từ chối / không có mic"| Fallback["micDenied / unsupported (vẫn tự luyện)"]
  Req -->|"OK"| Rec["recording (khóa RecordingContext)"]
  Rec -->|"Stop / 120s"| Stop["stopping -> kiểm tra Blob.size > 0"]
  Stop -->|"size == 0"| Empty["empty (không tạo URL giả)"]
  Stop -->|"size > 0"| Recorded["recorded (Blob trong RAM + URL.createObjectURL)"]
  Recorded -->|"Nghe lại"| Played["hasPlayedBack = true (chỉ khi onPlay)"]
  Recorded -->|"Xóa / đổi bước / unmount"| Cleanup["cancel() + revokeObjectURL()"]
  Recorded -->|"Đợt 02: POST /api/pronunciation/assess"| Server["Node API (kiểm tra consent + session + MIME + 120s)"]
  Server -->|"Chưa cấu hình / lỗi"| NoScore["kind: 'no_score' (null + lý do)"]
  Server -->|"Kết quả thật từ provider"| Scored["kind: 'scored' (bằng chứng từ/âm vị, giữ số 0 thật)"]
```

## 3. Vòng đời bộ ghi âm (`src/lib/recorder.ts`)

Trạng thái tường minh:
- Tiến trình chính: `idle` → `requesting` → `recording` → `stopping` → `recorded`.
- Trạng thái kết thúc/lỗi: `cancelled`, `micDenied`, `unsupported`, `empty`, `failed`.
- Chống race condition:
  - **Double-click:** bỏ qua `start()` khi đang `requesting`, `recording` hoặc `stopping`.
  - **Permission về muộn:** biến `generation` tăng khi `cancel()`; nếu `getUserMedia()` resolve sau đó, gọi `track.stop()` ngay lập tức.
  - **Dừng lặp:** `stopped` / `finalized` đảm bảo `onstop` và `onRecorded` chỉ chạy tối đa 1 lần.
  - **Tự dừng 120 giây:** `setInterval(250ms)` kiểm tra `elapsedMs >= MAX_RECORD_SECONDS * 1000`.

## 4. Ngữ cảnh khóa bất biến & Hợp đồng V2 (`shared/pronunciation.ts`)

Mỗi lượt thu khóa `RecordingContext` ngay khi tạo:
- `recordingId`: `rec_<uuid>` duy nhất cho từng lượt.
- `lessonId`, `step` (`'shadowing' | 'speaking'`), `scope` (`'full' | 'sentence'`), `sentenceIndex` (`0..N-1` hoặc `null`).
- `locale` (theo giọng đang chọn, mặc định `en-GB`).
- `referenceTextVersion` (`v1-seed-14`) + `referenceTextHash` (`fnv1a_*`).
- `mimeType`, `durationMs`, `mode` (`local_only` | `auto_assess_on_stop`).
- `consent`: `{ status, provider, purpose, scope, decidedAtUtc }` (không bật sẵn; rút đồng ý bất cứ lúc nào).

Phân biệt kết quả chấm (không điểm giả):
- `AssessmentNoScoreResult` (`kind: 'no_score'`): `reasonCode` + `reasonVi` + `retryable` — **không có trường điểm**.
- `AssessmentEvidenceResult` (`kind: 'scored'`): `scores` dùng `number | null` (giữ nguyên số `0` hợp lệ từ nhà cung cấp, **không bao giờ** chuyển `null` thành `0`), kèm `missingScoreReasons`, bằng chứng từng từ/âm vị và bất biến `isOfficialIeltsBand: false`.

## 5. Sửa lỗi tách trường `stress` và `ownIdea`

- **Lỗi baseline V1:** `PracticeRoom.tsx` từng ánh xạ `ownIdea: shadowChecks.stress`, và `server/app.ts` không cho phép trường `stress`. Ngoài ra `note` từng ghi cứng `"và nghe lại"` ngay cả khi người học chưa bấm phát.
- **Sửa ở đợt 01:**
  - `shared/types.ts`: thêm `stress?: boolean` vào `AttemptRecord['speakingCriteria']` và `'stress'` vào `focusToImprove`.
  - `server/app.ts` và `src/lib/local-store.ts`: chỉ lưu các khóa boolean thực sự có trong payload, **không bịa** `rhythm`/`finalSounds` cho bước nói tự do và **không** ánh xạ `stress → ownIdea`.
  - Dữ liệu lịch sử cũ trong SQLite (`speaking_criteria_json`) **được giữ nguyên**, không đoán hay viết lại vì không rõ nghĩa gốc.
  - Không thay đổi schema SQLite (không cần migration phá hủy ở đợt 01).
  - Ghi chú nghe lại chỉ ghi `"đã nghe lại"` khi sự kiện `<audio onPlay>` thực sự phát sinh.

## 6. Phương án triển khai & cấu hình chuẩn bị cho Đợt 02

- **Khuyến nghị V2 đầy đủ:** triển khai full-stack **cùng origin** (Node.js HTTP + SQLite + HTTPS trên Render/Railway/VPS) để cookie phiên `HttpOnly` và CORS chặt nhất.
- **Phương án kết hợp GitHub Pages:** Pages gọi API HTTPS riêng (`VITE_API_BASE_URL`) với `Authorization: Bearer` hoặc CORS allowlist chính xác (chỉ cho `https://phhuhoangthanh-tech.github.io`), **không** dùng `Access-Control-Allow-Origin: *` kèm credentials.
- **Thời hạn lưu ở Đợt 02:** backend chỉ xử lý audio tạm trong RAM / `/tmp`, xóa ngay sau khi provider trả kết quả; không lưu audio dài hạn trừ khi người học đồng ý riêng. Không ghi audio, signed URL, token hoặc transcript riêng vào log.

### Biến môi trường dự kiến cho Đợt 02 (chỉ liệt kê tên, chưa dùng ở Đợt 01)
- `PRONUNCIATION_PROVIDER` (ví dụ: `azure_speech`)
- `AZURE_SPEECH_KEY`
- `AZURE_SPEECH_REGION`
- `PRONUNCIATION_MAX_BYTES`
- `PRONUNCIATION_TIMEOUT_MS`
- `PRONUNCIATION_ALLOWED_ORIGINS` (nếu Pages gọi API HTTPS riêng)
- `VITE_API_BASE_URL` (chỉ khi build Pages kết nối API ngoài)

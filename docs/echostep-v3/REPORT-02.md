# Báo cáo nghiệm thu EchoStep V3 • Listening Foundation — Đợt 02/08

- **Phạm vi:** `D015–D028` (14 ngày · lũy kế `28/180` ngày trên manifest 180 ngày)
- **Commit cơ sở:** `38a65e3` (`feat(v3-01): implement Listening Foundation Wave 01 (D001-D014), 44 IPA chart, Diagnostic A/B, and validator`)
- **Phiên bản khóa học:** `foundation-180` v`3.2.0` (song song, tách biệt hoàn toàn với `core-84` 14 bài / 84 ngày)
- **Bảng nghiệm thu từng ngày (14 dòng × 15 cột, 56 ô bước cốt lõi):** [DAYS-02.csv](file:///d:/Projects/study-english/docs/echostep-v3/DAYS-02.csv)

## 1. Tóm tắt kết quả ĐẠT / TRƯỢT / CHƯA XÁC MINH

| Nhóm kiểm tra | Số lượng | Trạng thái | Ghi chú trung thực |
|---|---:|---|---|
| Nội dung, dữ liệu & đáp án (`D015–D028`) | 14/14 ngày | **ĐẠT** | `D015–D027` đủ 8 mục nghe/ngày; `D028` đủ 12 mục mới tách 4 `final_consonant` / 4 `morphology` / 4 `stress`. Không trùng lặp lũy kế với `D001–D014`, không lộ đáp án ở API công khai hay `sceneCueVi`. |
| Đường nối liên đợt `D014 → D015` | 1/1 | **ĐẠT** | `D015.prerequisites = ['D014']`, kiểm thử E2E qua Vitest `wave03-02.test.ts` (hoàn tất `D014` → mở & hoàn tất `D015–D028`). |
| Bảng trọng âm tương tác bàn phím (`stressBoard`) | 4/4 ngày (`D024–D027`) | **ĐẠT** | Hỗ trợ `Tab`, `ArrowLeft/ArrowRight`, `Enter/Space`, `aria-pressed`, vùng chạm ≥44px, phát âm từ thường (không chứa IPA), nêu rõ không suy lỗi phát âm từ thao tác chọn sai. Đã kiểm trực tiếp trên `D024` (`ho` → `ArrowRight` → `tel` → `Enter`) và `D026`. |
| Báo cáo 3 nhóm điểm trên `D028` | 1/1 | **ĐẠT** | Hiển thị riêng `Âm cuối`, `Hình thái từ (-s / -ed)`, `Trọng âm` (tách đúng mù vs hỗ trợ, lỗi kỹ thuật không tính). Đã kiểm trực tiếp trên trình duyệt: trả lời mục 1 chỉ tăng `Âm cuối` `0/4 → 1/4`. |
| Build, Validator, Unit/Integration, E2E & Pages | 5/5 lệnh | **ĐẠT** | `npm run build`, `verify:foundation` (`D015-D028` & `D001-D028`), `npm test` (`33/33`), `npm run verify:e2e`, `npm run build:pages` (`PAGES_BASE_OK: True`, `FORM_B_LEAK_COUNT: 0`). |
| Giao diện trình duyệt thực tế & hồi quy V1/V2 | 7/7 mục | **ĐẠT** | `0` console error, `0` failed network request, không tràn ngang ở `360 / 390 / 768 / 1366px`, tab bước `768px` gọn không cắt chữ, `D029` khóa (`404`), Form B niêm phong (`403`), V1/V2 84 ngày hoạt động bình thường. |
| Nghe kiểm âm thanh bằng tai người thật & API chấm phát âm | 14/14 ngày | **CHƯA XÁC MINH** | Chưa có tệp thu âm người thật và môi trường không thể nghe duyệt bằng tai người; dùng giọng tổng hợp thiết bị (trên máy QA nhận diện được 2 giọng Anh: `Microsoft David` và `Microsoft Mark`). Chưa kết nối API chấm phát âm nên giao diện luôn ghi trung thực `"Chưa có điểm phát âm"`. |
| Hạng mục bị TRƯỢT | 0 | **0 TRƯỢT** | Không có lỗi chặn hoặc hồi quy chức năng. |

> Vì tiêu chí nghiệm thu yêu cầu **không tự xác nhận ĐẠT audio khi chưa nghe duyệt bằng tai người thật**, cột `audio` và `kết luận` của cả 14 ngày `D015–D028` trong `DAYS-02.csv` được ghi trung thực là **`CHƯA XÁC MINH`** (trong khi build, nội dung, đáp án, 4 bước cốt lõi, chuyển giao, lưu lại và UI đều **`ĐẠT`**).

## 2. Thay đổi chính trong Đợt 02

- **Học liệu Đợt 02 (`D015–D028`):**
  - [days-d015-d021.ts](file:///d:/Projects/study-english/shared/v3/days-d015-d021.ts) — `D015` (open vs stop), `D016` (`/p b/`), `D017` (`/t d/`), `D018` (`/k ɡ/`), `D019` (`/s z/`), `D020` (plural `-s`), `D021` (past `-ed`). Đã bỏ từ khóa tiếng Anh khỏi `promptVi` ở câu mù cuối ngày (`D020-rec-8`, `D021-rec-8`).
  - [days-d022-d028.ts](file:///d:/Projects/study-english/shared/v3/days-d022-d028.ts) — `D022` (cụm âm cuối), `D023` (mũi & bên cuối từ), `D024` (nhấn 2 âm tiết + `stressBoard`), `D025` (nhấn nhiều âm tiết + `stressBoard`), `D026` (trọng âm theo từ loại + `stressBoard`), `D027` (nhấn tương phản + `stressBoard`), `D028` (checkpoint 12 mục mới thư viện, 4/4/4 theo `skillGroup`).
- **Schema, Validator & Nối lũy kế 28/180:**
  - [types.ts](file:///d:/Projects/study-english/shared/v3/types.ts) — thêm `Wave2SkillGroup`, `StressBoardItem`, `skillGroup?`, `stressBoard?`.
  - [validator.ts](file:///d:/Projects/study-english/shared/v3/validator.ts) — bắt buộc `minRec = 8` cho `D015–D027`, `12` cho `D014`/`D028`; kiểm 3 nhóm `skillGroup` trên `D028`, kiểm `stressBoard` không chứa IPA, hỗ trợ `prerequisites` xuyên đợt (`D014 → D015`).
  - [days-wave01.ts](file:///d:/Projects/study-english/shared/v3/days-wave01.ts) — xuất thêm `FOUNDATION_DAYS_WAVE02` và `FOUNDATION_DAYS_ALL` (28 ngày).
  - [v3-store.ts](file:///d:/Projects/study-english/server/v3-store.ts), [v3-routes.ts](file:///d:/Projects/study-english/server/v3-routes.ts), [validate-v3-cli.ts](file:///d:/Projects/study-english/server/validate-v3-cli.ts), [v3-local-store.ts](file:///d:/Projects/study-english/src/lib/v3-local-store.ts) — nâng `courseVersion` lên `3.2.0`, `authoredCount = 28`, CLI mặc định `--range=D001-D028` và hỗ trợ `--range=D015-D028` (`expectedWave: 2`).
- **Giao diện người học:**
  - [App.tsx](file:///d:/Projects/study-english/src/App.tsx) — mở direct route `?day=D001..D028`.
  - [FoundationCourseViews.tsx](file:///d:/Projects/study-english/src/components/FoundationCourseViews.tsx) — tự động mở nhãn `· Mở` cho các đợt có bài thật (Đợt 01 & Đợt 02 mở, Đợt 03–08 khóa).
  - [FoundationDayRoom.tsx](file:///d:/Projects/study-english/src/components/FoundationDayRoom.tsx) — thêm bảng trọng âm tương tác bàn phím ở Bước 2 (`D024–D027`), thẻ báo cáo tách 3 nhóm điểm ở Bước 1 (`D028`), chỉnh tab `4. Nói & Chuyển` trên `768px` không cắt chữ và căn padding `<select>` di động.
- **Kiểm thử:**
  - [wave03-02.test.ts](file:///d:/Projects/study-english/tests/wave03-02.test.ts) — kiểm tra validator lũy kế `D001–D028`, negative test (thiếu `D020`, trùng xuyên đợt `D001` vs `D016`), đường nối `D014 → D015`, toàn bộ 14 ngày `D015–D028` (`56` ô bước cốt lõi + static parity).
  - [wave03-01.test.ts](file:///d:/Projects/study-english/tests/wave03-01.test.ts) — giữ kiểm tra Đợt 01 độc lập và đổi kiểm tra ngày khóa từ `D015` sang `D029`.
  - [e2e.verify.mjs](file:///d:/Projects/study-english/tests/e2e.verify.mjs) — xác nhận `28/180`, `D001–D028` không lộ đáp án, `D029 → 404`, `diagnostic/b → 403`.

## 3. Lệnh tái lập & Kết quả thực tế

```powershell
# 1. Build full-stack (tsc + Vite + server)
npm run build

# 2. Kiểm tra học liệu Đợt 02 và lũy kế 28/180
npm run verify:foundation -- --range=D015-D028
npm run verify:foundation -- --range=D001-D028

# 3. Unit/Integration tests (V1, V2, V3 Đợt 01 & Đợt 02)
npm test

# 4. End-to-End cô lập trên SQLite tạm (os.tmpdir)
npm run verify:e2e

# 5. Build tĩnh GitHub Pages & kiểm tra rò rỉ Form B
$env:VITE_BASE_PATH='/Study-English/'; $env:VITE_STATIC_MODE='true'; npm run build:pages
```

**Kết quả thực tế ghi nhận:**
- `npm run build`: **exit 0** (`dist/assets/index-C3bIMfqD.js` 720.14 kB, cảnh báo chunk > 500 kB không chặn).
- `verify:foundation -- --range=D015-D028`: `{ "ok": true, "rangeStart": "D015", "rangeEnd": "D028", "expectedCount": 14, "authoredCount": 28, "manifestCount": 180, "ipaCount": 44, "duplicateCorpusDays": [], "errors": [], "sealedDiagnosticBCount": 12 }`.
- `verify:foundation -- --range=D001-D028`: `{ "ok": true, "rangeStart": "D001", "rangeEnd": "D028", "expectedCount": 28, "authoredCount": 28, "manifestCount": 180, "ipaCount": 44, "duplicateCorpusDays": [], "errors": [], "sealedDiagnosticBCount": 12 }`.
- `npm test`: **Test Files 5 passed (5), Tests 33 passed (33)**.
- `npm run verify:e2e`: `{"ok":true,"v1Lessons":14,"v1ScheduleDays":84,"v3AuthoredDaysVerified":"D001-D028 (28/180)","lockedDayCheck":"D029 -> 404","ipaVerified":44,"formBSealedStatus":403}`.
- `build:pages`: **exit 0**, `PAGES_BASE_OK: True`, `FORM_B_LEAK_COUNT: 0`.
- **Browser QA cô lập (`http://127.0.0.1:3196`, DB tạm đã xóa sau QA):**
  - `0` console error, `0` failed network request.
  - `D015`, `D016` (nút `Không phát được` không tính sai), `D024` (bảng trọng âm điều khiển bàn phím `Tab → ArrowRight → Enter`), `D026` (`stressBoard` theo từ loại), `D028` (12 mục, báo cáo 3 nhóm tăng riêng `Âm cuối` `0/4 → 1/4`), Lộ trình (Đợt 01–02 mở, Đợt 03 khóa), hồi quy V1/V2 84 ngày: **ĐẠT**.
  - Kích thước kiểm responsive: `1366px`, `768px`, `390px`, `360px` — không tràn ngang (`boundingBox` đều nằm gọn trong viewport; tại `768px`, 4 tab bước đều 170.2px không cắt chữ). Ảnh chụp `390px`: `final_step_33.png` (bên ngoài repo, trong thư mục evidence trình duyệt).

## 4. Hạn chế thực tế & Ghi chú nhỏ

- **Chưa kiểm âm thanh bằng tai người thật & chưa có bản thu âm người thật:** phụ thuộc TTS tổng hợp của trình duyệt/hệ điều hành (máy QA có `Microsoft David` và `Microsoft Mark`).
- **Mức sẵn sàng AI:** chưa kết nối dịch vụ chấm phát âm trực tuyến; ứng dụng giữ trạng thái `"Chưa có điểm phát âm"` và chế độ tự luyện có nhãn (không điểm giả).
- **Đồng bộ URL nhỏ:** khi vào trực tiếp `?day=D024` rồi chuyển sang `D026` bằng dropdown trong phòng học, query string trên thanh địa chỉ chưa tự đổi sang `?day=D026` (không ảnh hưởng dữ liệu học, có thể làm mượt ở đợt sau).

## 5. Cách rollback

Nếu cần quay lại đúng trạng thái cuối Đợt 01 (`D001–D014`, `14/180`):

```powershell
git revert HEAD
# hoặc khôi phục nhánh về commit cơ sở của Đợt 01:
git reset --hard 38a65e3
```

Schema SQLite không thay đổi thêm ở Đợt 02 (dùng lại Migration v2 từ Đợt 01), nên rollback code giữ nguyên tương thích với dữ liệu người học V1/V2 và Đợt 01.

---
**Trạng thái bàn giao:** Hoàn tất Đợt 02/08 (`D015–D028`, lũy kế `28/180`). **DỪNG** tại đây, không tự chuyển sang Đợt 03 (`D029–D049`).

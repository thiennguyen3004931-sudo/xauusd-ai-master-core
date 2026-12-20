# Bộ não tự thích nghi (Brain) — thiết kế và tiến độ

> Chỉ phân tích và đề xuất. Không gửi, sửa hay đóng lệnh; không đổi BOT_MODE, LIVE ARM hay runtime.
> Mọi phần đều sau cờ, mặc định **tắt** = hành vi cũ.

## Mục tiêu

Bot tự đọc thị trường, tự chấm xem chiến lược nào còn hiệu quả, tự sinh giả thuyết và kiểm chứng ngoài mẫu,
rồi **đề xuất** kèm lý do. Quyết định của chủ dự án (17/12/2026): bộ não **được tự giảm rủi ro**
(giảm lot hoặc tạm dừng lệnh mới của chiến lược đang hỏng), **tăng rủi ro thì phải chủ dự án duyệt**.

## Mô-đun

| # | Mô-đun | Trạng thái |
|---|---|---|
| M1 | Cảm biến thị trường: thư viện regime H1/H4, regime M15 đang chạy | Có sẵn (`classifier.mjs`) |
| M2 | Bộ nhớ: nhật ký lệnh SQLite chỉ-thêm | Có sẵn (`journal-store.mjs`) |
| M3 | Danh mục chiến lược + vòng đời | **P1** — `strategy-registry.mjs` |
| M4 | Chấm sức khoẻ, phát hiện suy yếu | **P1** (luật), P3 (nối dữ liệu) |
| M5 | Phòng thí nghiệm giả thuyết | P4 |
| M6 | Bộ phân bổ theo regime (chỉ giảm rủi ro) | P7 — `regime-allocator.mjs` |
| M7 | Lớp lý luận viết nhận định | P6 |

## P1 — danh mục chiến lược (`packages/market-intel/src/strategy-registry.mjs`)

Cờ: `ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED` (mặc định tắt). Chưa tiến trình nào của bot gọi tới.

**Vòng đời:** `RESEARCH → SHADOW → DEMO → LIVE_SMALL → LIVE`, cộng `RETIRED`.

| Chuyển | Điều kiện |
|---|---|
| Xuống bậc / sang RETIRED | Luôn được (chỉ giảm rủi ro) |
| RESEARCH → SHADOW | Chủ dự án duyệt |
| Lên bậc từ SHADOW trở lên | Từng bậc một + chủ dự án duyệt + bằng chứng ngoài mẫu (≥ 30 lệnh, PF > 1,20, expectancy > 0, R TB > 0, ≥ 4/6 fold dương) |
| DEMO → LIVE_SMALL | Thêm: ≥ 30 lệnh DEMO |
| RETIRED → RESEARCH | Chủ dự án duyệt |

**Chiến lược khai báo** (mô tả baseline, không cấu hình bot):

| Mã | Bậc | Chạy thật | Ghi chú |
|---|---|---|---|
| TREND | LIVE | có | 0,12 lot theo baseline; PF ngoài mẫu 0,84 |
| SIDEWAY | LIVE | có | 1%, trần 0,30 lot; PF ngoài mẫu 0,45 |
| N10_DONCHIAN_ATR | RESEARCH | không | Chờ chấm dữ liệu mù |
| TREND_WITH_TREND_GATE | RETIRED | không | Kiểm mù PF 0,96 |

**Luật sức khoẻ (khoá trước khi chạy trên dữ liệu thật),** tính theo R trên lệnh đã đóng, theo thời gian:

| Trạng thái | Điều kiện |
|---|---|
| INSUFFICIENT | < 30 lệnh. Không bao giờ sinh hành động |
| BROKEN | Sụt vốn (R) vượt mức tệ nhất của backtest |
| DEGRADED | PF 30 lệnh gần nhất < 0,8, hoặc CUSUM dưới (độ trễ 0,25 R) > 5 R |
| WATCH | R TB 30 lệnh gần nhất thấp hơn kỳ vọng backtest quá 0,05 R |
| HEALTHY | Còn lại |

**Hành động tự động (chỉ chiều giảm, chỉ lệnh mới):**

| Sức khoẻ | Hành động |
|---|---|
| DEGRADED | Giảm một nửa lot (làm tròn xuống bội 0,03); dưới 0,03 thì tạm dừng |
| BROKEN | Tạm dừng lệnh mới, chuyển về SHADOW |
| Còn lại | Không làm gì |

`reducedLot` ném lỗi nếu hệ số > 1, nên đường này không thể tăng lot. Bật lại chiến lược đã tạm dừng là bước lên bậc và cần duyệt.

## P3 — sức khoẻ chiến lược trên API và web

- Thư viện: `packages/market-intel/src/brain-health.mjs` (`strategyHealthReport`). Mỗi chiến lược khai báo được chấm
  theo luật P1, so với **backtest của chính nó** (R TB và mức sụt tệ nhất).
- R của lệnh thật: lấy `r` nếu có; nếu không, ước tính `lãi/lỗ ÷ (lot × 100 × 8)` (8 giá = giữa dải SL 6–10).
  Đây là ước tính; P5 sẽ lưu SL ban đầu để tính R chính xác.
- Nếu backtest của chiến lược có R TB ≤ 0, thẻ hiện "backtest chưa có lợi thế".
- API: `GET /api/v1/market-intel/brain/health` (chỉ đọc). Nguồn: nhật ký (`ZIQ_MARKET_INTEL_JOURNAL_ENABLED`) và dataset
  backtest (`ZIQ_MARKET_INTEL_PROPOSAL_DATASET`). Cờ: `ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED`.
- Web: thẻ "Bộ não: sức khoẻ từng chiến lược" trên trang Market Intel, có cột "Bộ não sẽ làm". **Bản này chỉ hiển thị, chưa nối vào bot.**

## P4 — phòng thí nghiệm giả thuyết

- Thư viện: `packages/market-intel/src/hypothesis-lab.mjs`. Giả thuyết là bộ lọc khai báo ("chỉ giữ lệnh khi…") trên các trường
  biết được lúc vào lệnh (`strategy`, `side`, `productionRegime`, `libraryState`, `alignment`, `session`, `entryType`), 1–4 điều kiện.
  Người, bộ não hoặc LLM đều đề xuất được, nhưng không ai viết được code tuỳ ý vào đây.
- **Đăng ký trước:** file `docs/market-intel/hypotheses/<kỳ>.json` được commit trước khi chạy; mỗi giả thuyết có hash sha256.
  Sửa sau khi đăng ký thì `evaluateHypothesis` từ chối.
- **Luật ĐẠT** (tất cả phải đúng): ≥ 30 lệnh ở giai đoạn chưa dùng; PF chưa dùng > 1,20 + 0,05 × (số giả thuyết đã thử trong kỳ − 1);
  kỳ vọng > 0; ≥ 4/6 fold walk-forward có lãi; đối chứng ngẫu nhiên 400 lần p ≤ 0,05; bỏ 5 lệnh lời nhất vẫn PF > 1.
  Ngân sách tối đa 10 giả thuyết mỗi kỳ.
- Script: `node scripts/market-intel/hypothesis-lab.mjs --dataset <proposal-dataset.json> --registry docs/market-intel/hypotheses/2026-12.json --md <báo cáo.md>`.
- Kỳ 2026-12: 3 giả thuyết, **cả 3 KHÔNG ĐẠT** (xem `docs/research/brain-hypothesis-lab-2026-12-report.md`). Gần nhất là
  "bỏ lệnh ngược xu hướng và lúc Chuyển tiếp": PF chưa dùng 0,84 → 1,17, p = 0,0025, nhưng chưa qua ngưỡng 1,30 và bỏ 5 lệnh lời nhất còn PF 0,95.

## P5 — tự giảm rủi ro nối vào bot (mặc định tắt)

- File khoá: `phase7c-brain-risk-guard.json` (đường dẫn: `PHASE7C_BRAIN_RISK_GUARD_FILE` > `PHASE7C_RUNTIME_ROOT` > `.runtime/`).
  Module: `scripts/phase7c-brain-risk-guard.mjs`.
- **Bot chỉ thi hành một việc: tạm dừng lệnh MỚI của TREND hoặc SIDEWAY.** TREND và SIDEWAY hỏi khoá ngay sau
  cổng lỗ ngày, trước khi gửi lệnh (`ENTRY_BRAIN_RISK_GUARD_BLOCK`). Lệnh đang mở giữ nguyên SL/BE/1/3/FastMove/trailing.
- **Giảm lot không tự thi hành.** Quản lý TREND (chốt 1/3, FastMove) tính theo lot cố định; đổi lot từng lệnh cần một PR riêng
  có test quản lý lệnh. Vì vậy "Suy yếu" chỉ tạo đề xuất giảm lot (web + Telegram), chủ dự án tự đổi trong cài đặt lot nếu đồng ý.
- API (cờ `ZIQ_BRAIN_AUTO_RISK_REDUCE_ENABLED` + cờ registry, mặc định tắt) chấm sức khoẻ mỗi giờ. Chiến lược "Hỏng"
  → ghi tạm dừng vào file + Telegram. Báo cáo khoẻ lại sau đó **không** tự bật lại.
- Bật lại: nút "Bật lại" trên thẻ Bộ não (`POST /api/v1/market-intel/brain/risk-guard/resume`, chỉ từ máy bot hoặc có token vận hành).
- Không có file, hoặc `enabled: false` → bot chạy đúng baseline. Có file mà hỏng → chặn lệnh mới (an toàn trước).
- Chưa dùng trên máy thật. Bật trên DEMO trước, cùng lúc kiểm `PHASE7C_RUNTIME_ROOT` của API và controller trỏ cùng một thư mục;
  nếu lệch, khoá sẽ không có hiệu lực (bot chạy như baseline).

## P6 — nhận định của bộ não

- Thư viện: `packages/market-intel/src/brain-insight.mjs` (`weeklyInsight`). Ghép kết quả sức khoẻ (P3) và phòng thí nghiệm (P4)
  thành bản nhận định tiếng Việt: tiêu đề, sức khoẻ từng chiến lược, giả thuyết đã kiểm, đề xuất.
- Bản gốc không dùng LLM: mọi câu được dựng từ con số đã tính, có test chặn số lạ, nên không thể bịa số.
- **Lớp LLM tuỳ chọn (P8, chủ dự án đồng ý 20/12/2026, yêu cầu tốn ít phí nhất):** `apps/api/src/services/market-intel-brain-llm.service.ts`.
  Chỉ chạy khi có cả `ZIQ_BRAIN_LLM_INSIGHT_ENABLED=true` và `ANTHROPIC_API_KEY` trong env của dịch vụ API (mặc định tắt).
  Dùng model rẻ nhất hiện tại (Claude Haiku 5.5, đổi được bằng `ZIQ_BRAIN_LLM_MODEL`), tắt thinking, effort thấp, tối đa 900 token
  trả về, và chỉ gọi **một lần mỗi tuần** cho tin Telegram, không gọi khi mở trang. Ước tính mỗi lần khoảng 1.000 token vào và
  vài trăm token ra, tức dưới 0,001 USD theo bảng giá hiện tại của Haiku 5.5 (0,10 / 0,50 USD mỗi triệu token).
  Chỉ gửi đi văn bản nhận định (số lệnh, PF, R, kết luận giả thuyết); không có số tài khoản, số dư, ticket, lệnh hay mật khẩu.
  Bản viết lại chỉ được dùng nếu mọi con số đều có trong bản gốc và không có câu đề xuất tăng rủi ro; nếu không (hoặc lỗi mạng,
  hết thời gian, bị từ chối), bot gửi bản gốc. Log `BRAIN_INSIGHT_LLM=OK|...` ghi số token đã dùng.
- Đề xuất chỉ có các loại: tạm dừng, giảm lot (chủ dự án tự đổi), giữ lot nhỏ khi backtest chưa có lợi thế, đưa giả thuyết ĐẠT vào chạy bóng
  (cần chủ dự án duyệt), hoặc "không đổi chiến lược". Không có loại đề xuất tăng rủi ro.
- API: `GET /api/v1/market-intel/brain/insight`. Web: khung "Nhận định của bộ não" trên thẻ Bộ não.
  Telegram mỗi tuần một lần nếu bật `ZIQ_BRAIN_WEEKLY_INSIGHT_TELEGRAM=true` (cùng `ZIQ_MARKET_INTEL_TELEGRAM_NOTIFY`).
- Kết quả phòng thí nghiệm được đọc từ `.runtime/market-intel/hypothesis-lab.json` (đổi bằng `ZIQ_BRAIN_HYPOTHESIS_LAB_RESULT`).

Bản nhận định trên dữ liệu thật hôm nay (17/12/2026, chưa có nhật ký lệnh thật): "Chưa có lý do đổi chiến lược". TREND và SIDEWAY đều
có backtest chưa có lợi thế (R TB −0,049 và −0,070), nên đề xuất giữ lot nhỏ nhất; 3/3 giả thuyết không đạt.

## P7 — bộ phân bổ theo regime (M6, chỉ đề xuất giảm rủi ro)

- Thư viện: `packages/market-intel/src/regime-allocator.mjs` (`regimeAllocation`). Chia backtest theo chiến lược × regime H1/H4
  (`libraryState`) và theo mốc tách của dataset, rồi chấm từng ô.
- Luật v1: mỗi nửa (trước và sau mốc tách) cần ≥ 30 lệnh; nếu PF **cả hai nửa** đều dưới 0,9 thì đề xuất tạm dừng chiến lược trong
  regime đó. Ô thiếu mẫu ghi "chưa đủ mẫu". Bộ phân bổ **không bao giờ** đề xuất tăng rủi ro hay mở thêm chiến lược.
- Kết quả hiện trong bản nhận định (P6): mục "Phân bổ theo regime" và đề xuất loại `PAUSE_IN_REGIME`. API trả thêm trường `allocation`.
- Nối vào bot (chủ dự án đồng ý 20/12/2026): `scripts/phase7c-brain-regime-pause.mjs`. Bật bằng biến môi trường
  `PHASE7C_BRAIN_REGIME_PAUSE_ENABLED=true`, thêm một dòng vào file env tài khoản DEMO mà controller TREND nạp (mặc định
  `packages/mt5-broker/bridge/.env.phase7b-demo`), rồi khởi động lại controller TREND bằng script Phase 7C có bảo vệ. Mặc định tắt: không gọi thêm API nào, bot chạy đúng baseline.
  Khi bật, ngay sau khoá rủi ro, controller đọc 400 nến H4 và H1 đã đóng, phân loại regime bằng thư viện; nếu là TRANSITION thì chặn lệnh
  TREND mới (`ENTRY_BRAIN_REGIME_PAUSE_BLOCK`). Không đọc được nến hoặc thiếu lịch sử thì cũng chặn (an toàn trước).
  Chỉ chặn lệnh mới; không đổi lot, SL, TP, BE, trailing, BOT_MODE, LIVE ARM, không đụng lệnh đang mở; SIDEWAY và SEMI không bị ảnh hưởng.
  Bật trên DEMO trước, chạy ≥ 30 lệnh rồi mới cân nhắc LIVE.
- Lưu ý trung thực: luật v1 được chốt sau khi đã xem số liệu từng ô trên dataset 2023–2026, nên dataset này không phải kiểm chứng mù.
  Báo cáo: `docs/research/brain-regime-allocator-2026-12-report.md`.

## Bật thử trên DEMO (thứ tự khuyến nghị)

1. Merge P1–P7, triển khai bằng script Phase 7C có bảo vệ (bot PAUSE, không lệnh XAUUSD).
2. Bật hai cờ `ZIQ_MARKET_INTEL_JOURNAL_ENABLED` và `ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED` (giá trị true) cho dịch vụ API. Chỉ xem thẻ Bộ não vài tuần.
3. Tạo dataset backtest (`pnpm backtest` rồi `pnpm market-intel:proposal-dataset`) và chạy phòng thí nghiệm để có kỳ vọng so sánh.
4. Khi đã quen, trên DEMO bật `ZIQ_BRAIN_AUTO_RISK_REDUCE_ENABLED=true`; kiểm `PHASE7C_RUNTIME_ROOT` của API và hai controller trùng nhau.
5. Chỉ cân nhắc LIVE sau ≥ 30 lệnh DEMO.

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
| M6 | Bộ phân bổ theo regime | P5 |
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

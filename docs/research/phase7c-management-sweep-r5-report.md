# Phase 7C vòng 5 — sweep SL/BE/TP trên 3 năm, luật vào lệnh hiện tại (kết quả, offline)

> Nghiên cứu offline. Không đổi runtime, cấu hình, BOT_MODE hay lệnh nào. Dữ liệu MT5 gốc không commit.
> Kế hoạch khóa trước: [phase7c-management-sweep-r5-plan.md](phase7c-management-sweep-r5-plan.md) (commit trước lần chạy). Chạy đúng một lần theo kế hoạch.

## Kết luận

- **Không đạt. Không có cấu hình SL/BE/TP nào để đề xuất cho DEMO (T5).**
  - **Cả 108/108 cấu hình đều lỗ ngoài mẫu.** PF ngoài mẫu cao nhất là 0,85 (BE8/OFF0/SL10/TPoff). Không cấu hình nào gần ngưỡng 1,20.
  - Cấu hình chọn trên trong mẫu (vùng ổn định) là **BE6/OFF1/SL15/TP20**. Ngoài mẫu nó còn tệ hơn cấu hình hiện tại: PF 0,78 so với 0,84, và chỉ 1/6 fold walk-forward dương.
- **Cấu hình hiện tại (BE +6 → entry, SL 6–10, TP tắt) đã nằm sát mức tốt nhất của lưới.** Chênh lệch giữa nó và cấu hình tốt nhất ngoài mẫu chỉ 0,01 PF, tức là nhiễu.
- **Nới trần SL lên 12 hoặc 15 luôn làm kết quả xấu đi ngoài mẫu.** Trong mẫu thì SL 15 trông tốt nhất. Đây là dấu hiệu khớp quá mức (overfit) điển hình.
- **Vấn đề nằm ở luật vào lệnh, không ở quản lý lệnh.** Bỏ hết phí và trượt giá, cấu hình hiện tại vẫn chỉ đạt PF 0,91 ngoài mẫu.
- **Với lot đang chạy (TREND 0,30), mô phỏng ngoài mẫu lỗ khoảng 9.300 USD, max DD khoảng 13.800 USD** trong 11 tháng. Ở 0,12 lot là −4.342 USD, DD 6.064 USD. Đây là lý do mạnh để hạ lot TREND về 0,12 hoặc thấp hơn trong lúc chờ số liệu DEMO.
- **Cổng spread 50 hay 65 point gần như không ảnh hưởng.** Chỉ khoảng 1% nến M5 có spread trên 50 point. Đổi 50 → 65 không thay đổi kết quả mô phỏng.

![Lãi/lỗ cộng dồn 3 năm](phase7c-management-sweep-r5-equity.svg)

*Biểu đồ 1: lãi/lỗ cộng dồn (USD, 0,12 lot) trên cả 3 năm. Đường nét đứt dọc là điểm chia trong mẫu / ngoài mẫu (31/12/2025).*

## Cách làm

- Dữ liệu: MT5 `XAUUSD.G`, 27/11/2023 → 26/11/2026, gồm 212.916 nến M5 và 70.979 nến M15. Giờ theo server MT5.
- Mô phỏng `phase7c-management-sim.mjs`, giữ nguyên luật đang chạy:
  - TREND: mẫu M15 THREE→TWO→ENGULFING, SuperTrend M15 + M5 cùng chiều, SL = cực trị ± 1 trong khoảng 6..trần, rộng hơn thì chờ hồi 15 phút.
  - TREND quản lý: BE ở +trigger về entry ± offset, chốt 1/3 ở +10, FastMove 10/10, sau đó trail M5, thoát runner khi FVG ngược hoặc đóng qua MA50.
  - SIDEWAY: RANGING, độ tin cậy ≥ 60, ở mép range, có xác nhận M5, TP ở biên đối diện (hoặc TP cố định nếu gần hơn).
  - Mỗi lúc một lệnh. AUTO dừng khi PAUSE (REVERSAL/UNCERTAIN). **Không bật cổng xu hướng** (khác vòng 4).
- Giả định bảo thủ: STOP_FIRST trong cùng nến M5, spread theo từng nến, trượt giá 0,10, phí 7 USD/lot, **cổng spread vào lệnh 50 point**.
- Lot 0,12. Cột "lot thật" quy đổi TREND 0,30 và SIDEWAY 0,03. R không phụ thuộc lot.
- Chọn cấu hình chỉ trên đoạn trong mẫu bằng `selectStable` (trung vị PF của cấu hình và các láng giềng). Cách này ưu tiên vùng ổn định.

## Kết quả chính

Cột: lệnh / PF / ròng USD / kỳ vọng USD mỗi lệnh / R TB / max DD USD (R).

| Cấu hình | Trong mẫu (→ 31/12/2025) | Ngoài mẫu (31/12/2025 →) |
|---|---|---|
| Hiện tại BE6/OFF0/SL10/TPoff | 1156 / 0,93 / −3.145 / −2,72 / −0,04 / 4.496 (61,0 R) | 578 / 0,84 / −4.342 / −7,51 / −0,07 / 6.064 (62,7 R) |
| Chọn trên trong mẫu BE6/OFF1/SL15/TP20 | 1293 / 0,96 / −2.113 / −1,63 / −0,03 / 3.688 (52,0 R) | 701 / 0,78 / −8.084 / −11,53 / −0,09 / 9.510 (78,7 R) |
| Tốt nhất ngoài mẫu (chỉ tham khảo) BE8/OFF0/SL10/TPoff | 1100 / 0,93 / −3.473 / −3,16 / −0,05 / 5.474 (72,0 R) | 553 / 0,85 / −4.321 / −7,81 / −0,08 / 5.423 (58,8 R) |

**Lot thật (TREND 0,30, SIDEWAY 0,03), ngoài mẫu:**

| Cấu hình | Ròng USD | Max DD USD |
|---|---|---|
| Hiện tại | −9.278 | 13.848 |
| Chọn trên trong mẫu | −17.568 | 21.363 |

| Ngưỡng phiếu giao việc | Cấu hình chọn | Đạt |
|---|---|---|
| Số lệnh ngoài mẫu ≥ 30 | 701 | ✅ |
| PF > 1,20 | 0,78 | ❌ |
| Expectancy và R TB > 0 | −11,53 USD, −0,09 R | ❌ |
| Fold walk-forward dương ≥ 4/6 | 1/6 | ❌ |
| Max DD | 9.510 USD / 78,7 R (hiện tại: 6.064 USD / 62,7 R) | báo cáo |

## Walk-forward 6 fold

Fold f chọn cấu hình trên block 0..f−1 và test trên block f. Cột: lệnh / PF / USD.

| Fold | Block test | Chọn trên train | Kết quả WF | Hiện tại |
|---|---|---|---|---|
| 1 | 01/05 → 05/10/2024 | BE6/OFF0/SL10/TP40 | 207 / 0,96 / −340 | 207 / 0,96 / −293 |
| 2 | 05/10/2024 → 10/03/2025 | BE6/OFF0/SL10/TP40 | 232 / 0,81 / −1.666 | 232 / 0,81 / −1.683 |
| 3 | 10/03 → 13/08/2025 | BE6/OFF1/SL15/TP40 | 336 / 1,06 / +749 | 301 / 1,15 / +1.607 |
| 4 | 13/08/2025 → 17/01/2026 | BE10/OFF0/SL10/TP20 | 245 / 0,95 / −601 | 261 / 0,85 / −1.612 |
| 5 | 17/01 → 22/06/2026 | BE6/OFF1/SL15/TP20 | 323 / 0,73 / −4.880 | 253 / 0,81 / −2.400 |
| 6 | 22/06 → 26/11/2026 | BE10/OFF1/SL10/TP20 | 275 / 0,82 / −2.733 | 300 / 0,87 / −1.660 |
| **Gộp** | | | **1618 / 0,87 / −9.470** | |

- Bộ chọn đổi cấu hình 4 lần trong 6 fold. Lần nào chọn SL 15 thì fold test đó lỗ nặng hơn cấu hình hiện tại.
- Cấu hình hiện tại cũng chỉ dương ở 1/6 block (fold 3).

## Vùng tham số

![PF ngoài mẫu của 108 cấu hình](phase7c-management-sweep-r5-oos-pf.svg)

*Biểu đồ 2: PF ngoài mẫu của từng cấu hình. Không ô nào vượt 1.*

- Hàng SL 10 nằm trong khoảng PF 0,82–0,85. SL 12 chỉ đạt 0,75–0,81 và SL 15 đạt 0,73–0,79.
- BE 8 hoặc 10, offset 1–2 và TP 20/30/40 chỉ làm PF lệch khoảng ±0,02 so với hiện tại, không theo hướng ổn định.
- Offset BE 1–2 làm tỉ lệ thắng tăng (32% → khoảng 40–52%), vì lệnh dừng ở entry + offset được tính là thắng nhỏ. Nhưng số lệnh bị quét sớm cũng tăng, nên kết quả ròng không tốt hơn.
- Bảng đầy đủ 108 cấu hình nằm trong file JSON của lần chạy (`table`).

## Tách theo hướng, chiến lược và regime (ngoài mẫu, cấu hình hiện tại)

| Nhóm | Lệnh | PF | USD | R TB |
|---|---|---|---|---|
| BUY | 250 | 0,90 | −1.143 | −0,03 |
| SELL | 328 | 0,79 | −3.199 | −0,10 |
| TREND / BUY | 221 | 0,92 | −827 | −0,02 |
| TREND / SELL | 299 | 0,80 | −2.814 | −0,10 |
| SIDEWAY / BUY | 29 | 0,68 | −316 | −0,14 |
| SIDEWAY / SELL | 29 | 0,64 | −385 | −0,16 |
| Regime BREAKOUT | 467 | 0,87 | −2.948 | −0,05 |
| Regime TRENDING | 53 | 0,73 | −693 | −0,15 |
| Regime RANGING (SIDEWAY) | 58 | 0,66 | −701 | −0,15 |

- Không nhóm nào dương. SIDEWAY lỗ nặng nhất tính theo R, đúng như vòng 4.
- Kiểu thoát lệnh: 300 lệnh dừng ở SL sau BE, 272 lệnh dính SL ban đầu, 6 lệnh khác.
- Theo tháng, lỗ tập trung ở 04, 05 và 07/2026 (−1.163, −1.295, −2.560 USD).

## Độ nhạy (ngoài mẫu, PF / USD)

| Kịch bản | Hiện tại | Cấu hình chọn |
|---|---|---|
| Cơ sở (cổng spread 50) | 0,84 / −4.342 | 0,78 / −8.084 |
| Cổng spread 65 | 0,84 / −4.342 | 0,78 / −8.084 |
| Không cổng spread | 0,84 / −4.328 | 0,77 / −8.556 |
| Trượt giá 0,30 | 0,76 / −6.966 | 0,71 / −11.096 |
| Phí 10 USD/lot | 0,83 / −4.550 | 0,77 / −8.336 |
| Spread × 1,5 | 0,82 / −4.754 | 0,75 / −9.217 |
| Cả ba xấu hơn | 0,73 / −7.856 | 0,67 / −13.043 |
| Không phí, không trượt giá | 0,91 / −2.418 | 0,81 / −6.684 |

Kết quả "không cổng spread" khớp với dòng "Hiện tại (cổng tắt)" ở vòng 4 (583 lệnh, PF 0,84, −4.328 USD). Hai vòng dùng cùng bộ mô phỏng nên số liệu nhất quán.

## Ý nghĩa cho dự án

- Ba lần quét độc lập (12 tháng, vòng 4 có cổng, vòng 5 không cổng) cùng cho một kết luận: **đổi SL/BE/TP không biến chiến lược lỗ thành có lãi.**
- Giữ nguyên quản lý lệnh hiện tại là lựa chọn an toàn nhất. T2 (BE cấu hình được) vẫn hữu ích cho DEMO, nhưng giá trị mặc định nên giữ BE +6 → entry.
- Việc nên làm tiếp:
  1. **Hạ lot TREND về 0,12 hoặc thấp hơn.** Ở 0,30, mức DD mô phỏng khoảng 13.800 USD.
  2. Chạy DEMO theo T6 để đo lại khoảng cách giữa mô phỏng và khớp lệnh thật (spread, trượt giá).
  3. Nếu muốn cải thiện, hướng thử phải là **luật vào lệnh** (chọn lệnh, tắt SIDEWAY), và chấm điểm trên dữ liệu tương lai (shadow/DEMO), vì 3 năm dữ liệu này đã được dùng hết.

## Chưa kiểm chứng được

- Đoạn ngoài mẫu đã được xem ở vòng 4 và đề xuất C2, nên không phải dữ liệu mù. Kết quả này đủ để **loại** cấu hình, không đủ để **chọn**.
- `<SPREAD>` trong file MT5 là một giá trị mỗi nến. Spread lúc tin mạnh có thể cao hơn nhiều, nên ảnh hưởng thật của cổng 50/65 có thể lớn hơn mô phỏng.
- USD theo lot thật là quy đổi tuyến tính từ 0,12 lot. SIDEWAY giả định luôn chạm trần 0,03 lot (rủi ro 0,25% với tài khoản dưới khoảng 12.000 USD).
- Không mô phỏng: stop/freeze level của broker, giới hạn lỗ ngày và RECOVERY, cổng độ tươi dữ liệu, đóng lệnh cuối tuần, lệnh REVERSAL, SEMI.
- Không có dữ liệu tick. STOP_FIRST trong cùng nến M5 là giả định bảo thủ.

## Chạy lại

```bash
node scripts/backtest/phase7c-management-sweep-r5.mjs --m5 <M5.csv> --m15 <M15.csv> \
  --cache .runtime/backtest/phase7c-replay-cache.json --out .runtime/backtest/phase7c-r5.json \
  --svg-equity docs/research/phase7c-management-sweep-r5-equity.svg \
  --svg-heatmap docs/research/phase7c-management-sweep-r5-oos-pf.svg
node --test scripts/backtest/*.test.mjs
```

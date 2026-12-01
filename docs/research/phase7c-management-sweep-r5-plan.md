# Phase 7C vòng 5 — sweep SL/BE/TP trên 3 năm, luật vào lệnh hiện tại (kế hoạch khóa trước)

> Nghiên cứu offline. Không đổi runtime, cấu hình, BOT_MODE hay lệnh nào. Dữ liệu MT5 gốc không commit.
> Kế hoạch này được commit **trước** lần chạy. Luật dưới đây không được đổi sau khi đã xem kết quả.

## Vì sao có vòng này

- Bản T3/T4 đầu tiên (`docs/operations/phase7c-management-sweep-report.md`) chỉ có 12 tháng dữ liệu.
- Vòng 4 có 3 năm dữ liệu, nhưng lưới 108 cấu hình chỉ chạy khi **bật cổng xu hướng**.
- Chưa có lần nào quét đủ lưới trên 3 năm với **đúng luật vào lệnh đang chạy** (không cổng), có cổng spread và lot thật.

## Luật cố định

- Dữ liệu: MT5 `XAUUSD.G` M5 + M15, 27/11/2023 → 26/11/2026 (file chủ dự án xuất).
- Mô phỏng: `phase7c-management-sim.mjs`, không sửa luật. TREND + SIDEWAY, mỗi lúc một lệnh, AUTO khóa khi PAUSE.
- Lưới: BE trigger 6/8/10 × BE offset 0/1/2 × trần SL 10/12/15 × TP cố định tắt/20/30/40 (108 cấu hình).
- Chi phí: STOP_FIRST, spread theo từng nến M5, trượt giá 0,10, phí 7 USD/lot.
- **Cổng spread khi vào lệnh: 50 point (0,50 giá)**, đúng mức đang chạy. Độ nhạy: 65 point và không cổng.
- Lot mô phỏng 0,12 (baseline). Báo thêm USD theo lot đang chạy: TREND 0,30, SIDEWAY 0,03 (trần), quy đổi tuyến tính. R không phụ thuộc lot.
- Chia mẫu: trong mẫu đến 31/12/2025, ngoài mẫu từ 31/12/2025 (giống vòng 4 để so được).
- Chọn cấu hình chỉ trên trong mẫu, bằng `selectStable` (trung vị PF của cấu hình và láng giềng), tối thiểu 20 lệnh.
- Walk-forward: 7 block bằng nhau, fold f train trên block 0..f−1, test block f.
- Nghiệm thu (phiếu giao việc): ngoài mẫu ≥ 30 lệnh, PF > 1,20, expectancy > 0, R TB > 0, ≥ 4/6 fold dương.
- Báo cáo riêng BUY/SELL, TREND/SIDEWAY, regime; max DD bằng USD và R so với cấu hình hiện tại (BE6/OFF0/SL10/TPoff).

## Giới hạn biết trước

- Đoạn ngoài mẫu đã được xem ở vòng 4 và báo cáo đề xuất C2, nên không phải dữ liệu mù.
  Kết quả vòng này chỉ dùng để **loại** cấu hình, không đủ để tuyên bố có lãi.
- Cột `<SPREAD>` của MT5 là một giá trị cho mỗi nến, không phải spread lúc khớp lệnh. Có chạy spread × 1,5 để kiểm độ nhạy.

# Bộ phân bổ theo regime (M6) — kết quả trên backtest 2023–2026

Ngày chạy: 20/12/2026. Dataset: 1.745 lệnh backtest TREND + SIDEWAY (dữ liệu MT5 3 năm do chủ dự án cung cấp), mốc tách 31/12/2025.
Regime là trạng thái thư viện H1/H4 (`libraryState`) lúc vào lệnh. Luật v1: mỗi nửa ≥ 30 lệnh, PF cả hai nửa < 0,9 thì đề xuất tạm dừng.

Cột: lệnh / PF / ròng USD / R trung bình.

| Chiến lược | Regime | Trước mốc tách | Sau mốc tách | Kết luận |
|---|---|---|---|---|
| SIDEWAY | DOWNTREND | 9 / 0,47 / −171 / −0,23 | 10 / 0,07 / −258 / −0,23 | Chưa đủ mẫu |
| SIDEWAY | SIDEWAY | 59 / 0,56 / −728 / −0,14 | 16 / 0,69 / −185 / −0,13 | Chưa đủ mẫu |
| SIDEWAY | TRANSITION | 91 / 1,20 / +443 / +0,06 | 29 / 0,62 / −415 / −0,20 | Chưa đủ mẫu |
| SIDEWAY | UPTREND | 54 / 0,78 / −253 / −0,07 | 3 / 2,65 / +158 / +0,50 | Chưa đủ mẫu |
| TREND | DOWNTREND | 97 / 0,90 / −422 / −0,04 | 147 / 1,10 / +643 / +0,05 | Giữ |
| TREND | SIDEWAY | 87 / 1,28 / +870 / +0,10 | 44 / 0,77 / −578 / −0,10 | Giữ (không nhất quán) |
| TREND | TRANSITION | 427 / 0,81 / −3.497 / −0,10 | 240 / 0,69 / −3.567 / −0,16 | **Đề xuất tạm dừng** |
| TREND | UPTREND | 322 / 1,05 / +614 / −0,00 | 93 / 0,98 / −75 / +0,03 | Giữ |

## Đề xuất duy nhất

Tạm dừng lệnh mới của TREND khi regime H1/H4 là TRANSITION. Đây là đề xuất **giảm rủi ro**, không phải chiến lược mới.

Nếu bỏ ô này khỏi backtest: toàn bộ PF 0,89 → 0,99 (ròng −7.562 → −497 USD); riêng đoạn sau mốc tách PF 0,84 → 0,95 (−4.278 → −710 USD).

## Điều chưa kiểm chứng được

- Sau khi bỏ ô này hệ thống **vẫn lỗ** (PF < 1). Không có bằng chứng sinh lời.
- Luật v1 được chốt sau khi đã xem số liệu từng ô, và giả thuyết tương tự (NO_TRANSITION, P4) đã không đạt ngưỡng của phòng thí nghiệm
  (p 0,072). Dataset này vì vậy không phải kiểm chứng mù; cần dữ liệu mới (DEMO hoặc dữ liệu 2021–2023 chưa xem) để xác nhận.
- Controller chưa tính regime H1/H4 lúc vào lệnh, nên đề xuất chưa thể tự áp dụng. Nếu muốn thử, cần một PR riêng nối regime vào
  kiểm tra cuối trước khi đặt lệnh (chỉ thêm điều kiện chặn, không nới cổng nào), chạy trên DEMO ≥ 30 lệnh.
- Các ô SIDEWAY đều thiếu mẫu ở nửa sau, chưa kết luận được.

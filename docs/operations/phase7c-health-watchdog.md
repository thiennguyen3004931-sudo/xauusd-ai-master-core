# Phase 7C — Bridge và Web khởi động ổn định + watchdog cảnh báo Telegram

## Sự cố ngày 30/11/2026

Task `XAUUSD-Phase7C-Bridge` và `XAUUSD-Phase7B-Web` chạy bằng tài khoản Windows của người dùng (`LogonType Interactive`). Sáng 30/11, mỗi lần bấm biểu tượng XAUUSD AI MASTER, Windows chỉ đưa task vào hàng chờ (event 325) và báo "launched" (event 110) nhưng không chạy thật. `LastTaskResult = 0x800710E0` ("operator or administrator has refused the request"). Phiên đăng nhập đã chạy từ 28/11 bị lỗi, và phải đăng xuất rồi đăng nhập lại mới hết. Trong lúc đó task `XAUUSD-Phase7C-Executors` chạy bằng SYSTEM vẫn hoạt động bình thường.

Nếu chuyện này xảy ra khi đang có lệnh mở, Bridge hoặc Web có thể tắt mà không ai biết, và lệnh không được quản lý.

## Thay đổi trong bản này

### 1. Biểu tượng Desktop tự chạy trực tiếp khi task bị kẹt

`scripts/open-phase7c-control-center-local.ps1` (biểu tượng XAUUSD AI MASTER):

- Sau khi gọi `Start-ScheduledTask`, chờ tối đa 20 giây để task thật sự chạy.
- Nếu task vẫn ở `Queued`, hoặc kết quả là `0x800710E0` / `0x00041325`, launcher **tự chạy đúng lệnh của task** trong phiên đăng nhập hiện tại. Phiên này có MT5, nên Bridge vẫn kết nối được MT5.
- Chỉ chạy 3 runner nằm trong danh sách cho phép, thuộc thư mục `scripts\` của repo: `run-phase7c-account-bridge-task-runner-local.ps1`, `run-phase7b-web-autostart.ps1`, `run-phase7b-bridge-service.ps1`. Task có action khác thì bị từ chối.
- Giữ quyền Administrator như task (`RunLevel Highest`). Nếu launcher chưa có quyền Admin, Windows hỏi UAC một lần.
- Chỉ xoá instance đang **Queued** để Windows không chạy muộn thêm lần nữa. Không bao giờ dừng task đang `Running`. Mỗi runner có khoá chạy một bản (Bridge: `startup-runner.lock`; Web: thoát `ALREADY_RUNNING` khi cổng đã mở), nên không thể có hai bản chạy cùng lúc.
- Ghi lại vào `.runtime\phase7c-desktop-open.log` và `.runtime\phase7c-desktop-direct-launch.json` (PID, runner, thời điểm).
- Không đụng BOT_MODE, LIVE ARM, Executors, lệnh hay vị thế. Bot vẫn chỉ chạy khi bấm **BẬT BOT**.

**Lưu ý sau khi launcher đã chạy trực tiếp:** Bridge/Web lúc này chạy ngoài Task Scheduler. `Stop-ScheduledTask` không dừng được chúng, và các script deploy cần khởi động lại Web có thể báo cổng đang bận. Khi thuận tiện (bot PAUSE, không có lệnh XAUUSD), hãy đăng xuất rồi đăng nhập lại Windows để trở về cách chạy bình thường.

### 2. Watchdog SYSTEM, chỉ cảnh báo

Task mới `XAUUSD-Phase7C-Health-Watchdog` chạy bằng **SYSTEM** (giống Executors, nên không phụ thuộc phiên đăng nhập), 2 phút một lần. Mỗi lần nó:

- Gọi GET tới Control API (`/api/v1/phase7c/lifecycle`), Web UI và cổng Bridge. Watchdog không gửi API key cho Bridge: chỉ cần Bridge trả lời (thường là 401) là biết tiến trình còn sống. Trạng thái kết nối MT5 lấy từ Control API.
- Đọc trạng thái task Bridge/Web (chỉ đọc).
- Đọc `phase7c-lifecycle-broker\state\desired-executor-state.json` để biết bot có đang được BẬT không.

Khi nào gửi Telegram:

| Tình huống | Mức | Nhắc lại |
|---|---|---|
| Bot đang BẬT và Bridge hoặc Web không phản hồi 2 lần liên tiếp (khoảng 4 phút) | KHẨN | 15 phút một lần |
| Thành phần đã báo lỗi hoạt động lại | Thông tin | — |
| Task Bridge/Web bị kẹt `Queued` / `0x800710E0` 2 lần liên tiếp, kể cả khi bot đang tắt | Cảnh báo | 60 phút một lần |

Khi bot đang tắt, việc Bridge/Web không chạy là bình thường (chế độ khởi động 1 chạm), nên watchdog chỉ ghi lại mà không nhắn. Muốn nhắn cả lúc này thì cài với `-AlertWhenIdle`.

Watchdog **không** khởi động, dừng hay sửa task nào. Nó không đổi BOT_MODE, LIVE ARM hay tài khoản, không đụng lệnh, và không đọc API key MT5. Request POST duy nhất của nó là gửi tin Telegram. Nếu gửi Telegram lỗi, lần chạy sau sẽ gửi lại.

Trạng thái được ghi ở `.runtime\phase7c-health-watchdog\status.json`, lịch sử cảnh báo ở `alerts.log`. Hai file này không chứa token hay số tài khoản.

## Cài đặt (chủ dự án tự chạy trên máy bot)

Làm sau khi PR đã được merge và deploy theo quy trình Phase 7C có bảo vệ (bot PAUSE, không có lệnh XAUUSD). Mở PowerShell bằng quyền **Administrator** trong thư mục bot.

1. Chạy thử (không thay đổi gì):
   ```powershell
   .\scripts\register-phase7c-health-watchdog-task-local.ps1
   ```
   Kết quả mong đợi: `PHASE7C_HEALTH_WATCHDOG_TASK_MODE=DRY_RUN`, `..._PRINCIPAL=SYSTEM`, `..._EXECUTE=<đường dẫn node.exe>`.
2. Cài:
   ```powershell
   .\scripts\register-phase7c-health-watchdog-task-local.ps1 -Apply
   ```
   Kết quả mong đợi: `PHASE7C_HEALTH_WATCHDOG_TASK_MODE=APPLIED` và `PHASE7C_HEALTH_WATCHDOG_TASK_REPETITION=PT2M`.
3. Gửi một tin Telegram thử:
   ```powershell
   & (Get-Content .runtime\phase7c-executor-task-config.json -Raw | ConvertFrom-Json).nodePath scripts\run-phase7c-health-watchdog.mjs --test-alert
   ```
   Telegram sẽ nhận tin "Tin nhắn thử: watchdog gửi được Telegram".
4. Xem watchdog đánh giá thế nào mà không gửi gì:
   ```powershell
   & (Get-Content .runtime\phase7c-executor-task-config.json -Raw | ConvertFrom-Json).nodePath scripts\run-phase7c-health-watchdog.mjs --dry-run
   ```
5. Sau khoảng 3 phút, kiểm tra task chạy bằng SYSTEM có thành công không:
   ```powershell
   Get-ScheduledTaskInfo -TaskName XAUUSD-Phase7C-Health-Watchdog | Select-Object LastRunTime, LastTaskResult
   Get-Content .runtime\phase7c-health-watchdog\status.json
   ```
   `LastTaskResult` phải bằng `0`.

Gỡ watchdog (chỉ xoá đúng task này):

```powershell
.\scripts\register-phase7c-health-watchdog-task-local.ps1 -Remove
```

## Vì sao không chuyển Bridge sang SYSTEM

Bridge dùng thư viện Python `MetaTrader5`, thư viện này phải nối vào terminal MT5 đang mở trong phiên đăng nhập của người dùng. SYSTEM chạy ở session 0 nên không thấy terminal đó. Vì vậy Bridge vẫn phải chạy trong phiên người dùng. Bản này bổ sung đường chạy dự phòng khi task bị kẹt và một watchdog SYSTEM để báo ngay khi có sự cố.

Watchdog cũng không tự khởi động lại Bridge/Web, vì hai lý do. Thứ nhất, lệnh khởi động từ SYSTEM vẫn phải đi qua đúng phiên Task Scheduler đang lỗi. Thứ hai, chế độ khởi động 1 chạm của bạn cố ý không cho bot tự chạy.

## Chưa kiểm chứng được

- CI chỉ kiểm tra logic, cú pháp PowerShell và chạy runner với server giả trên Linux. Chưa chạy thật trên Windows với Task Scheduler đang kẹt `0x800710E0`, vì không tái tạo được lỗi phiên đăng nhập trong CI.
- Đường chạy trực tiếp của launcher dựa vào việc runner chạy được với quyền Admin trong phiên người dùng, giống cách task đang chạy. Lần đầu dùng, hãy xem `.runtime\phase7c-desktop-open.log`.

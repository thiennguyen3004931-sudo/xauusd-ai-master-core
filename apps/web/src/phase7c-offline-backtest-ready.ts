import type { OfflineBacktestStatus } from "./phase7c-offline-backtest-types";

/**
 * Why the "Chạy backtest" button is disabled, in words shown next to it. null = it can run.
 * Kept free of React so it can be tested with plain node.
 */
export function runBlockedReason(status: Pick<OfflineBacktestStatus, "dataset" | "problem" | "files">, pending: boolean): string | null {
  if (pending) return "Đang chạy, đợi vài giây.";
  if (!status.dataset) {
    const where = status.files.dataDir;
    if (status.problem?.code === "DATA_TOO_SHORT") return `Chưa chạy được: ${status.problem.error}. Xuất thêm lịch sử M5/M15 từ MT5 vào ${where}.`;
    return `Chưa chạy được: chưa thấy file CSV M5 và M15 trong ${where}. Xuất từ MT5, đặt vào thư mục đó rồi chạy lệnh chuẩn bị ở đầu trang.`;
  }
  if (!status.dataset.cacheReady) {
    return "Chưa chạy được: đã có file CSV nhưng chưa có cache regime khớp với file. Chạy lệnh chuẩn bị ở đầu trang một lần (khoảng 1–2 phút), rồi tải lại trang.";
  }
  return null;
}

import { Alert, Box, Card, CardContent, Chip, Stack, Typography } from "@mui/material";
import type { LoggedScenario, ScenarioLiveStatus, ScenarioLiveView, ScenarioOutcome, ScenarioTrack } from "../market-intel-types";

// Live price and scenario status. Read-only: nothing here sends, modifies or closes orders.

const mono = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontVariantNumeric: "tabular-nums" } as const;
const num = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = (ms: number) => new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dayClock = (ms: number) => new Date(ms).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const rText = (r: number | null) => (r === null ? "" : `${r > 0 ? "+" : ""}${r.toFixed(2)}R`);

const STATUS: Record<ScenarioLiveStatus, { label: string; color: "default" | "info" | "success" | "error" | "warning" }> = {
  WAITING_ENTRY: { label: "Chờ khớp entry", color: "default" },
  ACTIVE: { label: "Đã khớp, đang chạy", color: "info" },
  TP1_HIT: { label: "Đã chạm TP1", color: "success" },
  SL_HIT: { label: "Đã chạm SL", color: "error" },
  INVALIDATED: { label: "Đã hết hiệu lực", color: "warning" },
  EXPIRED_NO_FILL: { label: "Hết 24h, không khớp", color: "default" },
  EXPIRED_OPEN: { label: "Hết 24h, chưa chạm TP/SL", color: "default" },
};
const OUTCOME: Record<ScenarioOutcome, string> = { WIN: "Thành công", LOSS: "Thất bại", CANCELLED: "Bị hủy", NO_FILL: "Không khớp", OPEN_EXPIRED: "Hết hạn" };

export function LiveStatusChip({ track }: { track: ScenarioTrack }) {
  const s = STATUS[track.status];
  const extra = track.status === "ACTIVE" && track.r !== null ? ` · ${rText(track.r)}` : "";
  return <Chip size="small" color={s.color} variant={s.color === "default" ? "outlined" : "filled"} label={`${s.label}${extra}`} sx={{ fontWeight: 800 }} />;
}

/** Shown on a scenario card once live price has decided it, before the next M15 rebuild replaces it. */
export function LiveOutcomeBanner({ track, nextM15CloseAt }: { track: ScenarioTrack; nextM15CloseAt: number }) {
  if (!track.final && track.status !== "ACTIVE" && !/vượt mức hủy/.test(track.reason)) return null;
  const severity = track.status === "TP1_HIT" ? "success" : track.status === "SL_HIT" ? "error" : track.final ? "warning" : track.status === "ACTIVE" ? "info" : "warning";
  return (
    <Alert severity={severity} sx={{ mt: 1, py: 0.25 }}>
      <b>{STATUS[track.status].label}{track.closedAt ? ` lúc ${clock(track.closedAt)}` : ""}.</b> {track.reason}
      {track.final ? ` Kịch bản này không còn dùng để vào lệnh; kịch bản mới sẽ được dựng sau nến M15 đóng lúc ${clock(nextM15CloseAt)}. Kết quả đã được ghi vào nhật ký kịch bản.` : ""}
    </Alert>
  );
}

/** Live price bar: bid / ask and when it was read. */
export function LivePriceBar({ live, isError }: { live: ScenarioLiveView | undefined; isError: boolean }) {
  if (!live?.enabled) return null;
  const q = live.quote;
  return (
    <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
      <Typography variant="caption" fontWeight={800} color="text.secondary">GIÁ TRỰC TIẾP</Typography>
      {q ? (
        <>
          <Typography variant="body1" fontWeight={900} sx={mono}>Bid {num(q.bid)}</Typography>
          <Typography variant="body2" color="text.secondary" sx={mono}>Ask {num(q.ask)}</Typography>
          <Chip size="small" variant="outlined" color={live.quoteFresh ? "success" : "warning"}
            label={live.quoteFresh ? `cập nhật ${clock(q.at)}` : `giá cũ (${clock(q.at)}), thị trường có thể đang đóng`} />
        </>
      ) : (
        <Typography variant="caption" color="warning.main">Không đọc được giá trực tiếp{live.quoteError ? `: ${live.quoteError}` : ""}. Trạng thái tính theo nến M1 đã đóng.</Typography>
      )}
      {isError && <Typography variant="caption" color="error">Mất kết nối trạng thái trực tiếp, đang thử lại…</Typography>}
      <Typography variant="caption" color="text.secondary">Trạng thái kịch bản kiểm tra mỗi 5 giây theo giá này.</Typography>
    </Stack>
  );
}

function PreviousRow({ p }: { p: LoggedScenario & { track: ScenarioTrack | null } }) {
  const status = p.status ?? p.track?.status ?? null;
  const reason = p.reason ?? p.track?.reason ?? "";
  return (
    <Box sx={{ py: 0.75, borderTop: 1, borderColor: "divider" }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Chip size="small" color={p.direction === "BUY" ? "success" : "error"} label={p.direction === "BUY" ? "MUA" : "BÁN"} />
        <Typography variant="body2" fontWeight={800}>{p.role === "PRIMARY" ? "Chính" : "Thay thế"} · {dayClock(p.asOf)}</Typography>
        <Typography variant="body2" sx={mono}>Entry {num(p.entry)} · SL {num(p.stopLoss)} · TP1 {num(p.takeProfit1)}</Typography>
        {status && <Chip size="small" color={STATUS[status].color} variant={STATUS[status].color === "default" ? "outlined" : "filled"} label={STATUS[status].label} />}
        {p.outcome && <Typography variant="caption" fontWeight={800}>{OUTCOME[p.outcome]} {rText(p.r)}</Typography>}
        {!p.outcome && <Typography variant="caption" color="text.secondary">vẫn đang theo dõi</Typography>}
      </Stack>
      {reason && <Typography variant="caption" color="text.secondary" display="block">{reason}</Typography>}
    </Box>
  );
}

/** Scenarios of the last 24 h that the page no longer shows (replaced by a newer M15 rebuild). */
export function PreviousScenariosCard({ live }: { live: ScenarioLiveView | undefined }) {
  if (!live?.enabled) return null;
  if (!live.logEnabled) return null;
  return (
    <Card variant="outlined">
      <CardContent>
        <Typography variant="subtitle1" fontWeight={900}>Kịch bản trước đó (24 giờ)</Typography>
        <Typography variant="caption" color="text.secondary" display="block">
          Khi nến M15 mới dựng lại kịch bản, kịch bản cũ không mất: mỗi kịch bản được theo dõi riêng đến khi chạm TP1, SL, hết hiệu lực hoặc hết 24 giờ.
        </Typography>
        {live.previous.length === 0
          ? <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Chưa có kịch bản cũ nào trong 24 giờ qua.</Typography>
          : <Box sx={{ mt: 1 }}>{live.previous.map((p) => <PreviousRow key={p.id} p={p} />)}</Box>}
      </CardContent>
    </Card>
  );
}

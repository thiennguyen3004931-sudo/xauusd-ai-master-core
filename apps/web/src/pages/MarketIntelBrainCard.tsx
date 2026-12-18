import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Card, CardContent, Chip, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { getMarketIntelBrainHealth, getMarketIntelBrainInsight, getMarketIntelBrainRiskGuard, resumeMarketIntelBrainStrategy } from "../api";
import type { BrainHealthStatus, BrainStrategyHealth } from "../market-intel-types";

const STATUS: Record<BrainHealthStatus, { label: string; color: "default" | "success" | "info" | "warning" | "error" }> = {
  INSUFFICIENT: { label: "Chưa đủ mẫu", color: "default" },
  HEALTHY: { label: "Khoẻ", color: "success" },
  WATCH: { label: "Theo dõi", color: "info" },
  DEGRADED: { label: "Suy yếu", color: "warning" },
  BROKEN: { label: "Hỏng", color: "error" },
};
const STAGE: Record<string, string> = { RESEARCH: "Nghiên cứu", SHADOW: "Chạy bóng", DEMO: "DEMO", LIVE_SMALL: "LIVE nhỏ", LIVE: "LIVE", RETIRED: "Đã nghỉ" };

function actionText(s: BrainStrategyHealth): string {
  if (s.action.action === "REDUCE_RISK") return `Giảm lot ${s.action.lotBefore} → ${s.action.lotAfter} cho lệnh mới`;
  if (s.action.action === "PAUSE_NEW_ENTRIES") return "Tạm dừng lệnh mới, chuyển về chạy bóng";
  return "Không";
}

function Insight() {
  const q = useQuery({ queryKey: ["market-intel-brain-insight"], queryFn: getMarketIntelBrainInsight, retry: false });
  const d = q.data;
  if (!d?.enabled) return null;
  return (
    <Alert severity="info" sx={{ mt: 1 }}>
      <Typography variant="subtitle2" fontWeight={800}>Nhận định của bộ não: {d.headline}</Typography>
      {d.sections.map((s) => (
        <div key={s.title}>
          <Typography variant="caption" fontWeight={800}>{s.title}</Typography>
          {s.lines.map((l) => <Typography key={l} variant="body2">• {l}</Typography>)}
        </div>
      ))}
    </Alert>
  );
}

function RiskGuard() {
  const client = useQueryClient();
  const guard = useQuery({ queryKey: ["market-intel-brain-guard"], queryFn: getMarketIntelBrainRiskGuard, retry: false });
  const resume = useMutation({ mutationFn: resumeMarketIntelBrainStrategy, onSuccess: () => client.invalidateQueries({ queryKey: ["market-intel-brain-guard"] }) });
  const g = guard.data;
  if (!g) return null;
  const paused = Object.entries(g.state?.strategies ?? {}).filter(([, v]) => v.pauseNewEntries);
  return (
    <>
      <Typography variant="subtitle2" fontWeight={800} sx={{ mt: 2 }}>Khoá rủi ro tự động</Typography>
      {!g.autoEnabled && <Typography variant="body2">Đang tắt (ZIQ_BRAIN_AUTO_RISK_REDUCE_ENABLED). Bộ não chỉ hiển thị, không tạm dừng chiến lược nào.</Typography>}
      {!g.valid && <Alert severity="error" sx={{ mt: 1 }}>File khoá rủi ro không hợp lệ ({g.error}). Bot đang chặn lệnh mới cho tới khi sửa file.</Alert>}
      {paused.map(([id, v]) => (
        <Alert key={id} severity="warning" sx={{ mt: 1 }} action={<Button size="small" disabled={resume.isPending} onClick={() => resume.mutate(id)}>Bật lại</Button>}>
          {id}: bộ não đã tạm dừng lệnh mới. {(v.reasons ?? []).join(" ")}
        </Alert>
      ))}
      {(g.state?.recommendations ?? []).map((r) => (
        <Alert key={`${r.strategyId}-${r.at}`} severity="info" sx={{ mt: 1 }}>
          Đề xuất giảm lot {r.strategyId}: {r.lotBefore} → {r.lotAfter}. Bộ não không tự đổi lot. {r.reasons.join(" ")}
        </Alert>
      ))}
      {resume.error && <Alert severity="error" sx={{ mt: 1 }}>{resume.error instanceof Error ? resume.error.message : "Bật lại thất bại."}</Alert>}
    </>
  );
}

export function MarketIntelBrainCard() {
  const query = useQuery({ queryKey: ["market-intel-brain-health"], queryFn: getMarketIntelBrainHealth, retry: false });
  const data = query.data;
  return (
    <Card>
      <CardContent>
        <Typography variant="subtitle1" fontWeight={900}>Bộ não: sức khoẻ từng chiến lược</Typography>
        {query.error && <Alert severity="error" sx={{ mt: 1 }}>{query.error instanceof Error ? query.error.message : "Không tải được sức khoẻ chiến lược."}</Alert>}
        {data && !data.enabled && <Alert severity="warning" sx={{ mt: 1 }}>Đang tắt. Đặt ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED=true cho API rồi khởi động lại API.</Alert>}
        {data?.enabled && (
          <>
            <Insight />
            <Typography variant="body2" sx={{ mt: 1 }}>
              {data.sources.journalTrades} lệnh trong nhật ký · {data.sources.backtestTrades} lệnh backtest để so sánh
            </Typography>
            <Table size="small">
              <TableHead>
                <TableRow>
                  {["Chiến lược", "Bậc", "Sức khoẻ", "Lệnh", "PF gần đây", "R TB gần đây", "Kỳ vọng backtest (R)", "Bộ não sẽ làm", "Lý do"].map((h) => <TableCell key={h}>{h}</TableCell>)}
                </TableRow>
              </TableHead>
              <TableBody>
                {data.strategies.map((s) => (
                  <TableRow key={s.strategyId}>
                    <TableCell>{s.label}</TableCell>
                    <TableCell>{STAGE[s.stage] ?? s.stage}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5}>
                        <Chip size="small" color={STATUS[s.health.status].color} label={STATUS[s.health.status].label} />
                        {s.noEdge && <Chip size="small" variant="outlined" label="backtest chưa có lợi thế" />}
                      </Stack>
                    </TableCell>
                    <TableCell>{s.health.trades}</TableCell>
                    <TableCell>{s.health.recentProfitFactor ?? "–"}</TableCell>
                    <TableCell>{s.health.recentAvgR ?? "–"}</TableCell>
                    <TableCell>{s.expectation ? `${s.expectation.avgR} · sụt tệ nhất ${s.expectation.maxDrawdownR}` : "–"}</TableCell>
                    <TableCell>{actionText(s)}</TableCell>
                    <TableCell>{s.health.reasons.join(" ")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <RiskGuard />
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>{data.note}</Typography>
          </>
        )}
      </CardContent>
    </Card>
  );
}

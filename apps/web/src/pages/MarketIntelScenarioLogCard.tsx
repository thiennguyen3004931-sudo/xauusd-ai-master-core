import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Box, Card, CardContent, Chip, Stack, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { getMarketIntelScenarioLog } from "../api";
import type { ScenarioSummary } from "../market-intel-types";

// Scenario outcome log: how the H4 -> H1 -> M15 scenarios really ended, to re-evaluate them. Read-only.

const LABEL: Record<string, string> = {
  PRIMARY: "Kịch bản chính", ALTERNATE: "Kịch bản thay thế", BUY: "Mua", SELL: "Bán",
  UPTREND: "H4 tăng", DOWNTREND: "H4 giảm", SIDEWAY: "H4 đi ngang", TRANSITION: "H4 chuyển tiếp",
  TRIGGERED: "M15 đã có tín hiệu", TOUCHED_NO_TRIGGER: "M15 chạm vùng, chưa tín hiệu", WAITING: "M15 chờ về vùng",
  SL_6_10: "SL 6–10 giá (luật bot)", SL_GT_10: "SL > 10 giá", SL_LT_6: "SL < 6 giá",
};
const STATUS: Record<string, string> = { SL_HIT: "Chạm SL", INVALIDATED: "Hết hiệu lực" };
const fmt = (v: number | null, suffix = "") => (v === null ? "–" : `${v}${suffix}`);
const dayClock = (ms: number) => new Date(ms).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const num = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function GroupTable({ title, groups }: { title: string; groups: Record<string, ScenarioSummary> }) {
  const rows = Object.entries(groups);
  if (rows.length === 0) return null;
  return (
    <>
      <Typography variant="subtitle2" fontWeight={800} sx={{ mt: 2 }}>{title}</Typography>
      <Table size="small">
        <TableHead>
          <TableRow>{["Nhóm", "Kịch bản", "Khớp", "Thắng", "Thua", "Hủy", "TP1 trước SL", "PF (R)", "Tổng R"].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow>
        </TableHead>
        <TableBody>
          {rows.map(([k, g]) => (
            <TableRow key={k}>
              <TableCell>{LABEL[k] ?? k}</TableCell>
              <TableCell>{g.scenarios}</TableCell>
              <TableCell>{g.filled}</TableCell>
              <TableCell>{g.wins}</TableCell>
              <TableCell>{g.losses}</TableCell>
              <TableCell>{g.cancelled}</TableCell>
              <TableCell>{fmt(g.tp1BeforeSl, "%")}</TableCell>
              <TableCell>{fmt(g.pfR)}</TableCell>
              <TableCell>{fmt(g.sumR)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

export function MarketIntelScenarioLogCard() {
  const [days, setDays] = useState<number>(30);
  const query = useQuery({ queryKey: ["market-intel-scenario-log", days], queryFn: () => getMarketIntelScenarioLog(days || undefined), refetchInterval: 60_000, retry: false });
  const data = query.data;
  if (query.isLoading) return null;
  if (query.error) return <Alert severity="warning">Không tải được nhật ký kịch bản: {query.error instanceof Error ? query.error.message : ""}</Alert>;
  if (!data?.enabled) return null;
  const s = data.stats;
  return (
    <Card>
      <CardContent>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1} justifyContent="space-between" alignItems={{ sm: "center" }}>
          <Typography variant="subtitle1" fontWeight={900}>Nhật ký kết quả kịch bản</Typography>
          <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v: number | null) => v !== null && setDays(v)}>
            <ToggleButton value={7} sx={{ py: 0.25 }}>7 ngày</ToggleButton>
            <ToggleButton value={30} sx={{ py: 0.25 }}>30 ngày</ToggleButton>
            <ToggleButton value={0} sx={{ py: 0.25 }}>Tất cả</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block">
          Mỗi kịch bản được ghi lại khi xuất hiện và chấm điểm khi giá chạm TP1, chạm SL, nến M15 đóng qua mức hủy, hoặc hết 24 giờ.
          Luật chấm giống phần tự chấm 3 năm (khớp khi chạm entry, cùng nến chạm cả SL và TP1 tính SL, phí 0,3 giá).
          {` Đang theo dõi ${data.open} kịch bản chưa có kết quả.`}
        </Typography>
        {!s || s.overall.scenarios === 0 ? (
          <Alert severity="info" sx={{ mt: 1 }}>Chưa có kịch bản nào có kết quả trong khoảng này.</Alert>
        ) : (
          <>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
              <Chip label={`${s.overall.scenarios} kịch bản có kết quả`} />
              <Chip color="success" variant="outlined" label={`Thắng ${s.overall.wins}`} />
              <Chip color="error" variant="outlined" label={`Thua ${s.overall.losses}`} />
              <Chip variant="outlined" label={`Hủy ${s.overall.cancelled} · Không khớp ${s.overall.noFill}`} />
              <Chip variant="outlined" label={`TP1 trước SL ${fmt(s.overall.tp1BeforeSl, "%")} (mốc 3 năm ${s.baseline.tp1BeforeSl}%)`} />
              <Chip variant="outlined" label={`PF ${fmt(s.overall.pfR)} (mốc ${s.baseline.pfR})`} />
              {!s.enoughSample && <Chip size="small" color="warning" variant="outlined" label={`chưa đủ mẫu (cần ${s.minSample} lệnh thắng/thua)`} />}
            </Stack>

            <Typography variant="subtitle2" fontWeight={800} sx={{ mt: 2 }}>Kịch bản thất bại và lý do</Typography>
            {s.failures.length === 0 ? (
              <Typography variant="body2" color="text.secondary">Chưa có kịch bản thất bại.</Typography>
            ) : (
              <Box>
                {s.failures.map((f) => (
                  <Box key={f.id} sx={{ py: 0.75, borderTop: 1, borderColor: "divider" }}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Chip size="small" color={f.direction === "BUY" ? "success" : "error"} label={f.direction === "BUY" ? "MUA" : "BÁN"} />
                      <Typography variant="body2" fontWeight={800}>{f.role === "PRIMARY" ? "Chính" : "Thay thế"} · {dayClock(f.asOf)} · điểm {f.confidence}</Typography>
                      <Typography variant="body2">Entry {num(f.entry)} · SL {num(f.stopLoss)} · TP1 {num(f.takeProfit1)}</Typography>
                      <Chip size="small" color={f.status === "SL_HIT" ? "error" : "warning"} label={STATUS[f.status ?? ""] ?? f.status} />
                      {f.r !== null && f.outcome === "LOSS" && <Typography variant="caption" fontWeight={800}>{f.r.toFixed(2)}R</Typography>}
                      {f.context?.h4 && <Typography variant="caption" color="text.secondary">{LABEL[f.context.h4] ?? f.context.h4}</Typography>}
                    </Stack>
                    <Typography variant="caption" color="text.secondary" display="block">{f.reason}</Typography>
                  </Box>
                ))}
              </Box>
            )}
            <GroupTable title="Theo vai trò" groups={s.byRole} />
            <GroupTable title="Theo hướng" groups={s.byDirection} />
            <GroupTable title="Theo điểm tin cậy" groups={s.byConfidence} />
            <GroupTable title="Theo xu hướng H4" groups={s.byH4} />
            <GroupTable title="Theo trạng thái M15 lúc ra kịch bản" groups={s.byM15} />
            <GroupTable title="Theo khoảng SL" groups={s.byBotRule} />
          </>
        )}
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          Chỉ để đánh giá lại kịch bản, không tự đổi chiến lược hay cấu hình bot. Mẫu nhỏ thì kết quả chưa có ý nghĩa thống kê.
        </Typography>
      </CardContent>
    </Card>
  );
}

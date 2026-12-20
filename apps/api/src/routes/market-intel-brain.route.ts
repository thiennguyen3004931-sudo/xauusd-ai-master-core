import { Router, type Request, type Response } from "express";
import { getBrainHealth, getBrainInsight, getBrainRiskGuard, resumeBrainStrategy } from "../services/market-intel-brain.service";

// Brain: read-only strategy health and risk guard. The only write is the owner lifting a pause
// (loopback or operator token), which writes the guard file and nothing else.
const router = Router();

function isLoopbackRequest(req: Request): boolean {
  return [req.ip, req.socket.remoteAddress]
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.toLowerCase())
    .some((v) => v === "127.0.0.1" || v === "::1" || v === "::ffff:127.0.0.1");
}

function isOperator(req: Request): boolean {
  if (isLoopbackRequest(req)) return true;
  const token = process.env.PHASE7C_BOT_MODE_TOKEN?.trim();
  return Boolean(token) && String(req.header("x-phase7c-token") ?? "").trim() === token;
}

router.get("/health", async (_req: Request, res: Response) => {
  try {
    res.setHeader("cache-control", "no-store");
    res.json(await getBrainHealth());
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Brain health failed." });
  }
});

router.get("/insight", async (_req: Request, res: Response) => {
  try {
    res.setHeader("cache-control", "no-store");
    res.json(await getBrainInsight());
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Brain insight failed." });
  }
});

router.get("/risk-guard", (_req: Request, res: Response) => {
  res.setHeader("cache-control", "no-store");
  res.json(getBrainRiskGuard());
});

router.post("/risk-guard/resume", (req: Request, res: Response) => {
  if (!isOperator(req)) {
    res.status(403).json({ error: "Bật lại chiến lược chỉ được làm từ máy bot hoặc với token vận hành." });
    return;
  }
  try {
    res.setHeader("cache-control", "no-store");
    res.json(resumeBrainStrategy({ strategyId: String(req.body?.strategyId ?? ""), approvedBy: "operator" }));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Resume failed." });
  }
});

export default router;

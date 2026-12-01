import { Router, type Request, type Response } from "express";
import { getMarketIntelSnapshot } from "../services/market-intel.service";
import { getScenarioLive, getScenarioLog } from "../services/market-intel-scenarios.service";

// GET only. Market intelligence is advisory: this router has no write route.
const router = Router();

const symbolOf = (req: Request) => String(req.query.symbol ?? "XAUUSD").trim().toUpperCase().replace(/[^A-Z0-9._]/g, "") || "XAUUSD";

router.get("/snapshot", async (req: Request, res: Response) => {
  try {
    const symbol = symbolOf(req);
    res.setHeader("cache-control", "no-store");
    res.json(await getMarketIntelSnapshot(symbol, { refresh: req.query.refresh === "1" }));
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Market intel snapshot failed." });
  }
});

// Live status of the current scenarios (M1 bars + live quote), refreshed by the page every few seconds.
router.get("/live", async (req: Request, res: Response) => {
  try {
    res.setHeader("cache-control", "no-store");
    res.json(await getScenarioLive(symbolOf(req)));
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Market intel live status failed." });
  }
});

// Logged scenarios with their outcome and reason, plus statistics to re-evaluate the scenarios.
router.get("/scenario-log", async (req: Request, res: Response) => {
  try {
    const days = Number(req.query.days);
    res.setHeader("cache-control", "no-store");
    res.json(await getScenarioLog({ sinceDays: Number.isFinite(days) && days > 0 ? Math.min(days, 3650) : null }));
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Scenario log failed." });
  }
});

export default router;

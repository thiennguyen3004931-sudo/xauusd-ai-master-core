import { Router, type Request, type Response } from "express";
import { getBrainHealth } from "../services/market-intel-brain.service";

// Brain P3: read-only strategy health. No write route here.
const router = Router();

router.get("/health", async (_req: Request, res: Response) => {
  try {
    res.setHeader("cache-control", "no-store");
    res.json(await getBrainHealth());
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Brain health failed." });
  }
});

export default router;

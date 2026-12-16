import { createPreparationStore } from '../utils/preparation.ts';
/** The /api surface (§9). */
import { Router, type Request, type Response } from 'express';
import type { Config } from '../config.ts';
import { healthController } from '../controllers/health.controller.ts';
import { resolveController } from '../controllers/resolve.controller.ts';
import { downloadController, preparedController } from '../controllers/download.controller.ts';
import { createRateLimiter, type RateLimiter } from '../utils/rate-limit.ts';
import { createQueue, type Queue } from '../queue/in-process-queue.ts';

export interface ApiDeps {
  resolveLimiter: RateLimiter;
  downloadLimiter: RateLimiter;
  queue: Queue;
}

export function createDeps(cfg: Config): ApiDeps {
  return {
    resolveLimiter: createRateLimiter({ limit: cfg.rateLimitResolve, windowMs: 60_000 }),
    downloadLimiter: createRateLimiter({ limit: cfg.rateLimitDownload, windowMs: 60_000 }),
    queue: createQueue(),
  };
}

export function buildApiRouter(cfg: Config, deps: ApiDeps): Router {
  const router = Router();
  const store = createPreparationStore();

  router.get('/health', healthController(cfg));
  router.post('/resolve', resolveController(cfg, deps.resolveLimiter, store));
  router.post('/download', downloadController(cfg, deps.downloadLimiter, deps.queue, store));
  // Let the player seek in the prepared MP4 without claiming the download.
  router.get('/preview', (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' });
    const file = typeof req.query.ticket === 'string' && store.files.peek(req.query.ticket);
    if (!file || !file.path.endsWith('.mp4')) return res.sendStatus(410);
    res.sendFile(file.path, { cacheControl: false });
  });
  router.post('/prepared', preparedController(cfg, store));

  // Correct 405 + Allow for wrong methods on known API paths (§9).
  router.all(['/health', '/preview'], (_req: Request, res: Response) => {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  });
  router.all(['/resolve', '/download', '/prepared'], (_req: Request, res: Response) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  });

  return router;
}

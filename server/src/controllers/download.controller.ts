import { createInterface } from 'node:readline';
import { progressReader, type PreparationStore } from '../utils/preparation.ts';
/** POST /api/download — send the finished file after merging or conversion. */
import type { Request, Response } from 'express';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, rm, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { Config } from '../config.ts';
import { validateUrl, sanitizeFilename } from '../utils/validate.ts';
import { classifyResolveError } from '../utils/classify.ts';
import { spawnDownloadToFile, hasYtDlp, hasFfmpeg } from '../utils/engine.ts';
import { applySecurityHeaders } from '../utils/security.ts';
import { clientIp } from '../utils/ip.ts';
import type { RateLimiter } from '../utils/rate-limit.ts';
import type { Queue } from '../queue/in-process-queue.ts';

const Body = z.object({
  url: z.string(),
  format: z.enum(['mp4', 'mp3']),
  filename: z.string().optional(),
  source: z.uuid().optional(),
  prepare: z.boolean().optional(),
});

const sendJsonError = (res: Response, status: number, code: string, hint: string): void => {
  if (res.headersSent) return;
  applySecurityHeaders(res);
  res.status(status).json({ code, hint });
};

export function downloadController(cfg: Config, limiter: RateLimiter, queue: Queue, store: PreparationStore) {
  return (req: Request, res: Response): void => {
    const decision = limiter.hit(clientIp(req, cfg));
    if (!decision.allowed) {
      res.setHeader('Retry-After', decision.retryAfterSeconds);
      res.status(429).json({ code: 'RATE_LIMITED', hint: 'Too many downloads. Slow down and retry.' });
      return;
    }

    const parsed = Body.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ code: 'INVALID_REQUEST', hint: 'Need { url, format: "mp4"|"mp3" }.' });
      return;
    }
    const { url, format } = parsed.data;

    const check = validateUrl(url);
    if (!check.ok) {
      res.status(400).json({ code: 'INVALID_URL', hint: check.message });
      return;
    }
    if (format === 'mp3' && !hasFfmpeg(cfg)) {
      res.status(503).json({ code: 'FFMPEG_REQUIRED', hint: 'Audio (MP3) needs ffmpeg, which is not installed.' });
      return;
    }
    if (!hasYtDlp(cfg)) {
      res.status(503).json({ code: 'ENGINE_UNAVAILABLE', hint: 'The download engine is not available.' });
      return;
    }

    const { prepare, source } = parsed.data;
    queue.prune(60_000);
    const job = queue.add(clientIp(req, cfg), { format });
    queue.take(job.ip); // mark active (concurrency 1 per IP)

    let dir: string;
    try {
      dir = mkdtempSync(join(tmpdir(), 'downloadit-'));
    } catch {
      queue.fail(job.id, 'TEMP_STORAGE');
      sendJsonError(res, 500, 'TEMP_STORAGE', 'Temporary storage is unavailable.');
      return;
    }
    const cleanup = () => rm(dir, { recursive: true, force: true, maxRetries: 3 }, (err) => {
      if (err) console.error('[download] temporary file cleanup failed', err.code);
    });

    let child: ChildProcess;
    try {
      // A TikTok retry can use the same preview without fetching the post again.
      const getSource = check.platform === 'tiktok' ? store.metadata.peek : store.metadata.take;
      const cached = source ? getSource(source) : undefined;
      child = spawnDownloadToFile(cfg, check.url, format, join(dir, 'media.%(ext)s'),
        cached?.url === check.url ? cached.json : undefined, prepare);
    } catch {
      cleanup();
      queue.fail(job.id, 'ENGINE_UNAVAILABLE');
      sendJsonError(res, 503, 'ENGINE_UNAVAILABLE', 'The download engine is not available.');
      return;
    }

    let stderr = '';
    let settled = false;
    let closed = false;
    let retained = false;
    const send = (data: object) => res.write(JSON.stringify(data) + '\n');
    if (prepare && child.stdout) {
      res.set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      send({ stage: 'starting' });
      const parse = progressReader();
      createInterface({ input: child.stdout }).on('line', line => {
        const update = parse(line);
        if (update && !settled && !res.writableNeedDrain) send(update);
      });
    }
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-16384);
    });

    // Wait for the writer to close before deleting partial files.
    const finish = (error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) queue.fail(job.id, error);
      else queue.complete(job.id);
      if (closed) { if (!retained) cleanup(); return; }
      child.kill('SIGTERM');
      const force = setTimeout(() => child.kill('SIGKILL'), 5000);
      force.unref();
      child.once('close', () => clearTimeout(force));
    };
    const fail = (status: number, code: string, hint: string) => {
      if (settled) return;
      finish(code);
      if (prepare) res.end(JSON.stringify({ stage: 'error', code, hint }) + '\n');
      else if (res.headersSent) res.destroy();
      else sendJsonError(res, status, code, hint);
    };
    const timer = setTimeout(() => fail(504, 'TIMEOUT', 'The download timed out.'), cfg.downloadTimeoutMs);
    res.once('close', () => {
      if (!res.writableFinished) finish('CLIENT_DISCONNECTED');
    });
    child.once('error', () => fail(503, 'ENGINE_ERROR', 'Could not start the engine.'));
    child.once('close', (code) => {
      closed = true;
      if (settled) return cleanup();
      if (code !== 0) {
        const reason = classifyResolveError(stderr);
        fail(reason.http, reason.code, reason.hint);
        return;
      }
      const path = join(dir, 'media.' + format);
      let size = 0;
      try { size = statSync(path).size; } catch { /* Missing output is an engine failure. */ }
      if (!size) {
        fail(502, 'EMPTY_RESPONSE', 'The engine returned no data.');
        return;
      }
      const name = sanitizeFilename(parsed.data.filename || check.platform);
      if (prepare) {
        const ticket = store.files.put({ path, name: name + '.' + format, cleanup });
        retained = true;
        finish();
        res.end(JSON.stringify({ stage: 'ready', ticket, size }) + '\n');
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setTimeout(cfg.downloadIdleTimeoutMs, () => fail(504, 'STALL', 'The file transfer stalled.'));
      res.download(path, name + '.' + format, { acceptRanges: false, cacheControl: false }, (err) => {
        if (err) fail(500, 'STREAM_ABORTED', 'The file transfer was interrupted.');
        else finish();
      });
    });
  };
}

// A ticket is single use. It never contains the filename, URL or filesystem path.
export function preparedController(cfg: Config, store: PreparationStore) {
  return (req: Request, res: Response) => {
    const item = store.files.take(req.body?.ticket);
    if (!item) {
      res.status(410).json({ code: 'EXPIRED', hint: 'The prepared file expired.' });
      return;
    }
    if (req.body.discard === true) {
      item.cleanup();
      res.sendStatus(204);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setTimeout(cfg.downloadIdleTimeoutMs, () => res.destroy());
    res.download(item.path, item.name, { acceptRanges: false, cacheControl: false }, err => {
      item.cleanup();
      if (err && !res.headersSent) sendJsonError(res, 500, 'STREAM_ABORTED', 'Transfer interrupted.');
      else if (err) res.destroy();
    });
  };
}

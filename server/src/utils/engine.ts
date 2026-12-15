/** Engine discovery + subprocess helpers (§9.1, §9.2, §9.16). */
import { spawn, spawnSync, execFile, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classifyResolveError } from './classify.ts';
import { platformForHost } from '../platforms.ts';
import type { Config } from '../config.ts';

export interface EngineTarget {
  cmd: string;
  prefix: string[]; // argv placed before engine args (e.g. ["-m","yt_dlp"])
}

const tryRun = (cmd: string, args: string[]): boolean => {
  try {
    // Python-based yt-dlp startup can exceed 1s on a cold cache; give it room
    // so discovery does not intermittently (and wrongly) report "unavailable".
    const r = spawnSync(cmd, args, { timeout: 5000, stdio: 'ignore' });
    return r.status === 0;
  } catch {
    return false;
  }
};

const localEngine = fileURLToPath(new URL('../../../tmp/engine/bin/yt-dlp', import.meta.url));
let targets = new WeakMap<Config, EngineTarget | null>();
let ffmpeg = new WeakMap<Config, string | null>();
let versions = new WeakMap<Config, string | null>();

export function resolveYtDlp(cfg: Config): EngineTarget | null {
  if (targets.has(cfg)) return targets.get(cfg) ?? null;
  const candidates = cfg.ytDlpPath ? [{ cmd: cfg.ytDlpPath, prefix: [] }] : [
    { cmd: localEngine, prefix: [] },
    { cmd: 'yt-dlp', prefix: [] },
    { cmd: 'python3', prefix: ['-m', 'yt_dlp'] },
  ];
  const target = candidates.find(({ cmd, prefix }) => tryRun(cmd, [...prefix, '--version'])) ?? null;
  targets.set(cfg, target);
  return target;
}

export function resolveFfmpeg(cfg: Config): string | null {
  if (!ffmpeg.has(cfg)) {
    const cmd = cfg.ffmpegPath || 'ffmpeg';
    ffmpeg.set(cfg, tryRun(cmd, ['-version']) ? cmd : null);
  }
  return ffmpeg.get(cfg) ?? null;
}

export const hasYtDlp = (cfg: Config) => resolveYtDlp(cfg) !== null;
export const hasFfmpeg = (cfg: Config) => resolveFfmpeg(cfg) !== null;

export const _resetEngineCache = (): void => {
  targets = new WeakMap();
  ffmpeg = new WeakMap();
  versions = new WeakMap();
};

export function engineVersion(cfg: Config): string | null {
  if (versions.has(cfg)) return versions.get(cfg) ?? null;
  const target = resolveYtDlp(cfg);
  if (!target) return null;
  const result = spawnSync(target.cmd, [...target.prefix, '--version'], { timeout: 5000, encoding: 'utf8' });
  const version = result.status === 0 ? result.stdout?.trim().split('\n')[0] || null : null;
  versions.set(cfg, version);
  return version;
}

function engineArgs(cfg: Config, target: EngineTarget, url: string): string[] {
  const tiktok = platformForHost(new URL(url).hostname)?.name === 'tiktok';
  return [...target.prefix, '--ignore-config', '--no-playlist', '--js-runtimes', 'node',
    // Preserve partial media across read timeouts. The controller still enforces a total deadline.
    '--socket-timeout', tiktok ? '25' : '15', '--retries', tiktok ? '6' : '2', '--fragment-retries', '2',
    ...(tiktok ? ['--continue', '--buffer-size', '8K', '--no-resize-buffer'] : []),
    ...(cfg.ffmpegPath && hasFfmpeg(cfg) ? ['--ffmpeg-location', cfg.ffmpegPath] : [])];
}

/** Resolve metadata as JSON via --dump-json (§9.3). Always an argv array. */
export async function execResolve(cfg: Config, url: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const parsed = new URL(url);
  const tiktok = platformForHost(parsed.hostname)?.name === 'tiktok';
  const timeout = tiktok ? cfg.tiktokResolveTimeoutMs : cfg.resolveTimeoutMs;
  const deadline = Date.now() + timeout;
  try {
    return await resolveOnce(cfg, url, timeout, signal);
  } catch (error) {
    const remaining = deadline - Date.now();
    const stderr = (error as { stderr?: string }).stderr || '';
    const reason = classifyResolveError(stderr).code;
    if (!tiktok || signal?.aborted || remaining < 5000 || !['TIMEOUT', 'NETWORK'].includes(reason)) throw error;
    // Skip the mobile redirect on a transient failure, keeping the same public post ID.
    const id = parsed.hostname === 'm.tiktok.com' && parsed.pathname.match(/^\/v\/(\d+)\.html$/)?.[1];
    return resolveOnce(cfg, id ? 'https://www.tiktok.com/share/video/' + id : url, remaining, signal);
  }
}

function resolveOnce(cfg: Config, url: string, timeout: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const target = resolveYtDlp(cfg);
  if (!target) {
    return Promise.reject(Object.assign(new Error('ENGINE_UNAVAILABLE'), { engineUnavailable: true }));
  }
  const args = [...engineArgs(cfg, target, url), '--dump-json', '--', url];
  return new Promise((resolve, reject) => {
    execFile(
      target.cmd,
      args,
      {
        signal,
        timeout,
        maxBuffer: 8 * 1024 * 1024,
        killSignal: 'SIGKILL',
        encoding: 'utf8',
      },
      (err, stdout, stderr) => {
        if (err) {
          const e = err as NodeJS.ErrnoException & { stderr?: string; killed?: boolean };
          e.stderr = stderr || e.message;
          return reject(e);
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          const e = new Error('MALFORMED_METADATA') as NodeJS.ErrnoException & { stderr?: string };
          e.stderr = 'engine returned unparseable metadata';
          reject(e);
        }
      },
    ).stdin?.end(); // keep stdin closed
  });
}

// Keep the source extension until FFmpeg finishes conversion or remuxing.
export function spawnDownloadToFile(
  cfg: Config,
  url: string,
  format: 'mp4' | 'mp3',
  outputTemplate: string,
  metadata?: string,
  progress = false,
): ChildProcess {
  const target = resolveYtDlp(cfg);
  if (!target) throw new Error('ENGINE_UNAVAILABLE');

  const options = format === 'mp3'
    ? ['-f', 'bestaudio/best', '-x', '--audio-format', 'mp3']
    : hasFfmpeg(cfg)
      ? ['-f', 'bv[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b',
        '--merge-output-format', 'mp4', '--remux-video', 'mp4']
      : ['-f', 'b[ext=mp4]'];

  const reporting = progress ? [
    '--newline', '--progress', '--progress-delta', '0.2', '--no-simulate',
    '--print', 'before_dl:sizes %(requested_formats.:.filesize)j',
    '--progress-template', 'download:bytes %(progress.status)s %(progress.downloaded_bytes)s %(progress.total_bytes)s',
    '--print', 'post_process:processing %(id)s',
  ] : ['--no-progress'];
  const input = metadata ? ['--load-info-json', '-'] : ['--', url];
  const child = spawn(target.cmd, [...engineArgs(cfg, target, url), ...options, ...reporting, '-o', outputTemplate, ...input],
    { stdio: [metadata ? 'pipe' : 'ignore', progress ? 'pipe' : 'ignore', 'pipe'] });
  if (metadata) {
    child.stdin?.on('error', () => { /* Early process exit is handled by the controller. */ });
    child.stdin?.end(metadata);
  }
  return child;
}

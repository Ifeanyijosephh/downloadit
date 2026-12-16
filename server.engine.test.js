/**
 * server.engine.test.js — end-to-end flows against test-support/fake-engine.js.
 * Run via `node --test server.engine.test.js`.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

import { createApp } from './server/src/app.ts';
import { loadConfig } from './server/src/config.ts';

const ROOT = dirname(fileURLToPath(import.meta.url));
const FAKE = join(ROOT, 'test-support', 'fake-engine.js');
const MARKER = join(mkdtempSync(join(tmpdir(), 'di-marker-')), 'killed.txt');
process.env.FAKE_MARKER = MARKER;

const cfg = { ...loadConfig(), ytDlpPath: FAKE, ffmpegPath: join(dirname(MARKER), 'missing-ffmpeg'), resolveTimeoutMs: 1500, downloadIdleTimeoutMs: 60000, downloadTimeoutMs: 60000 };
const app = createApp(cfg);

let server;
let base;
before(async () => {
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  try { rmSync(dirname(MARKER), { recursive: true, force: true }); } catch {}
});

const post = (path, body) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('health exposes cached fake-engine version', async () => {
  const j = await (await fetch(`${base}/api/health`)).json();
  assert.equal(j.engine, true);
  assert.match(j.engineVersion, /fake-engine/);
  assert.equal(j.ffmpeg, false);
});

test('resolve success returns clipped metadata and mp4-only formats', async () => {
  const j = await (await post('/api/resolve', { url: 'https://www.youtube.com/watch?v=ok' })).json();
  assert.equal(j.platform, 'youtube');
  assert.ok(j.title.length <= 201);
  assert.equal(j.views, 12540);
  assert.equal(j.likes, 87);
  assert.equal(j.comments, 0);
  assert.equal(j.shares, undefined);
  assert.deepEqual(j.formats, ['mp4']);
});

test('resolve private -> 422 restricted', async () => {
  const res = await post('/api/resolve', { url: 'https://www.youtube.com/watch?v=private' });
  assert.equal(res.status, 422);
  const j = await res.json();
  assert.match(j.code, /RESTRICTED|UNAVAILABLE/);
});

test('resolve slow -> 504 timeout (engine killed)', async () => {
  const res = await post('/api/resolve', { url: 'https://www.youtube.com/watch?v=slow' });
  assert.equal(res.status, 504);
});

test('download streams byte-for-byte (20000 bytes)', async () => {
  const res = await post('/api/download', { url: 'https://www.youtube.com/watch?v=ok', format: 'mp4' });
  assert.equal(res.status, 200);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.length, 20000);
  assert.equal(buf[0], 0);
  assert.equal(buf[1], 1);
  assert.equal(buf[999], 999 % 256);
  assert.equal(buf[1000], 0); // pattern repeats every 1000 bytes
  assert.equal(buf[19999], 999 % 256);
});

test('midfail (mp4 file mode): engine error before streaming -> JSON error, no partial file', async () => {
  const res = await post('/api/download', { url: 'https://www.youtube.com/watch?v=midfail', format: 'mp4' });
  assert.notEqual(res.status, 200);
  const j = await res.json();
  assert.ok(j.code, 'an error code is returned');
});

test('empty -> 502', async () => {
  const res = await post('/api/download', { url: 'https://www.youtube.com/watch?v=empty', format: 'mp4' });
  assert.equal(res.status, 502);
});

test('mp3 without ffmpeg -> 503 FFMPEG_REQUIRED', async () => {
  const res = await post('/api/download', { url: 'https://www.youtube.com/watch?v=ok', format: 'mp3' });
  assert.equal(res.status, 503);
  const j = await res.json();
  assert.equal(j.code, 'FFMPEG_REQUIRED');
});

test('Content-Disposition filename injection is neutralised', async () => {
  const res = await post('/api/download', { url: 'https://www.youtube.com/watch?v=ok', format: 'mp4', filename: 'x"; rm -rf /tmp/p; "y' });
  const cd = res.headers.get('content-disposition');
  await res.arrayBuffer();
  const inner = cd.replace(/^attachment; filename="/, '').replace(/"$/, '');
  assert.ok(!inner.includes('"'), 'no embedded quote');
  assert.ok(!inner.includes('/'), 'no slash');
});

test('client disconnect kills the engine (marker written)', async () => {
  const controller = new AbortController();
  const p = fetch(`${base}/api/download`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=hang', format: 'mp4' }),
    signal: controller.signal,
  }).catch(() => null);
  // Give the engine a moment to spawn, then drop the client.
  await new Promise((r) => setTimeout(r, 300));
  controller.abort();
  await p;
  // Wait for the SIGTERM marker.
  const deadline = Date.now() + 5000;
  let ok = false;
  while (Date.now() < deadline) {
    if (existsSync(MARKER)) { ok = true; break; }
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(ok, 'engine should have been killed on disconnect');
});

test('real engine converts a combined stream into MP4 video and MP3 audio', { timeout: 60000 }, async (t) => {
  const { execFileSync, spawnSync } = await import('node:child_process');
  const { once } = await import('node:events');
  const { execResolve, spawnDownloadToFile, hasYtDlp, resolveFfmpeg } = await import('./server/src/utils/engine.ts');
  const runtime = loadConfig();
  const ffmpeg = resolveFfmpeg(runtime);
  if (!ffmpeg || !hasYtDlp(runtime) || spawnSync('ffprobe', ['-version']).status !== 0) {
    return t.skip('requires yt-dlp, ffmpeg and ffprobe');
  }

  const dir = mkdtempSync(join(tmpdir(), 'di-clip-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clip = execFileSync(ffmpeg, [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x90:duration=1',
    '-f', 'lavfi', '-i', 'sine=duration=1', '-c:v', 'libx264', '-c:a', 'aac',
    '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
  ]);
  const source = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': clip.length });
    res.end(clip);
  });
  source.listen(0, '127.0.0.1');
  await once(source, 'listening');
  t.after(() => source.close());
  const url = 'http://127.0.0.1:' + source.address().port + '/clip.mp4';
  assert.equal((await execResolve(runtime, url)).title, 'clip');
  for (const format of ['mp4', 'mp3']) {
    const stem = join(dir, 'test-' + format);
    const child = spawnDownloadToFile(runtime, url, format, stem + '.%(ext)s');
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    const [exit] = await once(child, 'close');
    assert.equal(exit, 0, stderr);
    const output = execFileSync('ffprobe', [
      '-v', 'error', '-show_entries', 'stream=codec_name:format=format_name',
      '-of', 'json', stem + '.' + format,
    ]);
    const probe = JSON.parse(output);
    assert.ok(probe.format.format_name.split(',').includes(format));
    assert.deepEqual(probe.streams.map(s => s.codec_name).sort(), format === 'mp3' ? ['mp3'] : ['aac', 'h264']);
  }
});

test('preparation streams progress and hands off the file exactly once', async () => {
  const url = 'https://www.youtube.com/watch?v=ok';
  const res = await post('/api/download', { url, format: 'mp4', prepare: true });
  assert.match(res.headers.get('content-type'), /application\/x-ndjson/);
  const events = (await res.text()).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(events[0].stage, 'starting');
  assert.equal(events.at(-1).stage, 'ready');
  const { ticket, size } = events.at(-1);
  assert.equal(size, 20000);
  const preview = base + '/api/preview?ticket=' + ticket;
  const range = await fetch(preview, { headers: { Range: 'bytes=10-12' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-type'), 'video/mp4');
  assert.deepEqual([...new Uint8Array(await range.arrayBuffer())], [10, 11, 12]);
  const file = await post('/api/prepared', { ticket });
  assert.equal(file.status, 200);
  assert.equal((await file.arrayBuffer()).byteLength, size);
  assert.equal((await fetch(preview)).status, 410);
  assert.equal((await post('/api/prepared', { ticket })).status, 410);
});

test('discarding a background file invalidates its ticket', async () => {
  const res = await post('/api/download', { url: 'https://youtu.be/ok', format: 'mp4', prepare: true });
  const { ticket } = JSON.parse((await res.text()).trim().split('\n').at(-1));
  assert.equal((await post('/api/prepared', { ticket, discard: true })).status, 204);
  assert.equal((await post('/api/prepared', { ticket })).status, 410);
});

test('progress combines tracks and keeps missing totals indeterminate', async () => {
  const { progressReader } = await import('./server/src/utils/preparation.ts');
  const parse = progressReader();
  parse('sizes [300,100]');
  assert.deepEqual(parse('bytes finished 300 300'), { stage: 'fetching', received: 300, total: 400 });
  assert.deepEqual(parse('bytes downloading 50 100'), { stage: 'fetching', received: 350, total: 400 });
  parse('sizes []');
  assert.equal(parse('bytes downloading 42 NA').total, null);
});

test('TikTok media resumes across three interrupted responses without losing bytes', { timeout: 60000 }, async t => {
  const { once } = await import('node:events');
  const { spawnDownloadToFile, hasYtDlp } = await import('./server/src/utils/engine.ts');
  const runtime = loadConfig();
  if (!hasYtDlp(runtime)) return t.skip('requires yt-dlp');

  const dir = mkdtempSync(join(tmpdir(), 'di-resume-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const data = Buffer.alloc(65536);
  for (let i = 0; i < data.length; i++) data[i] = i % 251;
  const offsets = [];
  const source = createServer((req, res) => {
    const start = Number(req.headers.range?.match(/^bytes=(\d+)-/)?.[1] || 0);
    offsets.push(start);
    res.writeHead(start ? 206 : 200, {
      'Content-Type': 'video/mp4', 'Content-Length': data.length - start,
      'Accept-Ranges': 'bytes', 'Connection': 'close',
      ...(start ? { 'Content-Range': 'bytes ' + start + '-' + (data.length - 1) + '/' + data.length } : {}),
    });
    // Close early three times, then return the entire remaining range.
    res.end(data.subarray(start, offsets.length <= 3 ? start + 16384 : data.length));
  });
  source.listen(0, '127.0.0.1');
  await once(source, 'listening');
  t.after(() => source.close());
  const metadata = JSON.stringify({
    id: 'fixture', title: 'Fixture', extractor: 'generic', extractor_key: 'Generic',
    formats: [{ format_id: 'mp4', ext: 'mp4', vcodec: 'h264', acodec: 'aac',
      url: 'http://127.0.0.1:' + source.address().port + '/fixture.mp4' }],
  });
  const child = spawnDownloadToFile(runtime, 'https://m.tiktok.com/v/123.html',
    'mp4', join(dir, 'media.%(ext)s'), metadata, true);
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdout.resume();
  const [exit] = await once(child, 'close');
  assert.equal(exit, 0, stderr);
  assert.deepEqual(offsets, [0, 16384, 32768, 49152]);
  assert.deepEqual(readFileSync(join(dir, 'media.mp4')), data);
});

test('mobile TikTok preview retries a timeout with the same post ID and respects access errors', async () => {
  const retry = await post('/api/resolve', { url: 'https://m.tiktok.com/v/123.html?source=android' });
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).title, 'Recovered');
  const blocked = await post('/api/resolve', { url: 'https://m.tiktok.com/v/456.html' });
  assert.equal(blocked.status, 422);
  assert.equal((await blocked.json()).code, 'IP_BLOCKED');
});

test('TikTok retries reuse the preview but each file ticket is single-use', async () => {
  const url = 'https://m.tiktok.com/v/789.html';
  const { source } = await (await post('/api/resolve', { url, prepare: true })).json();
  assert.ok(source);
  for (let i = 0; i < 2; i++) {
    const response = await post('/api/download', { url, prepare: true, source, format: 'mp4' });
    const event = JSON.parse((await response.text()).trim().split('\n').at(-1));
    assert.equal(event.stage, 'ready');
    const file = await post('/api/prepared', { ticket: event.ticket });
    assert.equal((await file.arrayBuffer()).byteLength, 20000);
    assert.equal((await post('/api/prepared', { ticket: event.ticket })).status, 410);
  }
});

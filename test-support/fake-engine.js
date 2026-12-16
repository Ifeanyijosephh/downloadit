#!/usr/bin/env node
/**
 * test-support/fake-engine.js — an executable yt-dlp stand-in (§10).
 *
 * Reads its URL from argv and switches behaviour on substrings in that URL, so
 * the engine-driven tests can exercise every path without a real engine:
 *
 *   --version            -> prints a version (health)
 *   --dump-json          -> resolve; URL may include private/restricted/slow
 *   -o -                 -> download; URL may include hang/empty/midfail
 *
 * `hang` writes a marker file on SIGTERM so the disconnect test can assert the
 * engine was actually killed. (ESM, because package.json sets "type":"module".)
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
const url = args.find((a) => /^https?:\/\//.test(a)) || '';
const isResolve = args.includes('--dump-json');
const marker = process.env.FAKE_MARKER;
const oIdx = args.indexOf('-o');
const outArg = oIdx >= 0 ? args[oIdx + 1].replace('%(ext)s', args.includes('-x') ? 'mp3' : 'mp4') : '-';
const toFile = !!outArg && outArg !== '-';

function main() {
  if (args.includes('--version')) {
    console.log('2026.10.06 (fake-engine)');
    process.exit(0);
  }

  if (isResolve) {
    if (url === 'https://m.tiktok.com/v/123.html') {
      console.error('ERROR: Connection timed out');
      process.exit(1);
    }
    if (url === 'https://m.tiktok.com/v/456.html') {
      console.error('ERROR: Your IP address is blocked from accessing this post');
      process.exit(1);
    }
    if (url.includes('private')) {
      console.error('ERROR: [youtube] This video is private');
      process.exit(1);
    }
    if (url.includes('restricted')) {
      console.error('ERROR: This video is age-restricted');
      process.exit(1);
    }
    if (url.includes('slow')) {
      // Outlive the resolve timeout; the server must kill us and return 504.
      setTimeout(() => process.exit(0), 60_000);
      return;
    }
    const meta = {
      ...(url.includes('tiktok.com/v/789') ? { formats: [{ format_id: 'fixture' }] } : {}),
      title: url === 'https://www.tiktok.com/share/video/123' ? 'Recovered' : 'Fake <Video> "Title"',
      uploader: 'Fake Author',
      duration: 120,
      view_count: 12540,
      like_count: 87,
      comment_count: 0,
      width: 1280,
      height: 720,
      thumbnail: 'https://i.ytimg.com/vi/fake/hq.jpg',
    };
    console.log(JSON.stringify(meta));
    process.exit(0);
  }

  // This fixture is downloadable only from the resolved metadata.
  if (url.includes('tiktok.com/v/789')) process.exit(1);
  if (args.includes('--load-info-json')) {
    const info = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (info.formats[0].format_id !== 'fixture') process.exit(1);
  }
  /* download (-o -) */
  if (url.includes('hang') || url.includes('disconnect')) {
    process.on('SIGTERM', () => {
      if (marker) {
        try {
          fs.writeFileSync(marker, `killed ${Date.now()}`);
        } catch {}
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 60_000); // stay alive until killed
    return;
  }

  if (url.includes('empty')) {
    process.exit(0); // success exit but zero bytes -> 502 EMPTY_RESPONSE
  }

  if (url.includes('midfail')) {
    // Die after (or without) producing data -> engine error the server reports.
    if (toFile) {
      try { fs.writeFileSync(outArg, Buffer.alloc(4096, 1)); } catch {}
      setTimeout(() => process.exit(1), 100);
    } else {
      process.stdout.write(Buffer.alloc(4096, 1), () => {
        setTimeout(() => process.exit(1), 100);
      });
    }
    return;
  }

  /* success: a deterministic 20000-byte payload (to file or stdout) */
  const chunk = Buffer.alloc(1000);
  for (let i = 0; i < chunk.length; i++) chunk[i] = i % 256;
  if (toFile) {
    const buf = Buffer.concat(Array.from({ length: 20 }, () => chunk));
    try { fs.writeFileSync(outArg, buf); } catch {}
    process.exit(0);
  }
  for (let k = 0; k < 20; k++) process.stdout.write(chunk);
  process.exit(0);
}

main();

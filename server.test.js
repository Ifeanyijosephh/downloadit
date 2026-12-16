/**
 * server.test.js — validation, rate limit, Range parser, sanitising, classify,
 * plus live HTTP against the exported handler (engine absent).
 * Run via `node --test server.test.js`.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import {
  PLATFORMS, validateUrl, sanitizeFilename, createRateLimiter, parseRange,
  MIME, classifyResolveError, handler, createApp, loadConfig,
} from './server.js';

/* ------------------------------------------------------------------ pure */

test('PLATFORMS has exactly the ten supported networks', () => {
  assert.equal(PLATFORMS.length, 10);
});

test('validateUrl accepts allowlisted hosts incl. subdomains', () => {
  assert.equal(validateUrl('https://www.youtube.com/watch?v=1').ok, true);
  assert.equal(validateUrl('https://youtu.be/abc').ok, true);
  assert.equal(validateUrl('https://m.facebook.com/x').ok, true);
  assert.equal(validateUrl('https://vm.tiktok.com/x').ok, true);
});

test('TikTok mobile post links drop sharing identifiers and retain the post ID', () => {
  const base = 'https://m.tiktok.com/v/7717212355855256854.html';
  assert.equal(validateUrl(base + '?user_id=123&share_item_id=456#section').url, base);
  const short = 'https://vm.tiktok.com/example/?a=1';
  assert.equal(validateUrl(short).url, short);
});

test('validateUrl rejects bad protocol, credentials, foreign hosts', () => {
  assert.equal(validateUrl('ftp://youtube.com/x').code, 'INVALID_URL');
  assert.equal(validateUrl('not a url').code, 'INVALID_URL');
  assert.equal(validateUrl('https://user:pass@youtube.com/x').code, 'INVALID_URL');
  assert.equal(validateUrl('https://example.com/x').code, 'UNSUPPORTED');
});

test('sanitizeFilename strips control and hostile chars', () => {
  assert.equal(sanitizeFilename('a/b\\c:d*e?f"g<h>i|j'), 'abcdefghij');
  assert.equal(sanitizeFilename('   '), 'download');
  assert.equal(sanitizeFilename('ok name'), 'ok name');
});

test('parseRange handles a-b, a-, -n, and rejects junk', () => {
  assert.deepEqual(parseRange('bytes=100-199', 1000), { ok: true, start: 100, end: 199 });
  assert.deepEqual(parseRange('bytes=100-', 1000), { ok: true, start: 100, end: 999 });
  assert.deepEqual(parseRange('bytes=-100', 1000), { ok: true, start: 900, end: 999 });
  assert.equal(parseRange('bytes=1000-2000', 1000).ok, false);
  assert.equal(parseRange('nonsense', 1000).ok, false);
});

test('rate limiter allows up to limit then 429 with retryAfter, store stays bounded', () => {
  const rl = createRateLimiter({ limit: 2, windowMs: 60000 });
  assert.equal(rl.hit('ip').allowed, true);
  assert.equal(rl.hit('ip').allowed, true);
  const third = rl.hit('ip');
  assert.equal(third.allowed, false);
  assert.ok(third.retryAfterSeconds >= 1);
  assert.ok(rl.size() <= 20000);
});

test('classifyResolveError maps engine output to codes + statuses', () => {
  assert.equal(classifyResolveError('This video is private').http, 422);
  assert.equal(classifyResolveError('ERROR: age-restricted').code, 'RESTRICTED');
  assert.equal(classifyResolveError('timed out').http, 504);
  assert.equal(classifyResolveError('Video unavailable').http, 422);
  assert.equal(classifyResolveError('some random failure').http, 500);
});

test('MIME includes woff2, webp, ico, mp4, webm, mjs', () => {
  for (const k of ['.woff2', '.webp', '.ico', '.mp4', '.webm', '.mjs']) assert.ok(MIME[k], k);
  assert.equal(MIME['.svg'], 'image/svg+xml');
});

/* ------------------------------------------------------------- live HTTP */

let server;
let base;
before(async () => {
  server = createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
});

test('GET /api/health reports a consistent engine status without hanging', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  // Environment-agnostic: engine may or may not be installed, but the report
  // must be internally consistent (version present iff engine detected).
  assert.equal(typeof j.engine, 'boolean');
  if (j.engine) assert.equal(typeof j.engineVersion, 'string');
  else assert.equal(j.engineVersion, null);
});

test('POST /api/resolve foreign host -> 400 INVALID_URL, no stack trace', async () => {
  const res = await fetch(`${base}/api/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com/x' }),
  });
  assert.equal(res.status, 400);
  const body = await res.text();
  assert.ok(body.includes('INVALID_URL'));
  assert.ok(!/at .*\(/.test(body), 'no stack trace');
});

test('POST /api/resolve wrong content-type -> 415', async () => {
  const res = await fetch(`${base}/api/resolve`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
  assert.equal(res.status, 415);
});

test('GET on /api/resolve -> 405 with Allow', async () => {
  const res = await fetch(`${base}/api/resolve`);
  assert.equal(res.status, 405);
  assert.ok(res.headers.get('allow'));
});

test('static mp4: 200 video/mp4 + CSP; Range -> 206 exactly the requested bytes', async () => {
  const full = await fetch(`${base}/assets/hero-background.mp4`);
  assert.equal(full.status, 200);
  assert.match(full.headers.get('content-type'), /video\/mp4/);
  assert.ok(full.headers.get('content-security-policy'), 'CSP on static');
  await full.arrayBuffer();

  const r = await fetch(`${base}/assets/hero-background.mp4`, { headers: { range: 'bytes=100-199' } });
  assert.equal(r.status, 206);
  const buf = await r.arrayBuffer();
  assert.equal(buf.byteLength, 100);
});

test('HEAD matches GET Content-Length for the mp4', async () => {
  const head = await fetch(`${base}/assets/hero-background.mp4`, { method: 'HEAD' });
  const get = await fetch(`${base}/assets/hero-background.mp4`);
  const gb = await get.arrayBuffer();
  assert.equal(head.headers.get('content-length'), String(gb.byteLength));
});

test('index.html served with CSP and no-cache', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.ok(res.headers.get('content-security-policy'));
  assert.match(res.headers.get('cache-control'), /no-cache/);
  await res.text();
});

test('PWA manifest, launcher icons and root service worker are served', async () => {
  const page = await (await fetch(base)).text();
  assert.match(page, /rel="manifest" href="\/manifest.webmanifest"/);
  const response = await fetch(base + '/manifest.webmanifest');
  assert.match(response.headers.get('content-type'), /application\/manifest\+json/);
  const manifest = await response.json();
  assert.equal(manifest.name, 'Downloadit');
  assert.equal(manifest.short_name, manifest.name);
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  for (const size of [192, 512]) {
    const icon = manifest.icons.find(item => item.sizes === size + 'x' + size);
    const png = await fetch(base + icon.src);
    assert.equal(png.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await png.arrayBuffer());
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
  const worker = await fetch(base + '/sw.js');
  assert.match(worker.headers.get('content-type'), /javascript/);
  assert.equal(worker.headers.get('cache-control'), 'no-cache');
});

const paths = ['/', '/twitter-video-downloader', '/tiktok-video-downloader',
  '/instagram-reels-downloader', '/facebook-video-downloader'];

async function seoServer(t, env) {
  const app = createServer(createApp(loadConfig(env)));
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  return 'http://127.0.0.1:' + app.address().port;
}

test('pages render unique metadata, navigation and one shared downloader before JS', async t => {
  const host = await seoServer(t, { SITE_URL: 'https://example.org/', GOOGLE_SITE_VERIFICATION: '  abc123  ' });
  const titles = new Set(), descriptions = new Set(), headings = new Set(), instructions = new Set();
  for (const path of paths) {
    const res = await fetch(host + path + '?utm_source=test');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.doesNotMatch(html, /{{|<body hidden/);
    const head = html.split('</head>')[0];
    const title = head.match(/<title>(.+?)<\/title>/)[1];
    const description = head.match(/name="description" content="([^"]+)"/)[1];
    titles.add(title);
    descriptions.add(description);
    headings.add(html.match(/<h1[^>]*>(.+?)<\/h1>/)[1]);
    assert.equal(html.match(/<h1\b/g).length, 1);
    assert.equal(head.match(/name="google-site-verification" content="abc123"/g).length, 1);
    assert.ok(head.includes('rel="canonical" href="https://example.org' + path + '"'));
    assert.ok(head.includes('property="og:url" content="https://example.org' + path + '"'));
    for (const prefix of ['og:', 'twitter:']) {
      for (const [key, value] of Object.entries({ title, description, image: 'https://example.org/assets/og-cover.png' })) {
        assert.ok(head.includes('"' + prefix + key + '" content="' + value + '"'));
      }
    }
    assert.match(head, /name="twitter:card" content="summary_large_image"/);
    assert.equal(html.match(/id="urlForm"/g).length, 1);
    assert.equal(html.match(/src="\/app.js"/g).length, 1);
    const steps = html.match(/<ol class="steps">([\s\S]+?)<\/ol>/)[1];
    assert.equal(steps.match(/<li /g).length, 3);
    instructions.add(steps);
    for (const link of paths) assert.ok(html.split('<footer')[1].includes('href="' + link + '"'));
    for (const img of html.match(/<img\b[^>]*>/g)) assert.match(img, / alt="[^"]*"/);
    for (const p of PLATFORMS) assert.ok(html.includes('src="' + p.icon + '"'));
    if (path !== '/') {
      assert.doesNotMatch(head, /FAQPage/);
      const redirect = await fetch(host + path + '/', { redirect: 'manual' });
      assert.equal(redirect.status, 301);
      assert.equal(redirect.headers.get('location'), path);
    }
  }
  for (const unique of [titles, descriptions, headings, instructions]) assert.equal(unique.size, paths.length);
});

test('Google token is optional and escaped, and verification files stay unchanged', async t => {
  const host = await seoServer(t, {});
  const html = await (await fetch(host)).text();
  assert.doesNotMatch(html, /google-site-verification/);
  assert.match(html, /rel="canonical" href="https:\/\/downloadit-production.up.railway.app\/"/);
  const other = await seoServer(t, { GOOGLE_SITE_VERIFICATION: 'abc"><script>alert(1)</script>' });
  assert.match(await (await fetch(other)).text(), /abc&quot;&gt;&lt;script&gt;/);
  for (const alias of ['/index.html', '/%69ndex.html']) {
    const res = await fetch(host + alias, { redirect: 'manual' });
    assert.equal(res.headers.get('location'), '/');
  }
  const { readdirSync, readFileSync } = await import('node:fs');
  for (const file of readdirSync('public').filter(f => /^google\w+\.html$/.test(f))) {
    const res = await fetch(host + '/' + file, { redirect: 'manual' });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), readFileSync('public/' + file, 'utf8'));
  }
  assert.equal((await fetch(host + '/googleunknown.html')).status, 404);
});

test('homepage JSON-LD matches visible FAQ and application URL', async t => {
  const host = await seoServer(t, { SITE_URL: 'https://example.org' });
  const html = await (await fetch(host)).text();
  const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)[1]);
  assert.equal(schema['@context'], 'https://schema.org');
  const [app, faq] = schema['@graph'];
  assert.equal(app['@type'], 'WebApplication');
  assert.equal(app.url, 'https://example.org/');
  assert.equal(faq['@type'], 'FAQPage');
  assert.equal(faq.mainEntity.length, html.match(/<summary>/g).length);
  for (const question of faq.mainEntity) {
    assert.equal(question['@type'], 'Question');
    assert.equal(question.acceptedAnswer['@type'], 'Answer');
    assert.ok(html.includes('<summary>' + question.name + '</summary><p>' + question.acceptedAnswer.text + '</p>'));
  }
});

test('robots and sitemap use only the configured origin and canonical paths', async t => {
  const host = await seoServer(t, { SITE_URL: 'https://example.org/' });
  const robots = await fetch(host + '/robots.txt');
  assert.match(robots.headers.get('content-type'), /^text\/plain/);
  assert.equal(await robots.text(), 'User-agent: *\nAllow: /\nSitemap: https://example.org/sitemap.xml\n');
  const sitemap = await fetch(host + '/sitemap.xml');
  assert.match(sitemap.headers.get('content-type'), /^application\/xml/);
  const xml = await sitemap.text();
  assert.deepEqual([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]), paths.map(p => 'https://example.org' + p));
  assert.equal(xml.match(/<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/g).length, paths.length);
  assert.equal(xml.match(/<priority>(1\.0|0\.8)<\/priority>/g).length, paths.length);
  for (const invalid of ['ftp://test.com', 'https://user:pwd@example.org', 'https://example.org/path']) {
    assert.throws(() => loadConfig({ SITE_URL: invalid }));
  }
});

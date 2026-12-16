# DownloadIt — save any public video · Built by Ifeco Digitals

DownloadIt is built and powered by **Ifeco Digitals**. It turns a public video URL
into a downloadable MP4 or MP3 file. The server prepares each file in a temporary directory
and removes it after transfer, cancellation or failure.

- **Frontend:** vanilla HTML/CSS/ESM, self-hosted Poppins, light + dark themes.
- **Backend:** Node.js ≥ 20 with Express 4 + zod request validation and an
  in-process job queue (BullMQ-shaped status surface; Redis-free in this build).
- **Engine:** shells out to `yt-dlp` (or a compatible binary) and `ffmpeg`. With no
  engine installed the app degrades gracefully to `503 ENGINE_UNAVAILABLE`.

## Run

```bash
npm install
python3 -m venv tmp/engine
tmp/engine/bin/python -m pip install -U 'yt-dlp[default,curl-cffi]'
npm start                   # http://localhost:3000
```

Use Node 22.24 or newer with FFmpeg and FFprobe on PATH. To update the
project engine, repeat the pip command and restart the server. Check
`/api/health` for the version in use. The virtual environment is ignored by
Git. The server explicitly selects Node as the JavaScript runtime and ignores
personal yt-dlp configuration. The default extras include EJS.

Regenerate the bundled assets (all produced in-repo, no stock, no CDN):

```bash
npm run assets:fonts        # Poppins woff2 from @fontsource (OFL-1.1)
npm run assets:video        # raymarched CGI hero loop -> H.264 (<= 2 MB)
npm run assets:icons        # 14 software-rendered 3D icons (@1x + @2x)
node tools/make-brand-assets.mjs   # favicons + og-cover
```

## Search Console and page metadata

For local development, put the following in `.env` beside `server.js`. Supply only
the content value of the Google HTML tag. The server reads the file at startup
and keeps any values already supplied by the environment. Restart after changes.

```dotenv
SITE_URL=https://downloadit-production.up.railway.app
GOOGLE_SITE_VERIFICATION=
```

On Railway, set the same names in the downloadit service under Variables and
deploy the changes. The site URL defaults to the Railway origin above. Use an
absolute origin without a path, query string or credentials. An empty token
omits the verification meta tag from all pages.

1. Choose the URL-prefix property matching `SITE_URL` in Google Search Console.
2. For HTML tag verification, check the token in View Page Source and click
   Verify. For HTML file verification, place Google's original file unchanged
   at `public/googleTOKEN.html` and deploy. Its public address must be
   `https://your-host/googleTOKEN.html`, with no `/public/` prefix or redirect.
   Keep your chosen verification method in place after verification.
3. In Sitemaps submit `sitemap.xml`. Check the homepage and landing pages
   with URL Inspection after publishing.

The single page template is `public/index.html`. Express renders it at startup,
so run the Node server instead of opening that file directly. The page list
in `server/src/pages.ts` also drives the footer and sitemap. Update the affected
`updated` dates when page content changes significantly. The homepage FAQ
and its structured data use the same questions and answers.

## Configuration (environment variables)

| Var | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Bind address |
| `PUBLIC_DIR` | `public` | Static root |
| `TRUST_PROXY` | `0` | Trust `X-Forwarded-For` + send HSTS |
| `YT_DLP_PATH` | auto | Explicit executable path. Auto discovery tries `tmp/engine/bin/yt-dlp`, `yt-dlp`, then `python3 -m yt_dlp` |
| `FFMPEG_PATH` | auto | Without it MP3 is unavailable (`503 FFMPEG_REQUIRED`) |
| `RESOLVE_TIMEOUT_MS` | `45000` | Resolve watchdog |
| `TIKTOK_RESOLVE_TIMEOUT_MS` | `75000` | TikTok metadata deadline. An explicit `RESOLVE_TIMEOUT_MS` also applies unless this override is set. |
| `DOWNLOAD_TIMEOUT_MS` | `300000` | Download total watchdog |
| `DOWNLOAD_IDLE_TIMEOUT_MS` | `75000` | Idle limit while transferring the finished file |
| `MAX_BODY_BYTES` | `16384` | JSON body cap -> `413` |
| `RATE_LIMIT_RESOLVE` | `20` | per-IP resolves / minute |
| `RATE_LIMIT_DOWNLOAD` | `10` | per-IP downloads / minute |
| `APP_VERSION` | `2.0.0` | Reported by `/api/health` |

Numeric values must be plain digits (`4_000` parses to `NaN`).

## Download progress

The browser requests metadata with `prepare: true` and immediately starts one
MP4 preparation for a non-live result. Metadata stays server-side for up to
60 seconds and is reused once for most platforms. TikTok keeps the preview
metadata for up to five minutes so a retry or audio selection can reuse it
without another page fetch. Selecting audio cancels the video preparation.
The browser sends `prepare: true` to `POST /api/download` for newline-delimited
JSON events. Byte counts combine video and audio tracks. When total size is
unknown or FFmpeg is working, the bar is indeterminate.

The ready event returns a single-use ticket for `POST /api/prepared`. The
browser counts the actual response bytes separately. Unclaimed files expire
after two minutes, with at most eight retained per server process. The API
still returns a file directly for clients that omit `prepare`. Background
preparation uses server bandwidth and counts against the download rate limit.

A TikTok preview can retry once on network failure within its deadline.
For mobile post links, the retry uses the standard share URL with the same
post ID. Access restrictions and login requirements are not retried.

TikTok transfers use a 25-second socket timeout and up to six retries within
the same overall download deadline. yt-dlp resumes partial files when the
media server supports range requests. Cancellation deletes the partial file.

## Tests

```bash
npm test            # node --test: server, engine e2e, frontend, theme
npm run typecheck   # tsc --noEmit
npm run lint:assets # SVG icon locations, budgets, referenced paths resolve
npm run check       # all of the above + node --check + git diff --check
```

`test-support/fake-engine.js` is an executable yt-dlp stand-in that simulates
success, slow, fail, private, empty, midfail and hang so the engine flows are
deterministic without network access. A separate test serves a synthetic
one-second clip on loopback, runs the real engine and verifies both formats with
FFprobe. It skips when the media tools are unavailable.

## Known limitations & scaling notes

- No resumable downloads and no server-side queue/retry; each download is one
  engine process. Move to a worker queue + object storage before scaling.
- Per-IP rate limits are in-memory and single-node only.
- No CAPTCHA / anti-bot evasion; platforms may block datacenter IPs.
- MP3 requires `ffmpeg`; without it only MP4 is offered.
- Legal: only download content you have the rights to save. Platform Terms of
  Service apply; DownloadIt does not circumvent DRM or private media.

## Credits

Poppins © the Indian Type Foundry (SIL OFL 1.1). The hero video and 3D icons are
original renders generated in this repository; see `public/assets/CREDITS.md`.
© Ifeco Digitals 2026 — MIT.

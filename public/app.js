/**
 * public/app.js — DOM wiring only. All logic lives in downloader.js / theme.js.
 *
 * Guarantees (§4): every fetch is wrapped in try/catch/finally that clears all
 * pending UI; watchdogs abort and reset; cancel is first-class; success is never
 * false; a stale run token makes aborted responses inert.
 * Built and powered by Ifeco Digitals.
 */
import { INITIAL, reduce, createRunGuard, apiResolve, apiDownload, apiPrepare, discardPrepared } from './downloader.js';
const $ = (s) => document.querySelector(s);

/* ------------------------------------------------------------------ theme -- */
// Dark theme is fixed (no toggle). theme-boot.js set it before first paint;
// re-assert here so nothing can flip it.
document.documentElement.dataset.theme = 'dark';
document.documentElement.style.colorScheme = 'dark';

/* ---------------------------------------------------------- hero + motion -- */
(function initHeroAndMotion() {
  // Floating, faded social icons in the hero background (replaces the video).
  const floatWrap = document.getElementById('heroFloat');
  if (floatWrap) {
    const brands = document.querySelectorAll('.platforms img');
    const spots = [[6, 12, 72], [78, 8, 60], [16, 68, 54], [86, 64, 68], [40, 18, 48], [62, 80, 58],
      [28, 42, 44], [92, 36, 50], [8, 88, 46], [70, 46, 40], [50, 62, 52], [22, 16, 42]];
    brands.forEach((brand, i) => {
      const s = spots[i % spots.length];
      const img = document.createElement('img');
      img.src = brand.src;
      img.alt = '';
      img.setAttribute('aria-hidden', 'true');
      img.referrerPolicy = 'no-referrer';
      img.decoding = 'async';
      img.className = 'hero-float-icon';
      img.style.left = s[0] + '%';
      img.style.top = s[1] + '%';
      img.style.width = s[2] + 'px';
      img.style.height = s[2] + 'px';
      img.style.animationDelay = (i * 0.7).toFixed(1) + 's';
      floatWrap.appendChild(img);
    });
  }
  // AOS scroll reveals (respect reduced-motion).
  if (window.AOS && typeof window.AOS.init === 'function') {
    document.querySelectorAll('[data-reveal]').forEach(el => { el.dataset.aos = el.dataset.reveal; });
    window.AOS.init({
      duration: 700,
      easing: 'ease-out-cubic',
      once: true,
      offset: 60,
      disable: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
  } else {
    // Fallback: never leave [data-aos] content invisible if AOS didn't load.
    document.querySelectorAll('[data-aos]').forEach((el) => el.classList.add('aos-animate'));
  }
})();

// Signal readiness after the document's deferred install script has run.
if (document.readyState === 'complete') window.dispatchEvent(new Event('downloadit-ready'));
else window.addEventListener('load', () => window.dispatchEvent(new Event('downloadit-ready')), { once: true });

/* ------------------------------------------------------------------ store -- */
let state = INITIAL;
const guard = createRunGuard();
let resolveCtl = null;
let preparation = null;

function dispatch(event) {
  state = reduce(state, event);
  render();
}

/* ---------------------------------------------------------------- elements -- */
const form = $('#urlForm');
const urlInput = $('#urlInput');
const submitBtn = $('#submitBtn');
const formStatus = $('#formStatus');
const resultCard = $('#resultCard');
const dlStatus = $('#downloadStatus');
const dialog = $('#downloadDialog');
const dialogClose = $('#dialogClose');
const dialogCancel = $('#dialogCancel');
const progressFill = $('#progressFill');
const progressText = $('#progressText');

/* --------------------------------------------------------- friendly errors -- */
// Turn any failure into a patient, human message + a clear "try again" nudge.
// Raw server codes/hints are never shown to the user.
function friendlyMessage(error) {
  const code = error && error.code;
  const specific = {
    TIMEOUT: 'The platform took too long to respond. Please try again.',
    STALL: 'The file transfer stalled. Check your connection and retry.',
    NETWORK: 'The server could not reach this platform. Please try again later.',
    IP_BLOCKED: 'The platform blocked access from this server. Try another public link.',
    STREAM_ABORTED: 'The download was interrupted. Please try again.',
    INVALID_URL: 'Paste a complete public video link from a supported platform.',
    RATE_LIMITED: 'Too many requests. Wait a minute and try again.',
    ENGINE_UNAVAILABLE: 'Downloads are temporarily unavailable. Please try again later.',
    LOGIN_REQUIRED: 'This one needs a login, so we can\u2019t fetch it here. Please try a public link.',
    AGE_RESTRICTED: 'This video is age-restricted, so it can\u2019t be downloaded here.',
    PRIVATE_VIDEO: 'That video looks private or was removed. Please try a public link.',
    NOT_FOUND: 'We couldn\u2019t find that video. Double-check the link and try again.',
    URL_BLOCKED: 'That link isn\u2019t allowed. Please use a public video URL.',
    NO_FORMAT: 'This video has no single-file MP4 (common for live streams). Try MP3, or use a regular non-live video.',
    FFMPEG_REQUIRED: 'Audio conversion isn\u2019t available on this server right now. Please try MP4 instead.',
    UNSUPPORTED: 'That link isn\u2019t from a supported platform. Please use a public video URL.',
    RESTRICTED: 'This video is private, age-restricted, region-locked or needs a login, so it can\u2019t be downloaded.',
    UNAVAILABLE: 'That video is unavailable \u2014 it may have been removed or made private.',
  };
  if (code === 'TIMEOUT' || code === 'NETWORK') {
    const host = urlInput.value.toLowerCase().split('/')[2] || '';
    const name = host.includes('tiktok') ? 'TikTok' : /youtube|youtu\.be/.test(host) ? 'YouTube' : '';
    if (name) return `The server couldn’t reach ${name} in time. Retry or try another public link.`;
  }
  if (specific[code]) return specific[code];
  return 'Hang tight \u2014 the platform seems busy or the connection dropped. Please give it a moment and try again.';
}

/* ----------------------------------------------------------------- render -- */
const player = $('#resVideo');
const thumb = $('#resThumb');
const previewStatus = $('#previewStatus');
let displayedResult;

function resetPreview(message = '') {
  if (player.hasAttribute('src')) {
    player.pause();
    player.removeAttribute('src');
    player.load();
  }
  player.hidden = true;
  player.removeAttribute('poster');
  thumb.hidden = !thumb.hasAttribute('src');
  previewStatus.textContent = message;
  previewStatus.hidden = !message;
  previewStatus.parentElement.hidden = thumb.hidden && !message;
}

player.addEventListener('error', () => {
  if (player.hasAttribute('src')) resetPreview('Preview unavailable');
});
thumb.addEventListener('error', () => {
  thumb.removeAttribute('src');
  thumb.hidden = true;
  if (player.hidden && previewStatus.hidden) previewStatus.parentElement.hidden = true;
});

function showResult(result) {
  displayedResult = result;
  thumb.alt = result.title ? 'Preview of ' + result.title : 'Video preview';
  $('#resTitle').textContent = result.title || 'Untitled';
  $('#resAuthor').textContent = result.author || '';
  const details = [];
  if (result.width && result.height) details.push(result.width + ' × ' + result.height);
  if (result.live) details.push('Live');
  else if (result.duration > 0) {
    const seconds = Math.round(result.duration);
    details.push(Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
  }
  $('#resMeta').textContent = details.join(' · ');
  const stats = $('#resStats');
  stats.replaceChildren();
  for (const [key, label] of Object.entries({ views: 'Views', likes: 'Likes', comments: 'Comments', shares: 'Shares' })) {
    const count = result[key];
    if (!Number.isSafeInteger(count) || count < 0) continue;
    const item = document.createElement('li');
    const value = document.createElement('strong');
    value.textContent = count.toLocaleString();
    item.append(value, ' ' + label);
    stats.append(item);
  }
  $('#btnMp3').hidden = !result.formats?.includes('mp3');
  if (result.thumbnail?.startsWith('https://')) thumb.src = result.thumbnail;
  else thumb.removeAttribute('src');
  resetPreview(result.live ? '' : 'Preparing preview…');
}

function render() {
  // §4.9: submit disabled unless a non-empty URL and nothing in flight.
  submitBtn.disabled = state.busy || urlInput.value.trim().length === 0;
  formStatus.textContent = state.message;
  formStatus.dataset.kind = state.status === 'error' ? 'error' : state.status === 'cancelled' ? 'cancel' : state.status === 'ready' ? 'success' : 'info';

  document.querySelectorAll('[data-spinner]').forEach((el) => {
    el.hidden = !state.busy;
  });

  // Result card.
  if (state.result) {
    resultCard.hidden = false;
    if (state.result !== displayedResult) showResult(state.result);
  } else {
    displayedResult = null;
    resultCard.hidden = true;
  }

  // Error line — always a calm, patient, human message (never raw server codes).
  const errLine = $('#errorLine');
  if (state.status === 'error' && state.error) {
    errLine.hidden = false;
    errLine.textContent = friendlyMessage(state.error);
    $('#retryBtn').hidden = false;
  } else {
    errLine.hidden = true;
    $('#retryBtn').hidden = true;
  }

}

/* ---------------------------------------------------------------- submit -- */
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = urlInput.value.trim();
  if (!url || state.busy) return;
  releasePreparation();
  if (resolveCtl) resolveCtl.abort();

  const run = guard.next();
  dispatch({ type: 'SUBMIT' });
  resolveCtl = new AbortController();
  const ctl = resolveCtl;

  const slow = setTimeout(() => {
    if (!guard.isStale(run)) formStatus.textContent = 'Still waiting for video details from the platform…';
  }, 8000);
  // Leave transport time beyond the server's default resolve deadlines.
  const tiktok = /^https?:\/\/(?:[\w-]+\.)*tiktok\.com(?:[/:?#]|$)/i.test(url);
  const watchdog = setTimeout(() => ctl.abort(), tiktok ? 80000 : 50000);

  try {
    const payload = await apiResolve(url, { signal: ctl.signal });
    if (guard.isStale(run)) return;
    dispatch({ type: 'RESOLVE_OK', payload });
    if (!payload.live) prepare('mp4', payload.source);
    resultCard.scrollIntoView({ block: 'nearest' });
  } catch (err) {
    if (guard.isStale(run)) return;
    if (err && err.name === 'AbortError') {
      dispatch({ type: 'RESOLVE_FAIL', error: { code: 'TIMEOUT', hint: 'That took too long. Try again.' } });
    } else {
      dispatch({ type: 'RESOLVE_FAIL', error: { code: err.code || 'ERROR', hint: err.message || 'Something went wrong.' } });
    }
  } finally {
    clearTimeout(slow);
    clearTimeout(watchdog);
    if (resolveCtl === ctl) resolveCtl = null;
  }
});

function onUrlChange() {
  releasePreparation();
  if (resolveCtl) {
    guard.next();
    resolveCtl.abort();
  }
  dispatch({ type: 'RESET' });
}
urlInput.addEventListener('input', onUrlChange);

// Paste button: read the clipboard into the input, with honest fallbacks.
const pasteBtn = $('#pasteBtn');
if (pasteBtn) {
  const say = (msg, kind) => { formStatus.textContent = msg; formStatus.dataset.kind = kind || 'info'; };
  pasteBtn.addEventListener('click', async () => {
    // Clipboard API needs a secure context (HTTPS or localhost) + permission.
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      say('Your browser blocks auto-paste here \u2014 tap the field and press Ctrl/Cmd + V.', 'info');
      urlInput.focus();
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        urlInput.value = text.trim();
        onUrlChange();
        say('Link pasted \u2014 hit Get video.', 'success');
      } else {
        say('Your clipboard is empty.', 'info');
      }
      urlInput.focus();
    } catch {
      say('Clipboard permission was blocked \u2014 tap the field and press Ctrl/Cmd + V.', 'info');
      urlInput.focus();
    }
  });
}

$('#retryBtn').addEventListener('click', () => {
  dispatch({ type: 'RESET' });
  form.requestSubmit();
});

/* --------------------------------------------------------------- download -- */
const track = progressFill.parentElement;
const title = $('#dialogTitle');
const bytes = value => value < 1048576
  ? Math.floor(value / 1024) + ' KB' : (value / 1048576).toFixed(1) + ' MB';

function showProgress({ stage, received = 0, total }, format) {
  if (stage === 'fetching' && total && received === total) stage = 'processing';
  const transferring = stage === 'transfer';
  const label = transferring ? 'Saving to device' : stage === 'processing'
    ? (format === 'mp3' ? 'Converting audio' : 'Finishing video')
    : (format === 'mp3' ? 'Preparing audio' : 'Preparing video');
  const percent = total && stage !== 'processing' ? Math.min(100, Math.floor(received * 100 / total)) : null;
  clearTimeout(preparation?.slow);
  if (state.result?.platform === 'tiktok' && (stage === 'fetching' || stage === 'starting')) {
    preparation.slow = setTimeout(() => {
      dlStatus.textContent = received ? bytes(received) + ' received · Waiting for TikTok…' : 'Waiting for TikTok…';
    }, 8000);
  }
  title.textContent = label;
  track.setAttribute('aria-label', label);
  track.classList.toggle('indeterminate', percent === null);
  if (percent === null) track.removeAttribute('aria-valuenow');
  else track.setAttribute('aria-valuenow', String(percent));
  progressFill.style.width = percent === null ? '' : percent + '%';
  progressText.textContent = percent === null ? '' : percent + '%';
  dlStatus.textContent = stage === 'processing' ? 'Finalizing file…' : total ? bytes(received) + ' of ' + bytes(total)
    : received ? bytes(received) + ' received' : 'Connecting…';
}

function releasePreparation() {
  const job = preparation;
  preparation = null;
  if (!job) return;
  resetPreview();
  clearTimeout(job.timeout);
  clearTimeout(job.slow);
  job.ctl.abort();
  if (job.ticket) discardPrepared(job.ticket);
}
window.addEventListener('pagehide', () => {
  if (dialog.open) cancelDownload();
  else releasePreparation();
});

function prepare(format, source = state.result?.platform === 'tiktok' ? state.result.source : undefined) {
  releasePreparation();
  const job = {
    format, ctl: new AbortController(), update: { stage: 'starting' },
    claimed: false, ticket: null,
  };
  preparation = job;
  job.timeout = setTimeout(() => job.ctl.abort(), 310000);
  job.promise = apiPrepare({ url: urlInput.value.trim(), format, source }, {
    signal: job.ctl.signal,
    onUpdate(update) {
      job.update = update;
      if (job.claimed && preparation === job) showProgress(update, format);
    },
  }).then(({ ticket, size }) => {
    if (preparation !== job) return discardPrepared(ticket);
    job.ticket = ticket;
    job.size = size;
    if (format === 'mp4' && !job.claimed) {
      previewStatus.parentElement.hidden = false;
      previewStatus.hidden = thumb.hidden = true;
      if (thumb.naturalWidth) player.poster = thumb.src;
      player.hidden = false;
      player.src = '/api/preview?ticket=' + encodeURIComponent(ticket);
    }
  }).catch(error => {
    job.error = error;
    if (preparation === job && !job.claimed) resetPreview('Preview unavailable');
  }).finally(() => clearTimeout(job.timeout));
  return job;
}

async function startDownload(format) {
  if (state.busy || !state.result) return;
  const run = guard.next();
  resetPreview();
  dispatch({ type: 'DOWNLOAD_START' });
  dialog.showModal();
  dialogCancel.focus();
  let job = preparation;
  if (!job || job.format !== format || job.error) job = prepare(format);
  try {
    let blob;
    for (;;) {
      job.claimed = true;
      showProgress(job.update, format);
      await job.promise;
      if (guard.isStale(run)) return;
      if (job.error) throw job.error;
      const ticket = job.ticket;
      job.ticket = null;
      showProgress({ stage: 'transfer', total: job.size }, format);
      const ctl = job.ctl;
      const resetTimer = () => {
        clearTimeout(job.timeout);
        job.timeout = setTimeout(() => ctl.abort(), 75000);
      };
      resetTimer();
      try {
        blob = await apiDownload({ ticket }, {
          signal: ctl.signal,
          onProgress(_, received, total) {
            if (guard.isStale(run)) return;
            resetTimer();
            showProgress({ stage: 'transfer', received, total }, format);
          },
        });
        break;
      } catch (err) {
        if (err.code !== 'EXPIRED' || job.retried || guard.isStale(run)) throw err;
        job = prepare(format);
        job.retried = true;
      }
    }
    if (guard.isStale(run)) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = (state.result.filename || 'download') + '.' + format;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    dispatch({ type: 'DOWNLOAD_OK' });
  } catch (err) {
    if (guard.isStale(run)) return;
    const code = err.name === 'AbortError' ? 'TIMEOUT' : err.code || 'ERROR';
    dispatch({ type: 'DOWNLOAD_FAIL', error: { code } });
  } finally {
    if (!guard.isStale(run)) {
      releasePreparation();
      dialog.close();
    }
  }
}

function cancelDownload() {
  guard.next();
  releasePreparation();
  dispatch({ type: 'CANCEL' });
  dialog.close();
}
$('#btnMp4').addEventListener('click', () => startDownload('mp4'));
$('#btnMp3').addEventListener('click', () => startDownload('mp3'));
dialogCancel.addEventListener('click', cancelDownload);
dialogClose.addEventListener('click', cancelDownload);
dialog.addEventListener('cancel', cancelDownload);
render();

// Keep one accessible list. The second copy fills the gap at the loop boundary.
const platformTrack = $('.platform-track');
const motion = $('#platformMotion');
const repeat = platformTrack.firstElementChild.cloneNode(true);
repeat.setAttribute('aria-hidden', 'true');
repeat.querySelectorAll('a').forEach(link => { link.tabIndex = -1; });
platformTrack.append(repeat);
motion.hidden = false;
platformTrack.classList.add('scrolling');
motion.addEventListener('click', () => {
  const moving = platformTrack.classList.toggle('scrolling');
  motion.textContent = moving ? 'Pause scrolling' : 'Resume scrolling';
});

// Only handle app launches. Leave downloads, API calls and media streams untouched.
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !['/', '/index.html'].includes(url.pathname)) return;

  event.respondWith(fetch(request).catch(() => new Response(
    `<!doctype html>
    <html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Downloadit is offline</title>
    <style>
      body { background: #060a12; color: #eef3fb; text-align: center; margin: 25vh 1rem; font: 1rem system-ui; }
      a { color: #6ba3ff; }
    </style>
    <h1>Downloadit is offline</h1>
    <p>Connect to the internet to download videos or audio.</p>
    <a href="/">Try again</a></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  )));
});

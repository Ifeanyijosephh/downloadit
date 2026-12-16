const installButton = document.querySelector('#installApp');
const installHelp = document.querySelector('#installHelp');
let installPrompt;

if (navigator.standalone) installButton.hidden = true;

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
});

window.addEventListener('appinstalled', () => {
  installPrompt = null;
  installButton.hidden = true;
  installHelp.close();
});

installButton.addEventListener('click', async () => {
  if (installPrompt) {
    // Each browser prompt can only be used once, even after dismissal.
    const pending = installPrompt;
    installPrompt = null;
    try {
      await pending.prompt();
      return;
    } catch {
      // The browser may have withdrawn the offer. Show manual steps below.
    }
  }

  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  document.querySelector('#installSteps').textContent = appleMobile
    ? 'Open this page in Safari. Tap Share, then Add to Home Screen. Turn on Open as Web App if shown, then tap Add.'
    : 'Open your browser menu and choose Install app or Add to Home screen. If neither appears, check whether Downloadit is already installed or open this page in Chrome.';
  installHelp.showModal();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => {
    console.warn('Downloadit service worker registration failed', error);
  });
}

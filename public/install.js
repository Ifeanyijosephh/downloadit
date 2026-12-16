const installButton = document.querySelector('#installApp');
const installHelp = document.querySelector('#installHelp');
const confirmInstall = document.querySelector('#confirmInstall');
const steps = document.querySelector('#installSteps');
const invitation = steps.textContent;
let installPrompt;

if (navigator.standalone || window.matchMedia('(display-mode: standalone)').matches) {
  installButton.hidden = true;
}

function showInstallOffer() {
  if (installButton.hidden || installHelp.open) return;
  steps.textContent = invitation;
  confirmInstall.hidden = false;
  installHelp.showModal();
}

window.addEventListener('downloadit-ready', showInstallOffer, { once: true });
window.addEventListener('pageshow', event => {
  if (event.persisted) showInstallOffer();
});
installButton.addEventListener('click', showInstallOffer);

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  confirmInstall.hidden = false;
});

window.addEventListener('appinstalled', () => {
  installPrompt = null;
  installButton.hidden = true;
  installHelp.close();
});

confirmInstall.addEventListener('click', async () => {
  if (installPrompt) {
    // Each browser prompt can only be used once, even after dismissal.
    const pending = installPrompt;
    installPrompt = null;
    try {
      await pending.prompt();
      installHelp.close();
      return;
    } catch {
      // The browser may have withdrawn the offer. Show manual steps below.
    }
  }

  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  steps.textContent = appleMobile
    ? 'Open this page in Safari. Tap Share, then Add to Home Screen. Turn on Open as Web App if shown, then tap Add.'
    : 'Open your browser menu and choose Install app or Add to Home screen. If neither appears, check whether Downloadit is already installed or open this page in Chrome.';
  confirmInstall.hidden = true;
  installHelp.querySelector('.btn-ghost').focus();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => {
    console.warn('Downloadit service worker registration failed', error);
  });
}

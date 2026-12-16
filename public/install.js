const installButton = document.querySelector('#installApp');
const installHelp = document.querySelector('#installHelp');
const confirmInstall = document.querySelector('#confirmInstall');
let installed = navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
let installPrompt;
let ready = false;
let offered = false;
let installing = false;

function updateOffer() {
  const available = installPrompt || typeof navigator.install === 'function';
  installButton.hidden = installed || installing || !available;
  if (installButton.hidden) {
    installHelp.close();
  } else if (ready && !offered) {
    offered = true;
    installHelp.showModal();
  }
}

window.addEventListener('downloadit-ready', () => {
  ready = true;
  updateOffer();
}, { once: true });

window.addEventListener('pageshow', event => {
  if (event.persisted) {
    offered = false;
    updateOffer();
  }
});

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  updateOffer();
});

function markInstalled() {
  installed = true;
  installPrompt = null;
  updateOffer();
}
window.addEventListener('appinstalled', markInstalled);

async function installApp() {
  if (installButton.hidden) return;
  // Consume the one-use event in the click handler while user activation is valid.
  const pending = installPrompt;
  installPrompt = null;
  offered = true;
  installing = true;
  updateOffer();
  try {
    if (pending) {
      await pending.prompt();
      if ((await pending.userChoice).outcome === 'accepted') markInstalled();
    } else {
      await navigator.install();
      markInstalled();
    }
  } catch (error) {
    if (error.name !== 'AbortError') console.warn('Could not start installation', error);
  } finally {
    installing = false;
    updateOffer();
  }
}

installButton.addEventListener('click', installApp);
confirmInstall.addEventListener('click', installApp);
updateOffer();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => {
    console.warn('Downloadit service worker registration failed', error);
  });
}

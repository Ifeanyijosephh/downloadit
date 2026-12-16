const installButton = document.querySelector('#installApp');
const installHelp = document.querySelector('#installHelp');
const confirmInstall = document.querySelector('#confirmInstall');
const steps = document.querySelector('#installSteps');
const invitation = steps.textContent;
const dismiss = document.querySelector('#dismissInstall');
installButton.hidden = !!navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
let installed = false;
let installPrompt;
let ready = false;
let offered = false;
let installing = false;

function showDialog(message) {
  steps.textContent = message || invitation;
  confirmInstall.hidden = !!message;
  dismiss.textContent = message ? 'Close' : 'Not now';
  if (!installHelp.open) installHelp.showModal();
}

function canInstall() {
  return installPrompt || typeof navigator.install === 'function';
}

function updateOffer() {
  installButton.disabled = installing;
  if (installButton.hidden || installing || installed) {
    installHelp.close();
  } else if (ready && canInstall() && (!offered || (installHelp.open && installPrompt))) {
    offered = true;
    showDialog();
  }
}

// A missing prompt alone does not mean the app is installed.
async function checkInstallation() {
  if (installButton.hidden || !navigator.getInstalledRelatedApps) return;
  try {
    const apps = await navigator.getInstalledRelatedApps();
    if (apps.some(app => app.platform === 'webapp')) markInstalled();
  } catch {
    // Detection is optional. Keep the native install action available.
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
  if (installed) return;
  installPrompt = event;
  updateOffer();
});

function markInstalled() {
  installing = false;
  installed = true;
  installPrompt = null;
  updateOffer();
}
window.addEventListener('appinstalled', markInstalled);

async function installApp() {
  if (installButton.hidden || installing) return;
  if (installed) {
    showDialog('Downloadit is already installed on this device.');
    return;
  }
  if (!canInstall()) {
    showDialog('This browser isn’t offering installation right now. Downloadit may already be installed.');
    return;
  }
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
    if (error.name !== 'AbortError' && !installed) showDialog('Installation is unavailable right now.');
  } finally {
    installing = false;
    updateOffer();
  }
}

installButton.addEventListener('click', installApp);
confirmInstall.addEventListener('click', installApp);
updateOffer();
checkInstallation();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => {
    console.warn('Downloadit service worker registration failed', error);
  });
}

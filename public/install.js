const installButton = document.querySelector('#installApp');
const installHelp = document.querySelector('#installHelp');
const confirmInstall = document.querySelector('#confirmInstall');
const nativeInstall = document.querySelector('#nativeInstall');
const openChrome = document.querySelector('#openChrome');
const steps = document.querySelector('#installSteps');
const invitation = steps.textContent;
const dismiss = document.querySelector('#dismissInstall');
installButton.hidden = !!navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
let installed = false;
let installPrompt;
let ready = false;
let offered = false;
let installing = false;
let retryOffered = false;

function showDialog(message, retry = false) {
  nativeInstall.hidden = openChrome.hidden = true;
  retryOffered = retry;
  steps.textContent = message || invitation;
  confirmInstall.hidden = !!message && !retry;
  confirmInstall.textContent = retry ? 'Install anyway' : 'Install app';
  dismiss.textContent = confirmInstall.hidden ? 'Close' : 'Not now';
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
  if (installHelp.open && confirmInstall.hidden) {
    offered = true;
    showInstallOptions();
  } else {
    updateOffer();
  }
});

function markInstalled() {
  installing = false;
  installed = true;
  installPrompt = null;
  updateOffer();
}
window.addEventListener('appinstalled', markInstalled);

function showInstallOptions() {
  if (canInstall()) {
    showDialog("Make sure you haven't installed already.", true);
    return;
  }
  if (window.isSecureContext === false) {
    showDialog('Downloadit needs a secure HTTPS connection to install.');
    return;
  }
  if ('HTMLInstallElement' in window && window.top === window.self) {
    showDialog(invitation);
    nativeInstall.hidden = false;
    return;
  }
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    showDialog('In Safari, tap Share, then Add to Home Screen and Add.');
  } else if (/Android/.test(ua) && /; wv\)|Instagram|FBAV|FBAN|GSA\//.test(ua)) {
    showDialog('Open Downloadit in Chrome to install it outside this in-app browser.');
    openChrome.href = 'intent://' + window.location.host + '/#Intent;scheme=https;package=com.android.chrome;end';
    openChrome.hidden = false;
  } else if ('onbeforeinstallprompt' in window) {
    // The first tap may precede the browser’s eligibility check.
    showDialog("Make sure you haven't installed already. The install button will appear here when your browser is ready.");
  } else {
    showDialog('This browser does not support direct installation. Open Downloadit in Chrome or Edge.');
  }
}

nativeInstall.addEventListener('installresult', event => {
  if (event.result === 'success') markInstalled();
  else if (event.result === 'aborted') installHelp.close();
  else showDialog('The browser could not install Downloadit.');
});

async function installApp(retry = false) {
  if (installButton.hidden || installing) return;
  if (installed) {
    showDialog('Downloadit is already installed on this device.');
    return;
  }
  if (!canInstall()) {
    showInstallOptions();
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
      await pending.userChoice; // Only appinstalled confirms installation.
    } else {
      await navigator.install();
      markInstalled();
    }
  } catch (error) {
    if (error.name !== 'AbortError' && !installed) {
      if (retry) showDialog('The browser could not install Downloadit.');
      else showInstallOptions();
    }
  } finally {
    installing = false;
    updateOffer();
  }
}

installButton.addEventListener('click', () => installApp());
confirmInstall.addEventListener('click', () => installApp(retryOffered));
updateOffer();
checkInstallation();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => {
    console.warn('Downloadit service worker registration failed', error);
  });
}

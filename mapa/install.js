'use strict';
(() => {
  const installButton = document.getElementById('install-map');
  const installLabel = installButton?.querySelector('[data-t]');
  const installHint = document.getElementById('install-hint');
  const helpDialog = document.getElementById('install-help');
  const helpText = document.getElementById('install-instructions');
  const closeButton = document.getElementById('install-close');
  const languageSelect = document.getElementById('lang');
  if (!installButton || !installLabel || !helpDialog || !helpText || !languageSelect) return;

  const copy = () => messages[languageSelect.value] || messages.ca;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let installEvent = null;
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches ||
    navigator.standalone === true;

  function updateLabel() {
    installLabel.textContent = copy()[ios ? 'installHome' : 'installMap'];
    if (installHint) {
      installHint.hidden = !ios;
      installHint.textContent = ios ? copy().installIosHint : '';
    }
  }
  function showInstructions() {
    const text = copy();
    helpText.textContent = ios ? text.installIos
      : /Android/i.test(navigator.userAgent) ? text.installAndroid
      : text.installBrowser;
    document.getElementById('install-title').textContent = text.installTitle;
    document.getElementById('install-browser-note').textContent = text.installContinue;
    closeButton.textContent = text.installClose;
    if (!helpDialog.open) helpDialog.showModal();
  }

  updateLabel();
  languageSelect.addEventListener('change', updateLabel);
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installEvent = event;
    installButton.hidden = standalone();
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    installButton.hidden = true;
  });
  installButton.addEventListener('click', async () => {
    if (ios || !installEvent) {
      showInstructions();
      return;
    }
    const prompt = installEvent;
    installEvent = null;
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {
      showInstructions();
    }
  });
  closeButton.addEventListener('click', () => helpDialog.close());
  helpDialog.addEventListener('click', event => {
    if (event.target === helpDialog) helpDialog.close();
  });
  // Reveal the control only after its tap handler is ready.
  installButton.hidden = standalone();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('./service-worker.js', {scope: './', updateViaCache: 'none'})
      .catch(error => console.info('Mapa PWA: no s’ha pogut registrar el service worker.', error));
  }
})();

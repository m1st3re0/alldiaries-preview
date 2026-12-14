(() => {
  const button = document.getElementById('install-app');
  const help = document.getElementById('install-help');
  const standalone = window.matchMedia('(display-mode: standalone)');
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(navigator.userAgent);
  const localFile = location.protocol === 'file:';
  let deferredPrompt;
  let installed = false;

  function showInstallOptions() {
    const active = installed || standalone.matches || navigator.standalone;
    if (button) button.hidden = active || !deferredPrompt;
    if (!help) return;

    if (active) {
      help.textContent = 'Дневник установлен.';
    } else if (localFile) {
      help.textContent = 'Для установки откройте веб-версию дневника в браузере.';
    } else if (deferredPrompt) {
      help.textContent = 'После установки дневник можно открывать как приложение.';
    } else if (ios) {
      help.textContent = 'В Safari нажмите «Поделиться» → «На экран „Домой“» → «Добавить». Если появится переключатель «Открыть как веб-приложение», включите его.';
    } else if (android) {
      help.textContent = 'В Chrome откройте меню ⋮ и выберите «Установить приложение» или «Добавить на главный экран».';
    } else {
      help.textContent = 'В Chrome или Edge установка доступна в меню браузера или в адресной строке.';
    }
  }

  window.addEventListener('beforeinstallprompt', event => {
    if (!button) return;
    event.preventDefault();
    deferredPrompt = event;
    showInstallOptions();
  });

  window.addEventListener('appinstalled', () => {
    installed = true;
    deferredPrompt = undefined;
    showInstallOptions();
  });

  standalone.addEventListener?.('change', showInstallOptions);
  button?.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    const prompt = deferredPrompt;
    deferredPrompt = undefined;
    button.disabled = true;

    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === 'accepted') installed = true;
    } catch {
      // The browser menu remains available if the native prompt cannot open.
    } finally {
      button.disabled = false;
      showInstallOptions();
    }
  });

  showInstallOptions();

  if (!localFile && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw-v6.js').catch(() => {
      // The diary remains usable if this browsing mode restricts offline storage.
    });
  }
})();

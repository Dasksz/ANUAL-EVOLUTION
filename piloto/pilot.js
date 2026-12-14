(() => {
  const app = new URL('../', window.location.href);
  if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) {
    window.location.replace(app.href);
    return;
  }

  const install = document.getElementById('install');
  const status = document.getElementById('status');
  const android = document.getElementById('android');
  const ios = document.getElementById('ios');
  const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(navigator.userAgent);
  const guide = isApple ? ios : android;
  let deferred;

  if (isApple || isAndroid) {
    (isApple ? android : ios).hidden = true;
    install.textContent = isApple ? 'Como instalar no iPhone' : 'Instalar Evolução';
    install.hidden = false;
    install.setAttribute('aria-controls', guide.id);
  }

  function show(message) {
    status.textContent = message;
    status.hidden = false;
  }
  function openGuide() {
    guide.open = true;
    guide.querySelector('summary').focus();
    guide.scrollIntoView({ block: 'nearest' });
  }

  window.addEventListener('beforeinstallprompt', event => {
    if (isApple) return;
    event.preventDefault();
    deferred = event;
    install.hidden = false;
  });
  install.addEventListener('click', async () => {
    if (!deferred) {
      openGuide();
      return;
    }
    const request = deferred;
    deferred = null;
    install.disabled = true;
    try {
      await request.prompt();
      if ((await request.userChoice).outcome === 'accepted') {
        install.hidden = true;
        show('Pronto! Procure o ícone do Evolução na tela inicial.');
      } else {
        openGuide();
      }
    } catch {
      openGuide();
    } finally {
      install.disabled = false;
    }
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    install.hidden = true;
    show('Pronto! Abra o Evolução pelo ícone na tela inicial.');
  });
})();

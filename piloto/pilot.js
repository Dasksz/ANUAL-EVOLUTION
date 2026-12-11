(() => {
  const app = new URL('../', window.location.href);
  if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) {
    window.location.replace(app.href);
    return;
  }
  const install = document.getElementById('install');
  const status = document.getElementById('status');
  let deferred;
  const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isApple) document.getElementById('android').open = false;
  if (/Android/i.test(navigator.userAgent)) document.getElementById('ios').open = false;
  function show(message) {
    status.textContent = message;
    status.hidden = false;
  }
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferred = event;
    install.hidden = false;
  });
  install.addEventListener('click', async () => {
    if (!deferred) return;
    const request = deferred;
    deferred = null;
    install.hidden = true;
    try {
      await request.prompt();
      if ((await request.userChoice).outcome === 'accepted') {
        show('Procure o ícone do Evolução na tela inicial.');
      } else {
        show('Você também pode instalar pelo menu do Chrome.');
      }
    } catch {
      show('Use o menu do Chrome para instalar o Evolução.');
    }
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    install.hidden = true;
    show('Evolução instalado. Abra pelo ícone na tela inicial.');
  });
})();

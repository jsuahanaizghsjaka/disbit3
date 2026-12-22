import { createHash } from 'node:crypto';

// Render before loading any blocking styles or scripts. No user-controlled HTML.
export const launchCode = `(function () {
  var box = document.getElementById('tg-launch');
  var message = document.getElementById('tg-launch-message');
  var retry = document.getElementById('tg-launch-retry');
  retry.onclick = function () { location.reload(); };
  function signal() {
    try {
      if (window.Telegram && window.Telegram.WebApp) window.Telegram.WebApp.ready();
      else if (window.TelegramWebviewProxy) window.TelegramWebviewProxy.postEvent('web_app_ready', '{}');
    } catch (_) {}
  }
  signal();
  var timer = setTimeout(function () {
    message.textContent = 'Загрузка задержалась. Проверь интернет и повтори попытку. TG-BOOT';
    retry.hidden = false;
    signal();
  }, 10000);
  window.disbitLaunchDone = function () {
    clearTimeout(timer);
    box.remove();
    delete window.disbitLaunchDone;
  };
})();`;
export const launchHash = createHash('sha256').update(launchCode).digest('base64');
export const launchHtml = `<section id="tg-launch" role="status" style="position:fixed;inset:0;z-index:2147483646;background:#0b1324;color:white;font:16px system-ui;display:grid;place-content:center;text-align:center;padding:24px;gap:16px">
<strong style="font-size:26px">disbit.</strong><span id="tg-launch-message">Открываем приложение…</span>
<button id="tg-launch-retry" type="button" hidden style="background:#3971eb;color:white;padding:14px;border:0;border-radius:20px;font:inherit">Повторить</button>
</section><script>${launchCode}</script>`;

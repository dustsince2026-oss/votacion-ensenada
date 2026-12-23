// Cloudflare Turnstile (Managed) para la votación pública.
// La sitekey es pública; la llave secreta vive solo en Vercel (TURNSTILE_SECRET_KEY).
(function () {
  var SITE_KEY = '0x4AAAAAAG9V6PtxQb4PDQ4T';
  var token = '';
  var widgetId = null;
  var box = null;
  var waiters = [];
  var needed = false;
  function setToken(t) { token = t || ''; if (token) waiters.splice(0).forEach(function (fn) { fn(token); }); }
  function waitToken(ms) {
    if (token) return Promise.resolve(token);
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(''); } }, ms);
      waiters.push(function (t) { if (!done) { done = true; clearTimeout(timer); resolve(t); } });
    });
  }
  function ensureBox() {
    if (box || !document.body) return box;
    box = document.createElement('div');
    box.id = 'turnstile-box';
    box.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:122px;z-index:9999;background:#fff;border-radius:14px;box-shadow:0 10px 34px rgba(0,0,0,.28);padding:10px 12px;display:none;max-width:94vw;text-align:center;font:600 13px system-ui,sans-serif;color:#111';
    box.innerHTML = '<div style="margin-bottom:6px">Verificación anti-bots para votar</div><div id="turnstile-widget"></div>';
    document.body.appendChild(box);
    return box;
  }
  function render() {
    ensureBox();
    if (!box) return;
    box.style.display = 'block';
    if (widgetId !== null || !window.turnstile) return;
    try {
      widgetId = window.turnstile.render('#turnstile-widget', { sitekey: SITE_KEY, theme: 'light', language: 'es', callback: setToken, 'expired-callback': function () { setToken(''); }, 'error-callback': function () { setToken(''); } });
    } catch (e) {}
  }
  function syncVisibility() {
    var text = document.body ? document.body.innerText : '';
    if (needed || text.indexOf('3 de 3 elegidos') !== -1) render();
    else if (box) box.style.display = 'none';
  }
  function init() {
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true; s.defer = true; s.onload = syncVisibility;
    document.head.appendChild(s);
    ensureBox();
    new MutationObserver(syncVisibility).observe(document.body, { childList: true, subtree: true, characterData: true });
    syncVisibility();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  var origFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    try {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var body = init && typeof init.body === 'string' ? init.body : null;
      if (url.indexOf('/actions') !== -1 && body) {
        var data = JSON.parse(body);
        if (data && data.action === 'castVote') {
          needed = true; render();
          var t = await waitToken(25000);
          if (!t) return new Response(JSON.stringify({ ok: false, error: 'Completa la verificación anti-bots y vuelve a tocar Confirmar voto.' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
          data.args = data.args || {}; data.args.captchaToken = t;
          init = Object.assign({}, init, { body: JSON.stringify(data) });
          var res = await origFetch(input, init);
          setToken('');
          if (window.turnstile && widgetId !== null) { try { window.turnstile.reset(widgetId); } catch (e) {} }
          return res;
        }
      }
    } catch (e) {}
    return origFetch(input, init);
  };
})();

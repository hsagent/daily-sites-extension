// AgentRouter opens GitHub after awaiting an OAuth state request. A synthetic
// click has no browser user activation, so use the same tab for this one flow.
// The site still constructs its own OAuth URL and handles its normal callback.
(function () {
  'use strict';
  if (location.hostname !== 'agentrouter.org') return;
  const originalOpen = window.open;
  const originalMatches = globalThis.Element?.prototype?.matches;
  let armedUntil = 0;
  let hoverUntil = 0;
  if (typeof originalMatches === 'function') {
    Element.prototype.matches = function (selector) {
      if (selector === ':hover' && Date.now() < hoverUntil && this?.hasAttribute?.('data-daily-sites-hover')) return true;
      return Reflect.apply(originalMatches, this, [selector]);
    };
  }
  document.addEventListener('daily-sites-arm-hover', () => { hoverUntil = Date.now() + 2500; });
  document.addEventListener('daily-sites-arm-oauth', () => { armedUntil = Date.now() + 30000; });
  document.addEventListener('daily-sites-stop-oauth', () => { armedUntil = 0; hoverUntil = 0; });
  window.open = function (url, ...args) {
    let target;
    try { target = new URL(String(url), location.href); } catch {}
    if (Date.now() < armedUntil && target?.protocol === 'https:' && target.hostname === 'github.com' && target.pathname === '/login/oauth/authorize') {
      armedUntil = 0;
      location.assign(target.href);
      return null;
    }
    return Reflect.apply(originalOpen, this, [url, ...args]);
  };
})();

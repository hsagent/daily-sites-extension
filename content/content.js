(function () {
  'use strict';
  if (globalThis.__dailySitesContent) return;
  globalThis.__dailySitesContent = true;
  const site = DailyCore.siteForUrl(location.href);
  if (!site || window !== window.top) return;
  let command = null;
  let busy = false;
  let stopped = false;
  let readyTimer = null;
  let interval = null;
  let lastReady = 0;
  let claimedJob = null;
  async function send(message) {
    try { return await chrome.runtime.sendMessage(message); }
    catch { return null; }
  }
  async function announce() {
    if (busy || stopped || Date.now() - lastReady < 700) return;
    lastReady = Date.now();
    const announcedCommand = command;
    const response = await send({type: 'PAGE_READY', siteId: site.id});
    if (!response?.active && !busy && command === announcedCommand) {
      command = null;
      if (interval) clearInterval(interval);
      interval = null;
    }
  }
  function notifyLater(delay = 900) {
    clearTimeout(readyTimer);
    readyTimer = setTimeout(announce, delay);
  }
  function activate(element, plan, incoming) {
    const hoverMenu = incoming.phase === 'logout' && !plan.nextPhase && element.matches('[aria-haspopup]');
    if (hoverMenu) {
      for (const node of document.querySelectorAll('[data-daily-sites-hover]')) node.removeAttribute('data-daily-sites-hover');
      element.setAttribute('data-daily-sites-hover', 'true');
      document.dispatchEvent(new Event('daily-sites-arm-hover'));
      const Mouse = typeof MouseEvent === 'function' ? MouseEvent : Event;
      if (typeof PointerEvent === 'function') {
        element.dispatchEvent(new PointerEvent('pointerover', {bubbles: true, cancelable: true}));
        element.dispatchEvent(new PointerEvent('pointerenter', {bubbles: false, cancelable: false}));
      }
      element.dispatchEvent(new Mouse('mouseover', {bubbles: true, cancelable: true}));
      element.dispatchEvent(new Mouse('mouseenter', {bubbles: false, cancelable: false}));
      if (typeof element.focus === 'function') element.focus({preventScroll: true});
    } else {
      for (const node of document.querySelectorAll('[data-daily-sites-hover]')) node.removeAttribute('data-daily-sites-hover');
    }
    element.click();
    return hoverMenu;
  }
  async function execute(incoming) {
    if (busy) return;
    command = incoming;
    stopped = false;
    busy = true;
    let nextDelay = 1200;
    if (!interval) interval = setInterval(announce, 2000);
    try {
      let plan = SiteActions.inspect(site.id, incoming.phase, document, {todayKey: incoming.todayKey});
      if (site.id === 'api12zx' && plan.kind === 'wait' && (incoming.claimAttempted || claimedJob === incoming.jobId)) {
        plan.message = '12ZX API: кнопка нажата. Жду подтверждения отметки за сегодня.';
      }
      if (plan.kind === 'action' && incoming.phase === 'claim' && (incoming.claimAttempted || claimedJob === incoming.jobId)) {
        plan = {kind: 'wait', message: 'Кнопка получения уже нажата. Жду подтверждения бонуса.'};
      }
      const kind = plan.kind === 'action' ? (plan.nextPhase ? 'advance' : 'wait') : plan.kind;
      const ack = await send({type: 'STEP_RESULT', siteId: site.id, jobId: incoming.jobId, phase: incoming.phase,
        kind, nextPhase: plan.nextPhase, message: plan.message,
        claimAttempted: incoming.phase === 'claim' && plan.kind === 'action'});
      // The worker persists a phase change before a click can replace this document.
      if (!ack?.accepted || stopped || command?.jobId !== incoming.jobId) return;
      if (plan.kind === 'action' && plan.element && plan.element.isConnected) {
        if (plan.element.disabled || plan.element.getAttribute('aria-disabled') === 'true') return;
        if (incoming.phase === 'claim') claimedJob = incoming.jobId;
        if (plan.nextPhase === 'verify') document.dispatchEvent(new Event('daily-sites-arm-oauth'));
        if (activate(plan.element, plan, incoming)) nextDelay = 250;
      }
    } catch (error) {
      await send({type: 'STEP_RESULT', siteId: site.id, jobId: incoming.jobId, phase: incoming.phase,
        kind: 'error', message: `Ошибка элементов страницы: ${error.message}`});
    } finally {
      busy = false;
      notifyLater(nextDelay);
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type === 'PAGE_COMMAND' && message.siteId === site.id) {
      respond({received: true});
      void execute(message);
    } else if (message.type === 'STOP_TASK') {
      stopped = true;
      for (const node of document.querySelectorAll('[data-daily-sites-hover]')) node.removeAttribute('data-daily-sites-hover');
      document.dispatchEvent(new Event('daily-sites-stop-oauth'));
      command = null;
      clearTimeout(readyTimer);
      clearInterval(interval);
      interval = null;
      respond({stopped: true});
    }
  });
  new MutationObserver(() => { if (command && !busy && !stopped) notifyLater(); })
    .observe(document.documentElement, {childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled', 'aria-expanded']});
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !stopped) notifyLater(); });
  void announce();
})();

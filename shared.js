(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DailyCore = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const SITES = Object.freeze([
    {id: 'freegg', name: 'FreeGG', host: 'freegg.app', url: 'https://freegg.app/dashboard/overview', mode: 'auth', task: 'Выход → вход через GitHub → проверка бонуса'},
    {id: 'agentrouter', name: 'AgentRouter', host: 'agentrouter.org', url: 'https://agentrouter.org/console', mode: 'auth', task: 'Выход → вход через GitHub → проверка бонуса'},
    {id: 'xingchi', name: 'XingchiAPI', host: 'xingchiapi.com', url: 'https://xingchiapi.com/dashboard', mode: 'claim', task: 'Получение бонуса Daily Check-in'},
    {id: 'openminds', name: 'OpenMinds', host: 'openminds.one', url: 'https://openminds.one/custom/claim', mode: 'claim', task: 'Получение ежедневной награды'},
    {id: 'api12zx', name: '12ZX API', host: 'api.12zx.net', url: 'https://api.12zx.net/dashboard', mode: 'claim', claimTimeoutMs: 30_000, task: 'Ежедневная отметка'},
    {id: 'turborouter', name: 'TurboRouter', host: 'turborouter.us.ci', url: 'https://turborouter.us.ci/wallet', mode: 'claim', claimTimeoutMs: 30_000, task: 'Получение ежедневных кредитов в кошельке'}
  ]);
  const DEFAULT_SETTINGS = Object.freeze({enabledSites: SITES.map(site => site.id), autoRun: false, dailyTime: '09:00', catchUp: true});
  const TERMINAL = new Set(['success', 'error', 'cancelled']);
  function normalizeSettings(value = {}) {
    if (!value || typeof value !== 'object') value = {};
    return {
      enabledSites: Array.isArray(value.enabledSites) ? SITES.filter(site => value.enabledSites.includes(site.id)).map(site => site.id) : [...DEFAULT_SETTINGS.enabledSites],
      autoRun: value.autoRun === true,
      dailyTime: typeof value.dailyTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.dailyTime) ? value.dailyTime : DEFAULT_SETTINGS.dailyTime,
      catchUp: value.catchUp !== false
    };
  }
  function siteById(id) { return SITES.find(site => site.id === id); }
  function siteForUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' ? SITES.find(site => parsed.hostname === site.host) : undefined;
    } catch { return undefined; }
  }
  function localDateKey(value = new Date()) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  function scheduledToday(time, now = new Date()) {
    const [hour, minute] = time.split(':').map(Number);
    const result = new Date(now);
    result.setHours(hour, minute, 0, 0);
    return result.getTime();
  }
  function nextDailyAt(time, now = new Date()) {
    const result = new Date(scheduledToday(time, now));
    if (result.getTime() <= now.getTime()) result.setDate(result.getDate() + 1);
    return result.getTime();
  }
  function shouldCatchUp(settings, lastDate, now = new Date()) {
    return settings.autoRun && settings.catchUp && settings.enabledSites.length > 0 && lastDate !== localDateKey(now) && now.getTime() >= scheduledToday(settings.dailyTime, now);
  }
  function isTerminal(status) { return TERMINAL.has(status); }
  function isClaimSite(siteId) { return siteById(siteId)?.mode === 'claim'; }
  function validTransition(current, next, siteId) {
    if (siteById(siteId)?.mode !== 'auth') return false;
    if (current === 'verify') return next === (siteId === 'freegg' ? 'wallet' : 'bonus');
    if (current === 'wallet') return siteId === 'freegg' && next === 'bonus';
    return (current === 'logout' && next === 'login') || (current === 'login' && next === 'verify');
  }
  return {SITES, DEFAULT_SETTINGS, normalizeSettings, siteById, siteForUrl, isClaimSite, localDateKey, scheduledToday, nextDailyAt, shouldCatchUp, isTerminal, validTransition};
});

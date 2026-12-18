'use strict';
importScripts('shared.js');
const Core = DailyCore;
const DAILY_ALARM = 'daily-run';
const HEARTBEAT = 'run-heartbeat';
const JOB_TIMEOUT = 5 * 60 * 1000;
const LOG_PAGE_WAIT = 10_000;
let serial = Promise.resolve();
function enqueue(work) {
  const result = serial.then(work);
  serial = result.catch(error => console.error('Daily Sites:', error.message));
  return result;
}
async function readState() {
  const state = await chrome.storage.local.get({settings: Core.DEFAULT_SETTINGS, run: null, logs: [], lastAutoDate: null});
  state.settings = Core.normalizeSettings(state.settings);
  if (!Array.isArray(state.logs)) state.logs = [];
  return state;
}
function log(state, message, siteId, level = 'info') {
  state.logs.push({at: Date.now(), ...(siteId ? {siteId} : {}), level, message: String(message).slice(0, 500)});
  state.logs = state.logs.slice(-120);
}
async function persist(state) { await chrome.storage.local.set(state); }
async function view(state) {
  const alarm = await chrome.alarms.get(DAILY_ALARM);
  return {ok: true, settings: state.settings, run: state.run, logs: state.logs, nextRunAt: alarm?.scheduledTime ?? null};
}
async function schedule(state) {
  if (state.settings.autoRun && state.settings.enabledSites.length) {
    await chrome.alarms.create(DAILY_ALARM, {when: Core.nextDailyAt(state.settings.dailyTime)});
  } else await chrome.alarms.clear(DAILY_ALARM);
  if (!await chrome.alarms.get(HEARTBEAT)) await chrome.alarms.create(HEARTBEAT, {periodInMinutes: 0.5});
}
function activeJob(state) { return state.run?.jobs.find(job => job.status === 'running'); }
function logUrl(job) {
  return job.siteId === 'freegg' ? `https://freegg.app/usage-logs/common?page=${job.bonusPage || 1}&pageSize=100` : 'https://agentrouter.org/console/log';
}
async function openLog(state, job, page, message, resetAttempts = true) {
  job.phase = 'bonus';
  job.bonusPage = page;
  job.bonusPageStartedAt = Date.now();
  if (resetAttempts) job.bonusNavAttempts = 0;
  job.message = message;
  log(state, message, job.siteId);
  await persist(state);
  const target = logUrl(job);
  let currentUrl;
  try { currentUrl = (await chrome.tabs.get(job.tabId))?.url; } catch {}
  if (currentUrl === target && typeof chrome.tabs.reload === 'function') {
    await chrome.tabs.reload(job.tabId);
  } else {
    await chrome.tabs.update(job.tabId, {url: target});
  }
}
async function nextFreeggPage(state, job) {
  // A late credit appears on page one, even after the scan has moved on.
  if (job.finalRefresh) {
    finishJob(state, job, 'error', 'Вход выполнен. После повторной проверки журнала начисление Daily allowance за сегодня не подтверждено.');
    await persist(state);
    await pump(state);
  } else if (job.bonusPage === 1 && !job.firstRefresh) {
    job.firstRefresh = true;
    await openLog(state, job, 1, 'Начисление может задерживаться. Обновляю первую страницу журнала.');
  } else if (job.bonusPage < 10 && !job.bonusExhausted) {
    await openLog(state, job, job.bonusPage + 1, 'Проверяю страницу ' + (job.bonusPage + 1) + ' журнала FreeGG.');
  } else {
    job.finalRefresh = true;
    await openLog(state, job, 1, 'Последняя проверка свежих записей FreeGG.');
  }
}
function onBonusPage(siteId, rawUrl) {
  try {
    const url = new URL(rawUrl);
    return siteId === 'freegg' ? /^\/usage-logs\/common(?:\/|$)/u.test(url.pathname) : /^\/console\/log(?:\/|$)/u.test(url.pathname);
  } catch { return false; }
}
function isLoginUrl(rawUrl) {
  try {
    return /\/(?:login|signin|sign-in|auth\/(?:login|signin|sign-in))(?:\/|$)/iu.test(new URL(rawUrl).pathname);
  } catch { return false; }
}
function sameSitePath(targetUrl, currentUrl) {
  try {
    const target = new URL(targetUrl);
    const current = new URL(currentUrl);
    return target.origin === current.origin && target.pathname.replace(/\/+$/u, '') === current.pathname.replace(/\/+$/u, '');
  } catch { return false; }
}
function urlBonusPage(rawUrl) {
  try {
    const page = Number(new URL(rawUrl).searchParams.get('page'));
    return Number.isInteger(page) && page >= 1 ? page : 1;
  } catch { return 1; }
}
async function locateTab(site, active = false) {
  const tabs = await chrome.tabs.query({url: `https://${site.host}/*`});
  const tab = tabs.find(item => item.url === site.url) || tabs[0];
  return tab ? await chrome.tabs.update(tab.id, {url: site.url, active}) : await chrome.tabs.create({url: site.url, active});
}
function finishJob(state, job, status, message) {
  job.status = status;
  job.message = message;
  job.finishedAt = Date.now();
  log(state, message, job.siteId, status === 'error' ? 'error' : status === 'manual' ? 'warning' : 'info');
}
async function expireJob(state, job) {
  const claimTimeout = Core.siteById(job.siteId)?.claimTimeoutMs;
  if (Date.now() < job.deadline && !(claimTimeout && Date.now() - job.phaseStartedAt >= claimTimeout)) return false;
  let reason = 'Время ожидания истекло. Проверьте вкладку сайта и повторите запуск.';
  if (job.phase === 'bonus') reason = 'Вход выполнен; суточное начисление пока не подтверждено журналом.';
  if (job.siteId === 'api12zx') {
    reason = job.claimAttempted
      ? '12ZX API: сайт не подтвердил отметку за 30 секунд после нажатия. Проверьте Dashboard.'
      : '12ZX API: за 30 секунд не появилась доступная кнопка или отметка за сегодня. Проверьте загрузку Dashboard и вход.';
  }
  if (job.siteId === 'turborouter') {
    reason = job.claimAttempted
      ? 'TurboRouter: сайт не подтвердил получение кредитов за 30 секунд после нажатия. Проверьте кошелёк.'
      : 'TurboRouter: за 30 секунд не появилась кнопка или отметка получения. Проверьте загрузку кошелька и доступность ежедневных кредитов.';
  }
  finishJob(state, job, 'error', reason);
  await persist(state);
  await pump(state);
  return true;
}
async function pump(state) {
  if (!state.run || state.run.status !== 'running' || activeJob(state)) return;
  let job = state.run.jobs.find(item => item.status === 'pending');
  while (job) {
    job.status = 'running';
    job.startedAt = Date.now();
    job.phaseStartedAt = Date.now();
    job.deadline = Date.now() + JOB_TIMEOUT;
    job.message = 'Открываю сайт.';
    // Save before navigation: the worker may be suspended between browser events.
    await persist(state);
    try {
      const tab = await locateTab(Core.siteById(job.siteId));
      job.tabId = tab.id;
      job.originalTabId = tab.id;
      log(state, 'Начат запуск.', job.siteId);
      await persist(state);
      await dispatch(state, job);
      return;
    } catch (error) {
      finishJob(state, job, 'error', `Не удалось открыть сайт: ${error.message}`);
      job = state.run.jobs.find(item => item.status === 'pending');
    }
  }
  state.run.status = 'finished';
  state.run.finishedAt = Date.now();
  log(state, state.run.jobs.some(item => item.status === 'manual') ? 'Запуск завершён; для некоторых сайтов нужен ручной вход.' : 'Запуск завершён.');
  await persist(state);
}
async function dispatch(state, job) {
  if (job.status !== 'running' || await expireJob(state, job) || !job.tabId) return;
  let tab;
  try { tab = await chrome.tabs.get(job.tabId); }
  catch {
    finishJob(state, job, 'error', 'Вкладка сайта была закрыта.');
    await persist(state);
    await pump(state);
    return;
  }
  const site = Core.siteForUrl(tab.url || tab.pendingUrl);
  if (!site || site.id !== job.siteId) {
    let isGithub = false;
    try { const url = new URL(tab.url || tab.pendingUrl); isGithub = url.protocol === 'https:' && url.hostname === 'github.com'; } catch {}
    if (isGithub && job.phase === 'verify') {
      if (!job.githubStartedAt) { job.githubStartedAt = Date.now(); await persist(state); }
      else if (Date.now() - job.githubStartedAt >= 12000) {
        finishJob(state, job, 'manual', 'Завершите вход или подтверждение GitHub в открытой вкладке, затем нажмите «Продолжить».');
        await persist(state);
        await pump(state);
      }
    } else if (tab.url && tab.url !== 'about:blank') {
      finishJob(state, job, 'manual', 'Откройте вкладку и завершите авторизацию, затем нажмите «Продолжить».');
      await persist(state);
      await pump(state);
    }
    return;
  }
  delete job.githubStartedAt;
  if (job.phase === 'wallet' && Date.now() - job.phaseStartedAt >= 12_000) {
    await openLog(state, job, 1, 'Кошелёк не загрузился вовремя. Проверяю журнал FreeGG.');
    return;
  }
  if (tab.status === 'loading') return;
  if (job.phase === 'bonus') {
    const requestedPage = job.bonusPage || 1;
    if (!onBonusPage(job.siteId, tab.url)) {
      if (!isLoginUrl(tab.url) && (job.bonusNavAttempts || 0) < 2) {
        job.bonusNavAttempts = (job.bonusNavAttempts || 0) + 1;
        await openLog(state, job, requestedPage, job.message || 'Открываю журнал для проверки суточного начисления.', false);
        return;
      }
    } else if (job.siteId === 'freegg' && !job.bonusExhausted && requestedPage > 1 && urlBonusPage(tab.url) < requestedPage) {
      job.bonusExhausted = true;
      await persist(state);
    }
  }
  try {
    await chrome.tabs.sendMessage(job.tabId, {type: 'PAGE_COMMAND', siteId: job.siteId, jobId: job.id, phase: job.phase, todayKey: Core.localDateKey(), claimAttempted: !!job.claimAttempted});
  } catch {
    // Existing tabs need one reload after the extension is first installed.
    if (!job.contentReloaded && Date.now() - job.phaseStartedAt > 3000) {
      job.contentReloaded = true;
      await persist(state);
      await chrome.tabs.update(job.tabId, {url: tab.url});
    }
  }
}
async function startRun(state, siteIds, source = 'manual') {
  if (state.run?.status === 'running') throw new Error('Текущий запуск ещё выполняется. Дождитесь завершения или остановите его.');
  const ids = Array.isArray(siteIds) ? [...new Set(siteIds)].filter(id => Core.siteById(id)) : state.settings.enabledSites;
  if (!ids.length) throw new Error('Выберите хотя бы один сайт.');
  state.run = {id: crypto.randomUUID(), source, status: 'running', startedAt: Date.now(), jobs: ids.map(siteId => ({id: crypto.randomUUID(), siteId, phase: Core.isClaimSite(siteId) ? 'claim' : 'logout', status: 'pending', message: 'В очереди.'}))};
  log(state, source === 'manual' ? 'Запуск кнопкой.' : 'Ежедневный запуск.');
  await persist(state);
  await pump(state);
}
async function stopRun(state) {
  if (!state.run) return;
  const jobs = state.run.jobs.filter(job => ['running', 'pending', 'manual'].includes(job.status));
  for (const job of jobs) finishJob(state, job, 'cancelled', 'Остановлено пользователем.');
  state.run.status = 'stopped';
  state.run.finishedAt = Date.now();
  await persist(state);
  await Promise.allSettled(jobs.filter(job => job.tabId).map(job => chrome.tabs.sendMessage(job.tabId, {type: 'STOP_TASK', jobId: job.id})));
}
function contentJob(state, message, sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab) return null;
  const site = Core.siteForUrl(sender.tab.url || sender.url);
  if (!site || site.id !== message.siteId) return null;
  return state.run?.status === 'running' ? state.run.jobs.find(job => job.status === 'running' && job.siteId === site.id && job.tabId === sender.tab.id && (!message.jobId || message.jobId === job.id)) : null;
}
async function stepResult(state, message, sender) {
  const job = contentJob(state, message, sender);
  if (!job || message.jobId !== job.id || message.phase !== job.phase) return {accepted: false};
  if (await expireJob(state, job)) return {accepted: false};
  if (!['wait', 'advance', 'done', 'manual', 'error'].includes(message.kind)) return {accepted: false};
  if (message.kind === 'advance' && !Core.validTransition(job.phase, message.nextPhase, job.siteId)) return {accepted: false};
  if (message.kind === 'done' && job.phase !== (Core.isClaimSite(job.siteId) ? 'claim' : 'bonus')) return {accepted: false};
  const text = typeof message.message === 'string' ? message.message.slice(0, 500) : 'Жду страницу.';
  if (message.kind === 'wait') {
    if (job.message !== text) { job.message = text; log(state, text, job.siteId); await persist(state); }
    if (message.claimAttempted && job.phase === 'claim') {
      if (job.claimAttempted) return {accepted: false};
      job.claimAttempted = true;
      if (Core.siteById(job.siteId)?.claimTimeoutMs) job.phaseStartedAt = Date.now();
      await persist(state);
    }
    if (job.phase === 'bonus' && job.siteId === 'freegg' && Date.now() - job.bonusPageStartedAt >= LOG_PAGE_WAIT) {
      await nextFreeggPage(state, job);
    }
    return {accepted: true};
  }
  if (message.kind === 'advance') {
    job.phase = message.nextPhase;
    job.phaseStartedAt = Date.now();
    job.message = text;
    job.contentReloaded = false;
    if (job.phase === 'bonus') {
      await openLog(state, job, 1, text);
      return {accepted: true};
    }
    log(state, text, job.siteId);
    await persist(state);
    // Authentication clicks happen in the content script after this acknowledgement.
    if (job.phase === 'wallet') await chrome.tabs.update(job.tabId, {url: 'https://freegg.app/wallet'});
    return {accepted: true};
  }
  finishJob(state, job, message.kind === 'done' ? 'success' : message.kind, text);
  await persist(state);
  await pump(state);
  return {accepted: true};
}
async function handleMessage(message, sender) {
  const state = await readState();
  if (message?.type === 'PAGE_READY') {
    const job = contentJob(state, message, sender);
    if (job) await dispatch(state, job);
    return {active: !!job};
  }
  if (message?.type === 'STEP_RESULT') return stepResult(state, message, sender);
  if (sender.id !== chrome.runtime.id || sender.tab) throw new Error('Команда доступна только панели расширения.');
  switch (message?.type) {
    case 'GET_STATE':
      if (!await chrome.alarms.get(HEARTBEAT)) await schedule(state);
      return view(state);
    case 'SAVE_SETTINGS':
      state.settings = Core.normalizeSettings(message.settings);
      if (state.settings.autoRun && !state.settings.enabledSites.length) throw new Error('Выберите сайты для автозапуска.');
      await persist(state);
      await schedule(state);
      return view(state);
    case 'START_RUN':
      await startRun(state, message.siteIds);
      await schedule(state);
      return view(state);
    case 'STOP_RUN':
      await stopRun(state);
      return view(state);
    case 'RESUME_JOB': {
      if (activeJob(state)) throw new Error('Дождитесь завершения текущего сайта, затем нажмите «Продолжить».');
      const job = state.run?.jobs.find(item => item.siteId === message.siteId && item.status === 'manual');
      if (!job) throw new Error('Нет задачи, ожидающей ручного входа.');
      job.status = 'running';
      if (!Core.isClaimSite(job.siteId) && ['logout', 'login'].includes(job.phase)) job.phase = 'verify';
      job.deadline = Date.now() + JOB_TIMEOUT;
      job.phaseStartedAt = Date.now();
      job.message = 'Проверяю завершённый ручной вход.';
      delete job.githubStartedAt;
      delete job.finishedAt;
      state.run.status = 'running';
      delete state.run.finishedAt;
      const site = Core.siteById(job.siteId);
      let tab = null;
      if (job.tabId) {
        try { tab = await chrome.tabs.get(job.tabId); } catch {}
      }
      if (!tab) {
        tab = await locateTab(site);
        job.tabId = tab.id;
        job.originalTabId = tab.id;
      }
      await persist(state);
      if (Core.isClaimSite(job.siteId) && !sameSitePath(site.url, tab.url)) {
        await chrome.tabs.update(job.tabId, {url: site.url});
        return view(state);
      }
      if (job.phase === 'bonus') await openLog(state, job, job.bonusPage || 1, 'Возобновляю проверку журнала после входа.');
      else await dispatch(state, job);
      return view(state);
    }
    case 'OPEN_SITE': {
      const site = Core.siteById(message.siteId);
      if (!site) throw new Error('Неизвестный сайт.');
      const job = state.run?.jobs.find(item => item.siteId === site.id);
      if (job?.tabId) {
        try {
          const tab = await chrome.tabs.update(job.tabId, {active: true});
          if (tab.windowId && chrome.windows?.update) await chrome.windows.update(tab.windowId, {focused: true});
          return {ok: true};
        } catch {}
      }
      const tabs = await chrome.tabs.query({url: `https://${site.host}/*`});
      if (tabs[0]) await chrome.tabs.update(tabs[0].id, {active: true});
      else await chrome.tabs.create({url: site.url, active: true});
      return {ok: true};
    }
    default: throw new Error('Неизвестная команда.');
  }
}
async function scheduledRun(state, catchUp = false) {
  if (!state.settings.autoRun || !state.settings.enabledSites.length) return;
  const today = Core.localDateKey();
  if (state.lastAutoDate === today) return;
  if (catchUp && !Core.shouldCatchUp(state.settings, state.lastAutoDate)) return;
  if (state.run?.status === 'running') return;
  state.lastAutoDate = today;
  await persist(state);
  await startRun(state, state.settings.enabledSites, catchUp ? 'startup' : 'schedule');
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  enqueue(() => handleMessage(message, sender)).then(respond, error => respond({ok: false, error: error.message}));
  return true;
});
chrome.runtime.onInstalled.addListener(() => { void enqueue(async () => { const state = await readState(); await persist(state); await schedule(state); }); });
chrome.runtime.onStartup.addListener(() => { void enqueue(async () => { const state = await readState(); await schedule(state); await scheduledRun(state, true); await pump(state); }); });
chrome.alarms.onAlarm.addListener(alarm => { void enqueue(async () => {
  const state = await readState();
  if (alarm.name === DAILY_ALARM) { await scheduledRun(state); await schedule(state); }
  if (alarm.name === HEARTBEAT) {
    const job = activeJob(state);
    if (job) await dispatch(state, job);
    else await pump(state);
    if (state.settings.autoRun && !await chrome.alarms.get(DAILY_ALARM)) await schedule(state);
  }
}); });
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => { if (changeInfo.status === 'complete' || changeInfo.url) void enqueue(async () => {
  const state = await readState();
  const job = activeJob(state);
  if (job?.tabId === tabId) await dispatch(state, job);
}); });
chrome.tabs.onCreated.addListener(tab => { void enqueue(async () => {
  const state = await readState();
  const job = activeJob(state);
  if (!job || job.phase !== 'verify' || tab.openerTabId !== job.tabId) return;
  let url;
  try { url = new URL(tab.pendingUrl || tab.url); } catch { return; }
  if (url.protocol !== 'https:' || (url.hostname !== 'github.com' && Core.siteForUrl(url.href)?.id !== job.siteId)) return;
  job.tabId = tab.id;
  await persist(state);
  await dispatch(state, job);
}); });
chrome.tabs.onRemoved.addListener(tabId => { void enqueue(async () => {
  const state = await readState();
  const job = activeJob(state);
  if (job?.tabId !== tabId) return;
  if (job.originalTabId && job.originalTabId !== tabId) {
    try {
      await chrome.tabs.get(job.originalTabId);
      job.tabId = job.originalTabId;
      await persist(state);
      await dispatch(state, job);
      return;
    } catch {}
  }
  finishJob(state, job, 'error', 'Вкладка закрыта до завершения задачи.');
  await persist(state);
  await pump(state);
}); });

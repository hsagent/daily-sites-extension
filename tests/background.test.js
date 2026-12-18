const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const extensionId = 'extension-id';
const siteUrls = {
  freegg: 'https://freegg.app/dashboard/overview',
  agentrouter: 'https://agentrouter.org/console',
  xingchi: 'https://xingchiapi.com/dashboard',
  openminds: 'https://openminds.one/custom/claim',
  api12zx: 'https://api.12zx.net/dashboard',
  turborouter: 'https://turborouter.us.ci/wallet',
};

function event() {
  const listeners = new Set();
  return {
    listeners,
    addListener(listener) { listeners.add(listener); },
    removeListener(listener) { listeners.delete(listener); },
    hasListener(listener) { return listeners.has(listener); },
    emit(...args) { for (const listener of [...listeners]) listener(...args); },
  };
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

async function createWorker(initial = {}, options = {}) {
  const storage = clone(initial);
  const tabs = new Map((options.tabs || []).map(tab => [tab.id, { status: 'complete', ...tab }]));
  const alarms = new Map();
  const operations = [];
  const commands = [];
  let nextTabId = 101;
  let now = options.now ?? new Date(2026, 11, 15, 10, 0, 0).getTime();
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }

  const chrome = {
    runtime: {
      id: extensionId,
      onMessage: event(), onInstalled: event(), onStartup: event(),
      getURL(relative) { return `chrome-extension://${extensionId}/${relative}`; },
    },
    storage: {
      onChanged: event(),
      local: {
        async get(keys) {
          if (keys == null) return clone(storage);
          if (typeof keys === 'string') return { [keys]: clone(storage[keys]) };
          if (Array.isArray(keys)) return Object.fromEntries(keys.map(key => [key, clone(storage[key])]));
          return Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [key, clone(storage[key] === undefined ? fallback : storage[key])]));
        },
        async set(values) {
          operations.push({ type: 'storage.set', values: clone(values) });
          const changes = {};
          for (const [key, value] of Object.entries(values)) {
            changes[key] = { oldValue: clone(storage[key]), newValue: clone(value) };
            storage[key] = clone(value);
          }
          chrome.storage.onChanged.emit(changes, 'local');
        },
        async remove(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) delete storage[key]; },
      },
    },
    alarms: {
      onAlarm: event(),
      async get(name) { return clone(alarms.get(name)); },
      async getAll() { return clone([...alarms.values()]); },
      async create(name, details) {
        alarms.set(name, { name, scheduledTime: details.when ?? now + (details.delayInMinutes ?? 0) * 60_000, ...clone(details) });
        operations.push({ type: 'alarms.create', name, details: clone(details) });
      },
      async clear(name) { return alarms.delete(name); },
      async clearAll() { alarms.clear(); return true; },
    },
    tabs: {
      onUpdated: event(), onRemoved: event(), onCreated: event(),
      async query(query = {}) {
        const matches = [...tabs.values()].filter(tab => {
          if (query.active !== undefined && !!tab.active !== query.active) return false;
          if (query.url) {
            const patterns = Array.isArray(query.url) ? query.url : [query.url];
            return patterns.some(pattern => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(tab.url || ''));
          }
          return true;
        });
        return clone(matches);
      },
      async create(details) {
        const tab = { id: nextTabId++, status: 'complete', active: false, ...clone(details) };
        tabs.set(tab.id, tab);
        operations.push({ type: 'tabs.create', tab: clone(tab), state: clone(storage) });
        return clone(tab);
      },
      async update(id, details) {
        if (!tabs.has(id)) throw new Error('No tab with id');
        Object.assign(tabs.get(id), clone(details));
        operations.push({ type: 'tabs.update', id, details: clone(details), state: clone(storage) });
        return clone(tabs.get(id));
      },
      async reload(id) {
        if (!tabs.has(id)) throw new Error('No tab with id');
        operations.push({ type: 'tabs.reload', id, url: tabs.get(id).url, state: clone(storage) });
      },
      async get(id) {
        if (!tabs.has(id)) throw new Error('No tab with id');
        return clone(tabs.get(id));
      },
      async remove(id) { tabs.delete(id); chrome.tabs.onRemoved.emit(id, { isWindowClosing: false }); },
      async sendMessage(id, message) {
        if (!tabs.has(id)) throw new Error('No tab with id');
        commands.push({ tabId: id, message: clone(message), state: clone(storage) });
        operations.push({ type: 'tabs.sendMessage', tabId: id, message: clone(message), state: clone(storage) });
        return { received: true };
      },
    },
    action: {
      async setBadgeText(details) { operations.push({ type: 'badge.text', details }); },
      async setBadgeBackgroundColor() {},
      async setTitle() {},
    },
  };

  const context = vm.createContext({
    chrome, Date: FakeDate, URL, crypto: webcrypto, console,
    setTimeout, clearTimeout, setInterval, clearInterval,
  });
  context.importScripts = (...files) => {
    for (const file of files) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
  };
  vm.runInContext(fs.readFileSync(path.join(root, 'background.js'), 'utf8'), context, { filename: 'background.js' });

  async function message(type, payload = {}, sender = { id: extensionId, url: `chrome-extension://${extensionId}/popup.html` }) {
    assert.ok(chrome.runtime.onMessage.listeners.size, 'worker registers a runtime message listener');
    const listener = [...chrome.runtime.onMessage.listeners][0];
    return await new Promise((resolve, reject) => {
      let answered = false;
      const respond = value => { if (!answered) { answered = true; resolve(clone(value)); } };
      try {
        const result = listener({ type, ...clone(payload) }, clone(sender), respond);
        if (result && typeof result.then === 'function') {
          result.then(value => { if (!answered) respond(value); }, reject);
        } else if (result !== true && !answered) {
          respond(undefined);
        }
      } catch (error) { reject(error); }
    });
  }

  const worker = {
    chrome, storage, tabs, alarms, operations, commands, message,
    setNow(value) { now = value; },
    async state() { return message('GET_STATE'); },
    sender(job, override = {}) {
      return { id: extensionId, tab: { id: job.tabId, url: tabs.get(job.tabId)?.url || siteUrls[job.siteId] }, ...override };
    },
    async result(job, kind, extra = {}, sender) {
      return message('STEP_RESULT', { jobId: job.id, siteId: job.siteId, phase: job.phase, kind, ...extra }, sender || worker.sender(job));
    },
    async activeJob() {
      const state = await worker.state();
      return state.run?.jobs.find(job => job.status === 'running');
    },
  };
  await worker.state();
  return worker;
}

test('START_RUN persists selected sites and rejects a simultaneous second run', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  const first = await worker.message('START_RUN', { siteIds: ['freegg', 'xingchi'] });
  assert.equal(first.ok, true);
  assert.equal(first.run.status, 'running');
  assert.deepEqual(first.run.jobs.map(job => job.siteId), ['freegg', 'xingchi']);
  assert.equal(first.run.jobs.filter(job => job.status === 'running').length, 1);
  assert.equal(first.run.jobs[0].phase, 'logout');
  assert.equal(worker.storage.run.id, first.run.id);
  const second = await worker.message('START_RUN', { siteIds: ['agentrouter'] });
  assert.equal(second.ok, false);
  assert.equal((await worker.state()).run.id, first.run.id);
});

test('two concurrent START_RUN requests cannot create overlapping runs', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  const results = await Promise.all([
    worker.message('START_RUN', { siteIds: ['freegg'] }),
    worker.message('START_RUN', { siteIds: ['agentrouter'] }),
  ]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(results.filter(result => !result.ok).length, 1);
  const state = await worker.state();
  assert.equal(state.run.jobs.filter(job => job.status === 'running').length, 1);
  assert.equal(worker.tabs.size, 1);
});

test('PAGE_READY dispatches a command only to the tracked site tab', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg'] });
  const job = await worker.activeJob();
  const accepted = await worker.message('PAGE_READY', { siteId: 'freegg' }, worker.sender(job));
  assert.equal(accepted.active, true);
  assert.ok(worker.commands.some(command => command.tabId === job.tabId && command.message.type === 'PAGE_COMMAND' && command.message.phase === 'logout'));
  const rejected = await worker.message('PAGE_READY', { siteId: 'freegg' }, { id: extensionId, tab: { id: 999, url: siteUrls.freegg } });
  assert.equal(rejected?.active ?? false, false);
});

test('STEP_RESULT rejects another extension, tab, host and stale phase', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg'] });
  const job = await worker.activeJob();
  const attempts = [
    worker.sender(job, { id: 'other-extension' }),
    { id: extensionId, tab: { id: 999, url: siteUrls.freegg } },
    { id: extensionId, tab: { id: job.tabId, url: siteUrls.agentrouter } },
    { id: extensionId, tab: { id: job.tabId, url: 'https://freegg.app.attacker.example/dashboard' } },
  ];
  for (const sender of attempts) {
    const result = await worker.result(job, 'advance', { nextPhase: 'login' }, sender);
    assert.equal(result?.accepted ?? false, false);
  }
  const stale = await worker.result(job, 'advance', { phase: 'verify', nextPhase: 'bonus' });
  assert.equal(stale?.accepted ?? false, false);
  for (const jobId of [undefined, '', 'previous-job']) {
    const missing = await worker.result(job, 'advance', {jobId, nextPhase: 'login'});
    assert.equal(missing.accepted, false);
  }
  assert.equal((await worker.activeJob()).phase, 'logout');
});

test('authentication success is accepted only after the bonus verification phase', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg'] });
  let job = await worker.activeJob();
  assert.equal((await worker.result(job, 'done', { message: 'done too early' })).accepted, false);
  assert.equal((await worker.result(job, 'advance', { nextPhase: 'login' })).accepted, true);
  job = await worker.activeJob();
  assert.equal(job.phase, 'login');
  assert.equal(worker.storage.run.jobs[0].phase, 'login');
  assert.equal((await worker.result(job, 'done')).accepted, false);
  assert.equal((await worker.result(job, 'advance', { nextPhase: 'verify' })).accepted, true);
  job = await worker.activeJob();
  assert.equal((await worker.result(job, 'done')).accepted, false);
  assert.equal((await worker.result(job, 'advance', { nextPhase: 'wallet' })).accepted, true);
  job = await worker.activeJob();
  assert.equal(worker.tabs.get(job.tabId).url, 'https://freegg.app/wallet');
  assert.equal((await worker.result(job, 'done')).accepted, false);
  assert.equal((await worker.result(job, 'advance', { nextPhase: 'bonus' })).accepted, true);
  job = await worker.activeJob();
  assert.equal(job.phase, 'bonus');
  assert.equal((await worker.result(job, 'done', { message: 'Daily credit confirmed' })).accepted, true);
  const state = await worker.state();
  assert.equal(state.run.jobs[0].status, 'success');
  assert.equal(state.run.status, 'finished');
});

test('bonus phase is persisted before navigating to usage logs', { timeout: 4000 }, async () => {
  for (const siteId of ['freegg', 'agentrouter']) {
    const worker = await createWorker();
    await worker.message('START_RUN', { siteIds: [siteId] });
    await worker.result(await worker.activeJob(), 'advance', { nextPhase: 'login' });
    await worker.result(await worker.activeJob(), 'advance', { nextPhase: 'verify' });
    if (siteId === 'freegg') await worker.result(await worker.activeJob(), 'advance', {nextPhase: 'wallet'});
    await worker.result(await worker.activeJob(), 'advance', { nextPhase: 'bonus' });
    const navigation = worker.operations.find(operation => operation.type === 'tabs.update' && /usage-logs\/common|\/console\/log/.test(operation.details.url || ''));
    assert.ok(navigation, `${siteId} navigates to the credit verification page`);
    assert.equal(navigation.state.run.jobs[0].phase, 'bonus');
  }
});

test('Xingchi claim success starts the next site sequentially', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['xingchi', 'agentrouter'] });
  const first = await worker.activeJob();
  assert.equal(first.siteId, 'xingchi');
  assert.equal(first.phase, 'claim');
  assert.equal((await worker.result(first, 'done', { message: 'Already claimed today' })).accepted, true);
  const state = await worker.state();
  assert.equal(state.run.jobs.find(job => job.siteId === 'xingchi').status, 'success');
  assert.equal(state.run.jobs.filter(job => job.status === 'running').length, 1);
  assert.equal(state.run.jobs.find(job => job.status === 'running').siteId, 'agentrouter');
});

test('OpenMinds starts at the claim phase and completion advances to the next site', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['openminds', 'xingchi'] });
  const first = await worker.activeJob();
  assert.equal(first.siteId, 'openminds');
  assert.equal(first.phase, 'claim');
  assert.equal((await worker.result(first, 'advance', { nextPhase: 'login' })).accepted, false);
  assert.equal((await worker.result(first, 'done', { message: 'OpenMinds reward confirmed' })).accepted, true);
  const state = await worker.state();
  assert.equal(state.run.jobs.find(job => job.siteId === 'openminds').status, 'success');
  assert.equal(state.run.jobs.find(job => job.status === 'running').siteId, 'xingchi');
  assert.equal(worker.tabs.get(first.tabId).url, siteUrls.openminds);
});

test('12ZX API starts at the claim phase and completion advances to the next site', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['api12zx', 'xingchi'] });
  const first = await worker.activeJob();
  assert.equal(first.siteId, 'api12zx');
  assert.equal(first.phase, 'claim');
  assert.equal((await worker.result(first, 'advance', { nextPhase: 'login' })).accepted, false);
  assert.equal((await worker.result(first, 'done', { message: '12ZX check-in confirmed' })).accepted, true);
  const state = await worker.state();
  assert.equal(state.run.jobs.find(job => job.siteId === 'api12zx').status, 'success');
  assert.equal(state.run.jobs.find(job => job.status === 'running').siteId, 'xingchi');
});

test('TurboRouter resumes at the wallet after login, keeps claim attempts and continues the queue', async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', {siteIds: ['turborouter']});
  let job = await worker.activeJob();
  assert.equal(job.phase, 'claim');
  assert.equal(worker.tabs.get(job.tabId).url, siteUrls.turborouter);
  assert.equal((await worker.result(job, 'advance', {nextPhase: 'login'})).accepted, false);
  await worker.result(job, 'wait', {claimAttempted: true});
  await worker.result(job, 'manual', {message: 'Security check'});
  worker.tabs.get(job.tabId).url = 'https://turborouter.us.ci/dashboard';
  await worker.message('RESUME_JOB', {siteId: 'turborouter'});
  job = await worker.activeJob();
  assert.equal(job.phase, 'claim');
  assert.equal(job.claimAttempted, true);
  assert.equal(worker.tabs.get(job.tabId).url, siteUrls.turborouter);
  assert.equal((await worker.result(job, 'done')).accepted, true);
  await worker.message('START_RUN', {siteIds: ['turborouter', 'xingchi']});
  job = await worker.activeJob();
  worker.setNow(job.phaseStartedAt + 30_000);
  worker.chrome.alarms.onAlarm.emit({name: 'run-heartbeat'});
  assert.equal((await worker.activeJob()).siteId, 'xingchi');
  assert.match(worker.storage.run.jobs[0].message, /TurboRouter.*30 секунд/);
});

test('STOP_RUN cancels remaining jobs and ignores late page results', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg', 'xingchi'] });
  const previous = await worker.activeJob();
  const stopped = await worker.message('STOP_RUN');
  assert.equal(stopped.ok, true);
  assert.equal(stopped.run.status, 'stopped');
  assert.ok(stopped.run.jobs.every(job => job.status === 'cancelled'));
  assert.ok(worker.commands.some(command => command.tabId === previous.tabId && command.message.type === 'STOP_TASK'));
  const late = await worker.result(previous, 'advance', { nextPhase: 'login' });
  assert.equal(late?.accepted ?? false, false);
  assert.equal((await worker.state()).run.status, 'stopped');
});

test('manual authentication resumes verification while other sites can continue', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg', 'xingchi'] });
  await worker.result(await worker.activeJob(), 'advance', { nextPhase: 'login' });
  await worker.result(await worker.activeJob(), 'advance', { nextPhase: 'verify' });
  const auth = await worker.activeJob();
  assert.equal((await worker.result(auth, 'manual', { message: 'Finish GitHub login' })).accepted, true);
  const afterManual = await worker.state();
  assert.equal(afterManual.run.jobs.find(job => job.siteId === 'freegg').status, 'manual');
  const claim = await worker.activeJob();
  assert.equal(claim.siteId, 'xingchi');
  await worker.result(claim, 'done');
  const resumed = await worker.message('RESUME_JOB', { siteId: 'freegg' });
  assert.equal(resumed.ok, true);
  const resumedAuth = await worker.activeJob();
  assert.equal(resumedAuth.siteId, 'freegg');
  assert.equal(resumedAuth.phase, 'verify');
});

test('manual Xingchi task resumes claim rather than authentication', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['xingchi'] });
  await worker.result(await worker.activeJob(), 'manual', { message: 'Sign in to XingchiAPI' });
  const resumed = await worker.message('RESUME_JOB', { siteId: 'xingchi' });
  assert.equal(resumed.ok, true);
  assert.equal((await worker.activeJob()).phase, 'claim');
});

test('daily alarm skips a duplicate automatic run on the same local day', { timeout: 4000 }, async () => {
  const now = new Date(2026, 11, 15, 10, 0).getTime();
  const worker = await createWorker({
    settings: { enabledSites: ['xingchi'], autoRun: true, dailyTime: '09:00', catchUp: true },
    lastAutoDate: '2026-12-15',
  }, { now });
  worker.chrome.alarms.onAlarm.emit({ name: 'daily-run', scheduledTime: now });
  const state = await worker.state();
  assert.equal(state.run, null);
  assert.equal(worker.tabs.size, 0);
  assert.ok(worker.alarms.has('daily-run'));
});

test('OAuth popup is tracked only when its opener is the active site tab', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg'] });
  await worker.result(await worker.activeJob(), 'advance', { nextPhase: 'login' });
  await worker.result(await worker.activeJob(), 'advance', { nextPhase: 'verify' });
  const job = await worker.activeJob();
  const unrelated = { id: 998, openerTabId: 999, url: 'https://github.com/login', status: 'complete' };
  worker.tabs.set(unrelated.id, unrelated);
  worker.chrome.tabs.onCreated.emit(clone(unrelated));
  assert.equal((await worker.activeJob()).tabId, job.tabId);
  const popup = { id: 999, openerTabId: job.tabId, url: 'https://github.com/login', status: 'complete' };
  worker.tabs.set(popup.id, popup);
  worker.chrome.tabs.onCreated.emit(clone(popup));
  const updated = await worker.activeJob();
  assert.equal(updated.tabId, popup.id);
  assert.equal(updated.originalTabId, job.tabId);
});

test('startup catches up once and preserves the completed automatic run on repeated startup', { timeout: 4000 }, async () => {
  const worker = await createWorker({
    settings: { enabledSites: ['xingchi'], autoRun: true, dailyTime: '09:00', catchUp: true },
    lastAutoDate: '2026-12-14',
  });
  worker.chrome.runtime.onStartup.emit();
  const started = await worker.state();
  assert.equal(started.run.source, 'startup');
  assert.equal(worker.storage.lastAutoDate, '2026-12-15');
  await worker.result(await worker.activeJob(), 'done', { message: 'Claim confirmed' });
  worker.chrome.runtime.onStartup.emit();
  const repeated = await worker.state();
  assert.equal(repeated.run.id, started.run.id);
  assert.equal(repeated.run.status, 'finished');
  assert.equal(worker.tabs.size, 1);
  assert.equal(repeated.logs.filter(log => log.message === 'Ежедневный запуск.').length, 1);
});

test('startup does not catch up before the chosen time or when catch-up is disabled', { timeout: 4000 }, async () => {
  for (const options of [
    { catchUp: true, now: new Date(2026, 11, 15, 8, 59).getTime() },
    { catchUp: false, now: new Date(2026, 11, 15, 10, 0).getTime() },
  ]) {
    const worker = await createWorker({
      settings: { enabledSites: ['xingchi'], autoRun: true, dailyTime: '09:00', catchUp: options.catchUp },
      lastAutoDate: '2026-12-14',
    }, { now: options.now });
    worker.chrome.runtime.onStartup.emit();
    assert.equal((await worker.state()).run, null);
    assert.equal(worker.tabs.size, 0);
    assert.equal(worker.storage.lastAutoDate, '2026-12-14');
  }
});

test('12ZX timeout advances the queue even if the dashboard never loads', async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['api12zx', 'xingchi'] });
  const job = await worker.activeJob();
  worker.tabs.get(job.tabId).status = 'loading';
  worker.setNow(job.startedAt + 30_000);
  worker.chrome.alarms.onAlarm.emit({ name: 'run-heartbeat' });
  assert.equal((await worker.activeJob()).siteId, 'xingchi');
  assert.match(worker.storage.run.jobs[0].message, /загрузку Dashboard/);
  assert.equal((await worker.result(job, 'wait', {claimAttempted: true})).accepted, false);
});

test('12ZX allows time for confirmation after a late click but rejects duplicates', async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['api12zx'] });
  const job = await worker.activeJob();
  worker.setNow(job.startedAt + 25_000);
  assert.equal((await worker.result(job, 'wait', {claimAttempted: true})).accepted, true);
  worker.setNow(job.startedAt + 31_000);
  assert.equal((await worker.result(job, 'wait', {claimAttempted: true})).accepted, false);
  assert.ok(await worker.activeJob());
  worker.setNow(job.startedAt + 55_000);
  assert.equal((await worker.result(job, 'wait')).accepted, false);
  assert.equal(worker.storage.run.jobs[0].status, 'error');
  assert.match(worker.storage.run.jobs[0].message, /не подтвердил/);
});

test('job timeout persists an error and continues the remaining selected sites', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['xingchi', 'freegg'] });
  const first = await worker.activeJob();
  worker.setNow(first.deadline + 1);
  worker.chrome.alarms.onAlarm.emit({ name: 'run-heartbeat' });
  const state = await worker.state();
  const expired = state.run.jobs.find(job => job.id === first.id);
  assert.equal(expired.status, 'error');
  assert.match(expired.message, /Время ожидания истекло/);
  assert.equal(expired.finishedAt, first.deadline + 1);
  assert.equal(state.run.jobs.find(job => job.status === 'running').siteId, 'freegg');
  assert.equal(worker.storage.run.jobs[0].status, 'error');
});

test('FreeGG checks for delayed credits without repeating login if the wallet stalls', async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg'] });
  for (const nextPhase of ['login', 'verify', 'wallet']) {
    await worker.result(await worker.activeJob(), 'advance', {nextPhase});
  }
  const wallet = await worker.activeJob();
  worker.setNow(wallet.phaseStartedAt + 12_000);
  worker.chrome.alarms.onAlarm.emit({name: 'run-heartbeat'});
  const job = await worker.activeJob();
  assert.equal(job.phase, 'bonus');
  worker.setNow(job.bonusPageStartedAt + 10_000);
  await worker.result(job, 'wait');
  const urls = worker.operations.filter(op => op.type === 'tabs.update').map(op => op.details.url);
  const reloads = worker.operations.filter(op => op.type === 'tabs.reload');
  assert.equal(urls.length, 2);
  assert.equal(reloads.length, 1);
  assert.equal(reloads[0].url, urls[1]);
  assert.equal(new URL(reloads[0].url).searchParams.get('page'), '1');
  await worker.result(await worker.activeJob(), 'done');
  assert.equal(worker.storage.run.jobs[0].status, 'success');
});

test('FreeGG bonus pagination advances through ten pages and stops without a false success', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg'] });
  for (const nextPhase of ['login', 'verify', 'wallet', 'bonus']) {
    assert.equal((await worker.result(await worker.activeJob(), 'advance', { nextPhase })).accepted, true);
  }
  const initial = await worker.activeJob();
  worker.setNow(initial.bonusPageStartedAt + 10_000);
  await worker.result(initial, 'wait');
  for (let page = 1; page < 10; page++) {
    const job = await worker.activeJob();
    assert.equal(job.bonusPage, page);
    worker.setNow(job.bonusPageStartedAt + 10_000);
    assert.equal((await worker.result(job, 'wait', { message: 'Daily credit not visible yet' })).accepted, true);
    const advanced = await worker.activeJob();
    assert.equal(advanced.bonusPage, page + 1);
    assert.equal(new URL(worker.tabs.get(job.tabId).url).searchParams.get('page'), String(page + 1));
    const navigation = worker.operations.filter(operation => operation.type === 'tabs.update' && operation.details.url).at(-1);
    assert.equal(navigation.state.run.jobs[0].bonusPage, page + 1);
  }
  const last = await worker.activeJob();
  worker.setNow(last.bonusPageStartedAt + 10_000);
  assert.equal((await worker.result(last, 'wait')).accepted, true);
  const refreshed = await worker.activeJob();
  assert.equal(refreshed.bonusPage, 1);
  worker.setNow(refreshed.bonusPageStartedAt + 10_000);
  await worker.result(refreshed, 'wait');
  const ended = await worker.state();
  assert.equal(ended.run.status, 'finished');
  assert.equal(ended.run.jobs[0].status, 'error');
  assert.match(ended.run.jobs[0].message, /не подтверждено/);
  assert.equal(new URL(worker.tabs.get(last.tabId).url).searchParams.get('page'), '1');
});

test('FreeGG client-side search normalization and ensurePageInRange redirect do not cause an infinite reload loop', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg'] });
  for (const nextPhase of ['login', 'verify', 'wallet', 'bonus']) {
    assert.equal((await worker.result(await worker.activeJob(), 'advance', { nextPhase })).accepted, true);
  }
  let job = await worker.activeJob();
  const initialStartedAt = job.bonusPageStartedAt;
  const countNavs = () => worker.operations.filter(op => op.type === 'tabs.update' && op.details.url).length;
  const navsAfterBonusStart = countNavs();

  // Simulate TanStack Router stripping default page=1 on /usage-logs/common
  worker.tabs.get(job.tabId).url = 'https://freegg.app/usage-logs/common?pageSize=100';
  worker.chrome.tabs.onUpdated.emit(job.tabId, { url: 'https://freegg.app/usage-logs/common?pageSize=100', status: 'complete' });
  await worker.message('PAGE_READY', { siteId: 'freegg' }, worker.sender(job));
  assert.equal(countNavs(), navsAfterBonusStart, 'does not reload page 1 when router normalizes query string');
  assert.equal((await worker.activeJob()).bonusPageStartedAt, initialStartedAt);

  // First refresh page 1, then advance to page 2.
  worker.setNow(initialStartedAt + 10_000);
  await worker.result(job, 'wait');
  worker.setNow(initialStartedAt + 20_000);
  assert.equal((await worker.result(job, 'wait', { message: 'Still waiting' })).accepted, true);
  job = await worker.activeJob();
  assert.equal(job.bonusPage, 2);
  const navsOnPage2 = countNavs();
  assert.equal(navsOnPage2, navsAfterBonusStart + 2);

  // Simulate FreeGG ensurePageInRange(1) bouncing page=2 back to page 1 (removing page param)
  worker.setNow(initialStartedAt + 21_000);
  worker.tabs.get(job.tabId).url = 'https://freegg.app/usage-logs/common?pageSize=100';
  worker.chrome.tabs.onUpdated.emit(job.tabId, { url: 'https://freegg.app/usage-logs/common?pageSize=100', status: 'complete' });
  await worker.message('PAGE_READY', { siteId: 'freegg' }, worker.sender(job));
  assert.equal(countNavs(), navsOnPage2, 'does not enter infinite reload loop when ensurePageInRange resets page=2');
  job = await worker.activeJob();
  assert.equal(job.bonusExhausted, true);

  // Only one final refresh is allowed after a redirect.
  worker.setNow(job.bonusPageStartedAt + 10_000);
  assert.equal((await worker.result(job, 'wait', { message: 'Still waiting' })).accepted, true);
  job = await worker.activeJob();
  assert.equal(job.bonusPage, 1);
  worker.setNow(job.bonusPageStartedAt + 10_000);
  await worker.result(job, 'wait');
  const ended = await worker.state();
  assert.equal(ended.run.status, 'finished');
  assert.equal(ended.run.jobs[0].status, 'error');
  assert.equal(countNavs(), navsOnPage2 + 1);
});

test('persisted phase and tab survive worker suspension and continue without another login', { timeout: 4000 }, async () => {
  const firstWorker = await createWorker();
  await firstWorker.message('START_RUN', { siteIds: ['freegg'] });
  await firstWorker.result(await firstWorker.activeJob(), 'advance', { nextPhase: 'login' });
  await firstWorker.result(await firstWorker.activeJob(), 'advance', { nextPhase: 'verify' });
  const saved = await firstWorker.activeJob();
  const resumedWorker = await createWorker(clone(firstWorker.storage), {
    tabs: clone([...firstWorker.tabs.values()]), now: saved.phaseStartedAt + 2000,
  });
  const resumed = await resumedWorker.activeJob();
  assert.equal(resumed.id, saved.id);
  assert.equal(resumed.tabId, saved.tabId);
  assert.equal(resumed.phase, 'verify');
  const ready = await resumedWorker.message('PAGE_READY', { siteId: 'freegg' }, resumedWorker.sender(resumed));
  assert.equal(ready.active, true);
  assert.equal(resumedWorker.commands.at(-1).message.phase, 'verify');
  assert.equal(resumedWorker.tabs.size, 1);
  assert.equal((await resumedWorker.result(resumed, 'advance', { nextPhase: 'wallet' })).accepted, true);
  assert.equal((await resumedWorker.result(await resumedWorker.activeJob(), 'advance', { nextPhase: 'bonus' })).accepted, true);
  assert.equal((await resumedWorker.result(await resumedWorker.activeJob(), 'done', { message: 'Credit confirmed after suspension' })).accepted, true);
  assert.equal((await resumedWorker.state()).run.status, 'finished');
});

test('phase transitions cannot skip authentication, go backwards or change the claim flow', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg'] });
  for (const [phase, invalidNext, validNext] of [
    ['logout', ['verify', 'bonus', 'claim', undefined], 'login'],
    ['login', ['logout', 'bonus', 'claim'], 'verify'],
    ['verify', ['logout', 'login', 'claim', 'bonus'], 'wallet'],
    ['wallet', ['logout', 'login', 'claim', 'verify'], 'bonus'],
  ]) {
    const job = await worker.activeJob();
    assert.equal(job.phase, phase);
    for (const nextPhase of invalidNext) {
      assert.equal((await worker.result(job, 'advance', { nextPhase })).accepted, false);
      assert.equal((await worker.activeJob()).phase, phase);
    }
    assert.equal((await worker.result(job, 'advance', { nextPhase: validNext })).accepted, true);
  }
  await worker.message('STOP_RUN');
  await worker.message('START_RUN', { siteIds: ['xingchi'] });
  const claim = await worker.activeJob();
  for (const nextPhase of ['logout', 'login', 'verify', 'bonus']) {
    assert.equal((await worker.result(claim, 'advance', { nextPhase })).accepted, false);
  }
  assert.equal((await worker.activeJob()).phase, 'claim');
});

test('OPEN_SITE focuses the tracked OAuth tab without restarting its URL', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['freegg'] });
  await worker.result(await worker.activeJob(), 'advance', { nextPhase: 'login' });
  await worker.result(await worker.activeJob(), 'advance', { nextPhase: 'verify' });
  const job = await worker.activeJob();
  const githubUrl = 'https://github.com/login?return_to=%2Flogin%2Foauth%2Fauthorize';
  worker.tabs.get(job.tabId).url = githubUrl;
  const opened = await worker.message('OPEN_SITE', { siteId: 'freegg' });
  assert.equal(opened.ok, true);
  assert.equal(worker.tabs.get(job.tabId).active, true);
  assert.equal(worker.tabs.get(job.tabId).url, githubUrl);
  assert.equal(worker.tabs.size, 1);
});

test('bonus phase redirects off-log pages with a retry cap and does not hijack login pages', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['agentrouter'] });
  for (const nextPhase of ['login', 'verify', 'bonus']) {
    assert.equal((await worker.result(await worker.activeJob(), 'advance', { nextPhase })).accepted, true);
  }
  const job = await worker.activeJob();
  const logNavs = () => worker.operations.filter(op => op.type === 'tabs.update' && op.details.url === 'https://agentrouter.org/console/log').length;
  const initialNavs = logNavs();

  // If the tab lands back on /console during bonus phase, dispatch navigates to /console/log (up to 2 times).
  worker.tabs.get(job.tabId).url = 'https://agentrouter.org/console';
  await worker.message('PAGE_READY', { siteId: 'agentrouter' }, worker.sender(job));
  assert.equal(logNavs(), initialNavs + 1);

  worker.tabs.get(job.tabId).url = 'https://agentrouter.org/console';
  await worker.message('PAGE_READY', { siteId: 'agentrouter' }, worker.sender(job));
  assert.equal(logNavs(), initialNavs + 2);

  // Third drift is capped so it cannot loop forever.
  worker.tabs.get(job.tabId).url = 'https://agentrouter.org/console';
  await worker.message('PAGE_READY', { siteId: 'agentrouter' }, worker.sender(job));
  assert.equal(logNavs(), initialNavs + 2);

  // A login page during bonus phase is never hijacked by bonus navigation.
  const loginWorker = await createWorker();
  await loginWorker.message('START_RUN', { siteIds: ['agentrouter'] });
  for (const nextPhase of ['login', 'verify', 'bonus']) {
    assert.equal((await loginWorker.result(await loginWorker.activeJob(), 'advance', { nextPhase })).accepted, true);
  }
  const loginJob = await loginWorker.activeJob();
  const beforeLoginNavs = loginWorker.operations.filter(op => op.type === 'tabs.update' && op.details.url).length;
  loginWorker.tabs.get(loginJob.tabId).url = 'https://agentrouter.org/login';
  await loginWorker.message('PAGE_READY', { siteId: 'agentrouter' }, loginWorker.sender(loginJob));
  const afterLoginNavs = loginWorker.operations.filter(op => op.type === 'tabs.update' && op.details.url).length;
  assert.equal(afterLoginNavs, beforeLoginNavs);
});

test('RESUME_JOB recovers when the manual tab was closed and navigates claim sites back to target URL', { timeout: 4000 }, async () => {
  const worker = await createWorker();
  await worker.message('START_RUN', { siteIds: ['openminds'] });
  const job = await worker.activeJob();
  await worker.result(job, 'manual', { message: 'Sign in to OpenMinds' });
  worker.tabs.delete(job.tabId);
  const resumed = await worker.message('RESUME_JOB', { siteId: 'openminds' });
  assert.equal(resumed.ok, true);
  const active = await worker.activeJob();
  assert.equal(active.phase, 'claim');
  assert.notEqual(active.tabId, job.tabId);
  assert.equal(worker.tabs.get(active.tabId).url, siteUrls.openminds);

  const apiWorker = await createWorker();
  await apiWorker.message('START_RUN', { siteIds: ['api12zx'] });
  const apiJob = await apiWorker.activeJob();
  await apiWorker.result(apiJob, 'manual', { message: 'Sign in to 12ZX' });
  apiWorker.tabs.get(apiJob.tabId).url = 'https://api.12zx.net/profile';
  const apiResumed = await apiWorker.message('RESUME_JOB', { siteId: 'api12zx' });
  assert.equal(apiResumed.ok, true);
  assert.equal(apiWorker.tabs.get(apiJob.tabId).url, siteUrls.api12zx);
});

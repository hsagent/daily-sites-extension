const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { inspect } = require('../content/site-actions.js');

function page(html, url = 'https://freegg.app/dashboard/overview') {
  return new JSDOM(html, { url }).window.document;
}

const freeggProfile = '<button data-slot="dropdown-menu-trigger" aria-haspopup="menu" aria-expanded="false"><span data-slot="avatar">H</span></button>';
const routerProfile = '<button aria-haspopup="true"><span class="semi-avatar">G</span><span aria-label="chevron_down"></span></button>';
const card = contents => `<section><div><div><p>Daily Check-in</p><p>Earn your daily bonus.</p></div></div>${contents}</section>`;

test('already signed-out FreeGG advances to GitHub login', () => {
  const doc = page('<form><button>Continue with GitHub</button></form>', 'https://freegg.app/login');
  assert.equal(inspect('freegg', 'logout', doc).nextPhase, 'login');
});

test('FreeGG selects avatar menu instead of language and icon controls', () => {
  const doc = page('<button data-slot="dropdown-menu-trigger" aria-haspopup="menu">Change language</button><button data-slot="dropdown-menu-trigger" aria-haspopup="menu"><svg></svg></button>' + freeggProfile);
  const result = inspect('freegg', 'logout', doc);
  assert.equal(result.kind, 'action');
  assert.equal(result.element.textContent, 'H');
  assert.equal(result.nextPhase, undefined);
});

test('FreeGG supports observed initial-only avatar trigger', () => {
  const doc = page('<button data-slot="dropdown-menu-trigger" aria-haspopup="menu">Изменить язык</button><button data-slot="dropdown-menu-trigger" aria-haspopup="menu">H</button>');
  assert.equal(inspect('freegg', 'logout', doc).element.textContent, 'H');
});

test('observed Russian menu item advances before logout click', () => {
  const doc = page(freeggProfile + '<div role="menu"><div role="menuitem" data-variant="destructive">Выйти</div></div>');
  const result = inspect('freegg', 'logout', doc);
  assert.equal(result.kind, 'action');
  assert.equal(result.nextPhase, 'login');
  assert.equal(result.element.textContent, 'Выйти');
});

test('FreeGG Sign out confirmation is handled before looking for GitHub login', () => {
  const doc = page(freeggProfile + '<div role="dialog"><h2>Sign out</h2><p>Are you sure you want to sign out? You will need to sign in again to access your account.</p><button>Cancel</button><button>Sign out</button></div>');
  const result = inspect('freegg', 'login', doc);
  assert.equal(result.kind, 'action');
  assert.equal(result.element.textContent, 'Sign out');
  assert.equal(result.nextPhase, undefined);
});

test('hidden logout buttons and disabled items are excluded', () => {
  const doc = page(freeggProfile + '<div style="display:none"><button>Logout</button></div><div role="menuitem" aria-disabled="true">Выйти</div>');
  assert.equal(inspect('freegg', 'logout', doc).element.textContent, 'H');
});

test('multiple logout controls do not select an arbitrary element', () => {
  assert.equal(inspect('freegg', 'logout', page('<button>Logout</button><button>Выйти</button>')).kind, 'wait');
});

test('AgentRouter opens observed avatar menu and supports Chinese and English Quit logout', () => {
  const doc = page('<button aria-haspopup="true">Language</button>' + routerProfile, 'https://agentrouter.org/console');
  assert.equal(inspect('agentrouter', 'logout', doc).element.querySelector('.semi-avatar').textContent, 'G');
  doc.body.insertAdjacentHTML('beforeend', '<div class="semi-dropdown-menu"><div class="semi-dropdown-item" role="menuitem">退出登录</div></div>');
  assert.equal(inspect('agentrouter', 'logout', doc).nextPhase, 'login');
  doc.querySelector('.semi-dropdown-item').textContent = 'Quit';
  const english = inspect('agentrouter', 'logout', doc);
  assert.equal(english.nextPhase, 'login');
  assert.equal(english.element.textContent, 'Quit');
});

test('only a known system notice is dismissed', () => {
  const doc = page('<div role="dialog"><h2>System Notice</h2><button>Close Notice</button></div>' + routerProfile, 'https://agentrouter.org/console');
  assert.equal(inspect('agentrouter', 'logout', doc).element.textContent, 'Close Notice');
  doc.querySelector('h2').textContent = 'Accept Terms of Service';
  assert.equal(inspect('agentrouter', 'logout', doc).element.querySelector('.semi-avatar').textContent, 'G');
});

test('observed announcement with three close buttons prefers Close Notice', () => {
  const doc = page('<div role="dialog"><h2>System Notice</h2><button aria-label="close">close</button><button>Close Today</button><button>Close Notice</button></div>' + routerProfile, 'https://agentrouter.org/console');
  assert.equal(inspect('agentrouter', 'logout', doc).element.textContent, 'Close Notice');
});

test('Admin account deletion outside the profile dropdown is never selected', () => {
  const doc = page(routerProfile + '<main><button>注销</button></main><div class="semi-dropdown-menu"><div class="semi-dropdown-item" role="menuitem">退出登录</div></div>', 'https://agentrouter.org/console');
  const result = inspect('agentrouter', 'logout', doc);
  assert.equal(result.nextPhase, 'login');
  assert.equal(result.element.textContent, '退出登录');
  doc.querySelector('.semi-dropdown-menu').remove();
  assert.equal(inspect('agentrouter', 'logout', doc).element.querySelector('.semi-avatar').textContent, 'G');
});

test('login finds GitHub button and ignores repository footer links', () => {
  const doc = page('<button>Continue with GitHub</button><footer><a href="https://github.com/QuantumNous/new-api">GitHub</a></footer>', 'https://freegg.app/login');
  const result = inspect('freegg', 'login', doc);
  assert.equal(result.element.tagName, 'BUTTON');
  assert.equal(result.nextPhase, 'verify');
  doc.querySelector('button').remove();
  assert.equal(inspect('freegg', 'login', doc).kind, 'wait');
});

test('same-origin OAuth GitHub links are eligible but profile linking buttons are not', () => {
  const doc = page('<a href="/auth/github">GitHub</a>', 'https://freegg.app/login');
  assert.equal(inspect('freegg', 'login', doc).nextPhase, 'verify');
  const profile = page('<button>Link GitHub</button>', 'https://freegg.app/profile');
  assert.equal(inspect('freegg', 'login', profile).kind, 'wait');
});

test('observed FreeGG sign-in route and GitHub wording are supported', () => {
  const doc = page('<button>Continue with GitHub</button>', 'https://freegg.app/sign-in');
  assert.equal(inspect('freegg', 'logout', doc).nextPhase, 'login');
  assert.equal(inspect('freegg', 'login', doc).nextPhase, 'verify');
});

test('FreeGG disabled GitHub and observed legal-consent checkbox require manual action', () => {
  const doc = page('<button disabled>Continue with GitHub</button><div><button id="legal-consent" role="checkbox" aria-checked="false"></button><label for="legal-consent">I have read and agree to the <a href="/user-agreement">User Agreement</a> and the <a href="/privacy-policy">Privacy Policy</a>.</label></div>', 'https://freegg.app/sign-in');
  const original = doc.body.innerHTML;
  const result = inspect('freegg', 'login', doc);
  assert.equal(result.kind, 'manual');
  assert.match(result.message, /условий|конфиденциальности/u);
  assert.equal(result.element, undefined);
  assert.equal(doc.body.innerHTML, original);
  assert.equal(doc.querySelector('[role="checkbox"]').getAttribute('aria-checked'), 'false');
});

test('native unchecked legal input is detected but a remember-me checkbox is not', () => {
  const legal = page('<button disabled>Continue with GitHub</button><label><input type="checkbox">Я согласен с пользовательским соглашением и политикой конфиденциальности</label>', 'https://freegg.app/sign-in');
  assert.equal(inspect('freegg', 'login', legal).kind, 'manual');
  const remember = page('<button disabled>Continue with GitHub</button><label><input type="checkbox">Remember me</label><label>Privacy Policy</label>', 'https://freegg.app/sign-in');
  assert.equal(inspect('freegg', 'login', remember).kind, 'wait');
});

test('checked legal consent and disabled GitHub do not cause a false agreement blocker', () => {
  const doc = page('<button disabled>Continue with GitHub</button><input id="legal-consent" type="checkbox" checked><label for="legal-consent">User Agreement</label>', 'https://freegg.app/sign-in');
  assert.equal(inspect('freegg', 'login', doc).kind, 'wait');
});

test('login never treats the stale authenticated dashboard as successful', () => {
  assert.equal(inspect('freegg', 'login', page(freeggProfile)).kind, 'wait');
});

test('GitHub verification requires both cabinet route and authenticated profile', () => {
  assert.equal(inspect('freegg', 'verify', page('<h1>Overview</h1>')).kind, 'wait');
  assert.equal(inspect('freegg', 'verify', page(freeggProfile, 'https://freegg.app/pricing')).kind, 'wait');
  assert.equal(inspect('freegg', 'verify', page(freeggProfile)).nextPhase, 'wallet');
  assert.equal(inspect('freegg', 'wallet', page(freeggProfile)).kind, 'wait');
  assert.equal(inspect('freegg', 'wallet', page('<main>Кошелёк</main>', 'https://freegg.app/wallet')).nextPhase, 'bonus');
  assert.equal(inspect('agentrouter', 'verify', page(routerProfile, 'https://agentrouter.org/console')).nextPhase, 'bonus');
});

const todayContext = { todayKey: '2026-12-15' };

test('FreeGG success requires the observed daily allowance row for today', () => {
  const doc = page('<table><tbody><tr><td>2026-12-15 22:17:07</td><td>Пополнение</td><td>Daily allowance</td><td>＄20.000000</td></tr></tbody></table>', 'https://freegg.app/usage-logs/common?page=2&pageSize=100');
  const result = inspect('freegg', 'bonus', doc, todayContext);
  assert.equal(result.kind, 'done');
  assert.match(result.message, /\$20/u);
  assert.match(result.message, /уже начислен/u);
  const mobile = page('<div class="bg-card"><div class="border-b"><span>2026-12-15 09:00:05</span><span>Top-up</span><span>Daily allowance $20.000000</span></div></div>', 'https://freegg.app/usage-logs/common?pageSize=20');
  assert.equal(inspect('freegg', 'bonus', mobile, todayContext).kind, 'done');
});

test('AgentRouter daily check-in log confirms the observed $25 credit', () => {
  const doc = page('<table><tbody><tr class="semi-table-row"><td>2026-12-15 22:16:36</td><td>每日签到成功，增加额度 ＄25.000000 额度</td></tr></tbody></table>', 'https://agentrouter.org/console/log');
  const result = inspect('agentrouter', 'bonus', doc, todayContext);
  assert.equal(result.kind, 'done');
  assert.match(result.message, /\$25/u);
});

test('log proof accepts slash-separated dates and translated success wording', () => {
  const doc = page('<div role="row"><span>2026/12/15 22:16:36</span><span>Daily check-in successful, added quota $25.000000</span></div>', 'https://agentrouter.org/console/log');
  assert.equal(inspect('agentrouter', 'bonus', doc, todayContext).kind, 'done');
});

test('prior days, unrelated topups and unscoped body text do not prove the bonus', () => {
  const doc = page('<p>2026-12-15 Daily allowance ＄20.000000</p><table><tbody><tr><td>2026-12-14</td><td>Daily allowance ＄20.000000</td></tr><tr><td>2026-12-15</td><td>Recharge ＄20.000000</td></tr></tbody></table>', 'https://freegg.app/usage-logs/common');
  assert.equal(inspect('freegg', 'bonus', doc, todayContext).kind, 'wait');
});

test('hidden log rows, missing row dates and zero or negative credits are not confirmation', () => {
  const doc = page('<table><tbody><tr hidden><td>2026-12-15 Daily allowance ＄20.000000</td></tr><tr><td>Daily allowance ＄20.000000</td></tr><tr><td>2026-12-15 Daily allowance ＄0.000000</td></tr><tr><td>2026-12-15 Daily allowance -＄20.000000</td></tr></tbody></table>', 'https://freegg.app/usage-logs/common');
  assert.equal(inspect('freegg', 'bonus', doc, todayContext).kind, 'wait');
});

test('authenticated dashboard alone does not prove bonus and logs can be loading', () => {
  assert.equal(inspect('freegg', 'bonus', page(freeggProfile), todayContext).kind, 'wait');
  assert.equal(inspect('agentrouter', 'bonus', page('<main>Loading…</main>', 'https://agentrouter.org/console/log'), todayContext).kind, 'wait');
});

test('first-party additional authentication is handed to the user', () => {
  const doc = page('<form><input type="password"><button>Sign in</button></form>', 'https://freegg.app/login');
  assert.equal(inspect('freegg', 'verify', doc).kind, 'manual');
});

test('FreeGG sign-out confirmation stays in login phase before GitHub authorization', () => {
  const doc = page('<div role="alertdialog"><h2>Sign out</h2><p>Are you sure you want to sign out?</p><button>Cancel</button><button>Sign out</button></div>', 'https://freegg.app/dashboard/overview');
  const result = inspect('freegg', 'login', doc);
  assert.equal(result.kind, 'action');
  assert.equal(result.element.textContent, 'Sign out');
  assert.equal(result.nextPhase, undefined);
});

test('Xingchi claimed-today button is a success and is never clicked', () => {
  const doc = page(card('<button disabled>Claimed today</button>'), 'https://xingchiapi.com/dashboard');
  const result = inspect('xingchi', 'claim', doc);
  assert.equal(result.kind, 'done');
  assert.equal(result.element, undefined);
});

test('claim is scoped to Daily Check-in and requires the confirmation afterward', () => {
  const doc = page('<button>Claim</button>' + card('<button>Claim now</button>') + '<section><h2>Lottery</h2><button>Claim</button></section>', 'https://xingchiapi.com/dashboard');
  const result = inspect('xingchi', 'claim', doc);
  assert.equal(result.kind, 'action');
  assert.equal(result.element.textContent, 'Claim now');
  result.element.textContent = 'Claimed today';
  result.element.disabled = true;
  assert.equal(inspect('xingchi', 'claim', doc).kind, 'done');
});

test('disabled Claim is pending rather than successful', () => {
  const doc = page(card('<button disabled>Claim</button>'), 'https://xingchiapi.com/dashboard');
  assert.equal(inspect('xingchi', 'claim', doc).kind, 'wait');
});

test('missing check-in card does not click unrelated rewards', () => {
  const doc = page('<section><h2>Lottery</h2><button>Claim</button></section>', 'https://xingchiapi.com/dashboard');
  assert.equal(inspect('xingchi', 'claim', doc).kind, 'wait');
});

test('Chinese translated check-in card is supported', () => {
  const doc = page('<section><div><p>每日签到</p></div><button>立即签到</button></section>', 'https://xingchiapi.com/dashboard');
  assert.equal(inspect('xingchi', 'claim', doc).kind, 'action');
  doc.querySelector('button').textContent = '今日已签到';
  assert.equal(inspect('xingchi', 'claim', doc).kind, 'done');
});

test('observed amount-bearing English and Chinese claim labels are supported', () => {
  const english = page(card('<button>Check in for 300</button>'), 'https://xingchiapi.com/dashboard');
  assert.equal(inspect('xingchi', 'claim', english).kind, 'action');
  const chinese = page('<div class="card"><p>每日签到</p><button>签到领 300</button></div>', 'https://xingchiapi.com/dashboard');
  assert.equal(inspect('xingchi', 'claim', chinese).kind, 'action');
});

test('signed-out Xingchi requests manual sign-in', () => {
  const doc = page('<form><input type="password"><button>Sign in</button></form>', 'https://xingchiapi.com/login');
  assert.equal(inspect('xingchi', 'claim', doc).kind, 'manual');
});

function openMindsPage(frameContents, framePath = '/claim/') {
  const doc = page(`<iframe src="${framePath}"></iframe>`, 'https://openminds.one/custom/claim');
  const claimDoc = new JSDOM(frameContents, {url: 'https://openminds.one/claim/'}).window.document;
  Object.defineProperty(doc.querySelector('iframe'), 'contentDocument', {value: claimDoc});
  return doc;
}

test('OpenMinds claims a positive daily amount through its observed embedded form', () => {
  const doc = openMindsPage('<h2>每日免费额度</h2><span id="avail">可领 $8.03</span><div id="m1"></div><button id="b1">领取</button>');
  const result = inspect('openminds', 'claim', doc);
  assert.equal(result.kind, 'action');
  assert.equal(result.element.id, 'b1');
  assert.match(result.message, /\$8\.03/u);
});

test('OpenMinds already claimed state completes without another click', () => {
  const doc = openMindsPage('<h2>每日免费额度</h2><span id="avail">今日额度已补满</span><div id="m1">已领取</div><button id="b1" disabled>明天再来</button>');
  const result = inspect('openminds', 'claim', doc);
  assert.equal(result.kind, 'done');
  assert.equal(result.element, undefined);
  for (const label of ['Daily quota is full', 'Claimed today']) {
    const enDoc = openMindsPage(`<h2>Daily Free Quota</h2><span id="avail">${label}</span><button id="b1" disabled>Tomorrow</button>`);
    assert.equal(inspect('openminds', 'claim', enDoc).kind, 'done', label);
  }
});

test('OpenMinds requests manual login when redirected to login page or shown a login form', () => {
  assert.equal(inspect('openminds', 'claim', page('<form><input type="password"></form>', 'https://openminds.one/login')).kind, 'manual');
  assert.equal(inspect('openminds', 'claim', page('<form><input type="password"><button>Sign in</button></form>', 'https://openminds.one/custom/claim')).kind, 'manual');
});

test('OpenMinds waits for a positive amount and ignores unexpected iframe or page', () => {
  assert.equal(inspect('openminds', 'claim', openMindsPage('<h2>每日免费额度</h2><span id="avail">可领 $0.00</span><button id="b1">领取</button>')).kind, 'wait');
  assert.equal(inspect('openminds', 'claim', openMindsPage('<h2>每日免费额度</h2><span id="avail">可领 $8.03</span><button id="b1">领取</button>', '/other/')).kind, 'wait');
  assert.equal(inspect('openminds', 'claim', page('<iframe src="/claim/"></iframe>', 'https://openminds.one/dashboard')).kind, 'wait');
});

test('12ZX API check-in button is clicked and confirmed in Chinese or English', () => {
  const chinese = page('<button>全站签到</button>', 'https://api.12zx.net/dashboard');
  const result = inspect('api12zx', 'claim', chinese);
  assert.equal(result.kind, 'action');
  assert.equal(result.element.textContent, '全站签到');
  chinese.querySelector('button').textContent = '今日已签到';
  assert.equal(inspect('api12zx', 'claim', chinese).kind, 'done');
  const english = page('<button>Platform check-in</button>', 'https://api.12zx.net/dashboard');
  assert.equal(inspect('api12zx', 'claim', english).kind, 'action');
  english.querySelector('button').textContent = 'Checked in today';
  assert.equal(inspect('api12zx', 'claim', english).kind, 'done');
});

test('12ZX API waits for a disabled or unrelated button', () => {
  assert.equal(inspect('api12zx', 'claim', page('<button disabled>全站签到</button>', 'https://api.12zx.net/dashboard')).kind, 'wait');
  assert.equal(inspect('api12zx', 'claim', page('<button>Claim</button>', 'https://api.12zx.net/dashboard')).kind, 'wait');
  assert.equal(inspect('api12zx', 'claim', page('<button>全站签到</button>', 'https://api.12zx.net/login')).kind, 'manual');
});

test('12ZX detects an existing visible badge and ignores unrelated controls and hidden statuses', () => {
  const doc = page('<nav><button>Platform check-in</button></nav><main><button>Check-in history</button><button>签到记录</button><div hidden><svg></svg><span>Checked in today</span></div></main>', 'https://api.12zx.net/dashboard');
  assert.equal(inspect('api12zx', 'claim', doc).kind, 'wait');
  doc.querySelector('div').hidden = false;
  assert.equal(inspect('api12zx', 'claim', doc).kind, 'done');
});

test('12ZX API accepts labels with surrounding amount or status text', () => {
  const doc = page('<button>今日可领 立即签到 +10</button>', 'https://api.12zx.net/dashboard');
  assert.equal(inspect('api12zx', 'claim', doc).kind, 'action');
  doc.querySelector('button').textContent = '今日已签';
  assert.equal(inspect('api12zx', 'claim', doc).kind, 'done');
});

const turboCard = (button, extra = '') => '<main><div id="daily-free-credits"><div data-slot="card"><div><button aria-expanded="false"><h3>Daily free credits</h3><span>Claim once per UTC day.</span></button>' + button + '</div>' + extra + '</div></div><button>Buy paid credits</button></main>';

test('TurboRouter claims only in its daily credits card, including translated amount labels', () => {
  for (const text of ['Claim daily credits', 'Claim $20.00 free credits', '领取每日额度', '领取 $20 免费额度', '領取 $20 免費額度', 'Получить 20,00 $ бесплатных кредитов']) {
    const doc = page(turboCard('<button id="claim">' + text + '</button>'), 'https://turborouter.us.ci/wallet');
    const result = inspect('turborouter', 'claim', doc);
    assert.equal(result.kind, 'action', text);
    assert.equal(result.element.id, 'claim');
  }
});

test('TurboRouter confirms a checked-in button but ignores historical calendar tooltips', () => {
  for (const text of ['Checked in', '已签到', '已簽到', 'Зарегистрирован']) {
    const doc = page(turboCard('<button disabled>' + text + '</button>'), 'https://turborouter.us.ci/wallet');
    assert.equal(inspect('turborouter', 'claim', doc).kind, 'done');
  }
  const doc = page(turboCard('<button disabled>Loading...</button>', '<div role="tooltip">Checked in</div>'), 'https://turborouter.us.ci/wallet');
  assert.equal(inspect('turborouter', 'claim', doc).kind, 'wait');
});

test('TurboRouter ignores other wallet actions, hidden and ambiguous daily buttons', () => {
  for (const html of [
    '<main><button>Claim daily credits</button><button>Top up</button></main>',
    turboCard('<button disabled>Claim daily credits</button>'),
    turboCard('<button hidden>Claim daily credits</button>'),
    turboCard('<button>Claim daily credits</button><button>领取每日额度</button>')
  ]) assert.equal(inspect('turborouter', 'claim', page(html, 'https://turborouter.us.ci/wallet')).kind, 'wait');
  assert.equal(inspect('turborouter', 'claim', page(turboCard('<button>Checked in</button>'), 'https://turborouter.us.ci/dashboard')).kind, 'wait');
});

test('TurboRouter requests manual login, GitHub linkage or security checks and detects status failures', () => {
  const url = 'https://turborouter.us.ci/wallet';
  assert.equal(inspect('turborouter', 'claim', page('<form>Login</form>', 'https://turborouter.us.ci/sign-in?redirect=%2Fwallet')).kind, 'manual');
  assert.equal(inspect('turborouter', 'claim', page(turboCard('<button disabled>Claim daily credits</button>', '<p>Link your GitHub account to claim rewards.</p>'), url)).kind, 'manual');
  assert.equal(inspect('turborouter', 'claim', page(turboCard('<button disabled>Claim daily credits</button>') + '<div role="dialog"><h2>Security Check</h2><p>Please complete the security check to continue.</p></div>', url)).kind, 'manual');
  assert.equal(inspect('turborouter', 'claim', page(turboCard('<button disabled>Claim daily credits</button>', '<div role="status">Failed to fetch checkin status</div>'), url)).kind, 'error');
});

test('loading documents and unsupported phases never report success', () => {
  assert.equal(inspect('xingchi', 'claim', page('<main>Loading…</main>', 'https://xingchiapi.com/dashboard')).kind, 'wait');
  assert.equal(inspect('freegg', 'unknown', page('')).kind, 'error');
  assert.equal(inspect('unsupported', 'claim', page('')).kind, 'error');
});

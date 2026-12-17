'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const Core = require('../shared.js');
const Actions = require('../content/site-actions.js');
const source = fs.readFileSync(path.join(__dirname, '../content/content.js'), 'utf8');
function createContent(siteId, html, state = {}) {
  const dom = new JSDOM(html, {url: Core.siteById(siteId).url, runScripts: 'outside-only'});
  const {window} = dom;
  const messages = [];
  let receiver;
  let accepted = true;
  let clicked = 0;
  window.DailyCore = Core;
  window.SiteActions = Actions;
  window.chrome = {runtime: {id: 'extension-id', onMessage: {addListener(fn) { receiver = fn; }}, async sendMessage(message) {
    messages.push(message);
    return message.type === 'STEP_RESULT' ? {accepted} : {active: false};
  }}};
  window.document.querySelector('button')?.addEventListener('click', () => clicked++);
  window.eval(source);
  return {dom, messages, get clicked() { return clicked; }, setAccepted(value) { accepted = value; },
    async command(phase, extra = {}) {
      receiver({type: 'PAGE_COMMAND', siteId, jobId: 'job-1', phase, todayKey: '2026-12-15', ...state, ...extra}, {id: 'extension-id'}, () => {});
      await new Promise(resolve => setImmediate(resolve));
    }, stop() { receiver({type: 'STOP_TASK'}, {id: 'extension-id'}, () => {}); }};
}
test('claim clicks once and waits for actual Claimed today confirmation', async () => {
  const fixture = createContent('xingchi', '<section><p>Daily Check-in</p><button>Check in for 300</button></section>');
  try {
    await fixture.command('claim');
    assert.equal(fixture.clicked, 1);
    assert.equal(fixture.messages.find(m => m.type === 'STEP_RESULT').claimAttempted, true);
    await fixture.command('claim');
    assert.equal(fixture.clicked, 1);
    fixture.dom.window.document.querySelector('button').textContent = 'Claimed today';
    await fixture.command('claim');
    assert.equal(fixture.messages.filter(m => m.type === 'STEP_RESULT').at(-1).kind, 'done');
  } finally { fixture.dom.window.close(); }
});
test('12ZX replaces the clicked button with a non-interactive check-in badge', async () => {
  const fixture = createContent('api12zx', '<main><button><svg></svg><span>全站签到</span></button></main>');
  try {
    const button = fixture.dom.window.document.querySelector('button');
    button.addEventListener('click', () => {
      button.outerHTML = '<div><svg></svg><span>今日已签到</span></div>';
    });
    await fixture.command('claim');
    await fixture.command('claim', {claimAttempted: true});
    assert.equal(fixture.clicked, 1);
    assert.equal(fixture.messages.filter(m => m.type === 'STEP_RESULT').at(-1).kind, 'done');
  } finally { fixture.dom.window.close(); }
});
test('TurboRouter claims once and requires the site to confirm success', async () => {
  const fixture = createContent('turborouter', '<main><div id="daily-free-credits"><button>Claim $20 free credits</button></div></main>');
  try {
    await fixture.command('claim');
    await fixture.command('claim');
    assert.equal(fixture.clicked, 1);
    fixture.dom.window.document.querySelector('button').textContent = 'Checked in';
    await fixture.command('claim');
    assert.equal(fixture.messages.filter(m => m.type === 'STEP_RESULT').at(-1).kind, 'done');
  } finally { fixture.dom.window.close(); }
  const restored = createContent('turborouter', '<div id="daily-free-credits"><button>Claim daily credits</button></div>', {claimAttempted: true});
  try { await restored.command('claim'); assert.equal(restored.clicked, 0); }
  finally { restored.dom.window.close(); }
});

test('persisted claim attempt prevents a repeated click after a document reload', async () => {
  const fixture = createContent('xingchi', '<section><p>Daily Check-in</p><button>Check in for 300</button></section>', {claimAttempted: true});
  try { await fixture.command('claim'); assert.equal(fixture.clicked, 0); }
  finally { fixture.dom.window.close(); }
});
test('a rejected or stopped task cannot click a page control', async () => {
  const fixture = createContent('xingchi', '<section><p>Daily Check-in</p><button>Claim</button></section>');
  try { fixture.setAccepted(false); await fixture.command('claim'); assert.equal(fixture.clicked, 0); fixture.stop(); }
  finally { fixture.dom.window.close(); }
});
test('GitHub phase is acknowledged before the login click', async () => {
  const dom = new JSDOM('<button>Continue with GitHub</button>', {url: 'https://freegg.app/sign-in', runScripts: 'outside-only'});
  const events = [];
  let receiver;
  dom.window.DailyCore = Core;
  dom.window.SiteActions = Actions;
  dom.window.chrome = {runtime: {id: 'extension-id', onMessage: {addListener(fn) {receiver = fn;}}, async sendMessage(msg) {
    if (msg.type === 'STEP_RESULT') events.push(`persist:${msg.nextPhase}`);
    return msg.type === 'STEP_RESULT' ? {accepted: true} : {active: false};
  }}};
  dom.window.document.querySelector('button').addEventListener('click', () => events.push('click'));
  try {
    dom.window.eval(source);
    receiver({type: 'PAGE_COMMAND', siteId: 'freegg', jobId: 'job', phase: 'login'}, {id: 'extension-id'}, () => {});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, ['persist:verify', 'click']);
  } finally { dom.window.close(); }
});
test('hover-triggered AgentRouter profile dropdown receives hover/focus events and arms hover bridge', async () => {
  const html = '<button id="profile" aria-haspopup="true" aria-expanded="false"><span class="semi-avatar">G</span><span aria-label="chevron_down"></span></button>';
  const dom = new JSDOM(html, {url: 'https://agentrouter.org/console', runScripts: 'outside-only'});
  const events = [];
  let receiver;
  dom.window.DailyCore = Core;
  dom.window.SiteActions = Actions;
  dom.window.chrome = {runtime: {id: 'extension-id', onMessage: {addListener(fn) {receiver = fn;}}, async sendMessage(msg) {
    return msg.type === 'STEP_RESULT' ? {accepted: true} : {active: false};
  }}};
  dom.window.document.addEventListener('daily-sites-arm-hover', () => events.push('arm-hover'));
  const button = dom.window.document.getElementById('profile');
  for (const name of ['mouseover', 'mouseenter', 'focus', 'click']) {
    button.addEventListener(name, () => events.push(name));
  }
  try {
    dom.window.eval(source);
    receiver({type: 'PAGE_COMMAND', siteId: 'agentrouter', jobId: 'job-ar', phase: 'logout'}, {id: 'extension-id'}, () => {});
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(events.includes('arm-hover'));
    assert.ok(events.includes('mouseover'));
    assert.ok(events.includes('mouseenter'));
    assert.ok(events.includes('focus'));
    assert.ok(events.includes('click'));
    assert.equal(button.getAttribute('data-daily-sites-hover'), 'true');
  } finally { dom.window.close(); }
});

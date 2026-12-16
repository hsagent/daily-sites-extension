'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../content/oauth-bridge.js'), 'utf8');
function bridge(hostname = 'agentrouter.org') {
  const listeners = new Map();
  const opened = [];
  const redirected = [];
  function Element() {}
  Element.prototype.matches = function (selector) { return Boolean(this._matches?.[selector]); };
  const context = {Date, URL, Reflect, Element, document: {addEventListener(name, fn) {listeners.set(name, fn);}},
    location: {hostname, href: `https://${hostname}/login`, assign(url) {redirected.push(url);}},
    window: {open(...args) {opened.push(args); return 'popup';}}};
  vm.runInNewContext(source, context);
  return {...context, opened, redirected, Element, event(name) {listeners.get(name)?.();}};
}
test('only an armed AgentRouter GitHub OAuth open is routed into the same tab', () => {
  const page = bridge();
  const oauth = 'https://github.com/login/oauth/authorize?client_id=client&state=site-state';
  assert.equal(page.window.open(oauth), 'popup');
  page.event('daily-sites-arm-oauth');
  assert.equal(page.window.open('https://github.com/project/repository'), 'popup');
  assert.equal(page.window.open('https://github.com.evil.test/login/oauth/authorize'), 'popup');
  assert.equal(page.window.open(oauth), null);
  assert.deepEqual(page.redirected, [oauth]);
  assert.equal(page.window.open(oauth), 'popup');
});
test('stop disarms OAuth handling and the bridge is inactive on other hosts', () => {
  const page = bridge();
  page.event('daily-sites-arm-oauth');
  page.event('daily-sites-stop-oauth');
  assert.equal(page.window.open('https://github.com/login/oauth/authorize'), 'popup');
  assert.equal(page.redirected.length, 0);
  const other = bridge('freegg.app');
  other.event('daily-sites-arm-oauth');
  assert.equal(other.window.open('https://github.com/login/oauth/authorize'), 'popup');
});
test('armed hover bridge satisfies Semi UI :hover check only on marked trigger element', () => {
  const page = bridge();
  const trigger = Object.assign(new page.Element(), {hasAttribute(name) { return name === 'data-daily-sites-hover'; }});
  const other = Object.assign(new page.Element(), {hasAttribute() { return false; }});
  assert.equal(trigger.matches(':hover'), false);
  page.event('daily-sites-arm-hover');
  assert.equal(trigger.matches(':hover'), true);
  assert.equal(trigger.matches('.other'), false);
  assert.equal(other.matches(':hover'), false);
  page.event('daily-sites-stop-oauth');
  assert.equal(trigger.matches(':hover'), false);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../shared.js');
test('site URLs allow only exact HTTPS hosts', () => {
  assert.equal(Core.siteForUrl('https://freegg.app/dashboard').id, 'freegg');
  assert.equal(Core.siteForUrl('https://openminds.one/custom/claim').id, 'openminds');
  assert.equal(Core.siteById('openminds').url, 'https://openminds.one/custom/claim');
  assert.equal(Core.siteForUrl('https://api.12zx.net/dashboard').id, 'api12zx');
  assert.equal(Core.siteById('api12zx').url, 'https://api.12zx.net/dashboard');
  assert.equal(Core.siteForUrl('https://turborouter.us.ci/wallet').id, 'turborouter');
  assert.equal(Core.siteById('turborouter').url, 'https://turborouter.us.ci/wallet');
  assert.equal(Core.siteForUrl('https://turborouter.us.ci.evil.test/wallet'), undefined);
  for (const url of ['http://freegg.app/dashboard', 'https://freegg.app.evil.test/', 'https://evil.test/?freegg.app', 'broken']) assert.equal(Core.siteForUrl(url), undefined);
});
test('settings preserve disabled sites while rejecting unknown IDs and invalid times', () => {
  assert.deepEqual(Core.normalizeSettings({enabledSites: ['xingchi', 'evil', 'xingchi'], dailyTime: '24:00', autoRun: 'true'}), {enabledSites: ['xingchi'], dailyTime: '09:00', autoRun: false, catchUp: true});
  assert.deepEqual(Core.normalizeSettings({enabledSites: []}).enabledSites, []);
});
test('daily schedule rolls over a year at the configured local time', () => {
  const now = new Date(2026, 11, 31, 23, 59);
  const next = new Date(Core.nextDailyAt('09:00', now));
  assert.equal(next.getFullYear(), 2027);
  assert.equal(next.getMonth(), 0);
  assert.equal(next.getDate(), 1);
  assert.equal(next.getHours(), 9);
});
test('schedule today and catch-up do not run before the time or twice per local day', () => {
  const settings = Core.normalizeSettings({autoRun: true, dailyTime: '09:30'});
  assert.equal(Core.shouldCatchUp(settings, null, new Date(2026, 11, 15, 9, 29)), false);
  assert.equal(Core.shouldCatchUp(settings, null, new Date(2026, 11, 15, 9, 30)), true);
  assert.equal(Core.shouldCatchUp(settings, '2026-12-15', new Date(2026, 11, 15, 22)), false);
  assert.equal(Core.shouldCatchUp({...settings, catchUp: false}, null, new Date(2026, 11, 15, 22)), false);
});
test('success cannot bypass login and bonus verification transitions', () => {
  assert.equal(Core.validTransition('logout', 'verify', 'freegg'), false);
  assert.equal(Core.validTransition('login', 'verify', 'freegg'), true);
  assert.equal(Core.validTransition('verify', 'bonus', 'agentrouter'), true);
  assert.equal(Core.validTransition('claim', 'verify', 'xingchi'), false);
});
test('site metadata classifies auth and claim sites consistently', () => {
  assert.equal(Core.isClaimSite('freegg'), false);
  assert.equal(Core.isClaimSite('agentrouter'), false);
  for (const id of ['xingchi', 'openminds', 'api12zx', 'turborouter']) {
    assert.equal(Core.isClaimSite(id), true, id);
    assert.equal(Core.siteById(id).mode, 'claim', id);
  }
  assert.equal(Core.isClaimSite('unknown'), false);
});

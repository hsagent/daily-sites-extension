'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3) throw new Error('Manifest V3 is required');
const files = new Set([manifest.background.service_worker, manifest.action.default_popup]);
for (const script of manifest.content_scripts) for (const file of script.js) files.add(file);
for (const file of ['popup.css', 'popup.js']) files.add(file);
for (const file of files) {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`Missing extension file: ${file}`);
  if (file.endsWith('.js')) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, file)], {encoding: 'utf8'});
    if (result.status !== 0) throw new Error(result.stderr);
  }
}
const html = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');
if (/<script\b(?![^>]*\bsrc=)[^>]*>/i.test(html) || /\son[a-z]+\s*=/i.test(html)) throw new Error('Inline scripts are forbidden by extension CSP');
const allowed = new Set(['https://freegg.app/*', 'https://agentrouter.org/*', 'https://xingchiapi.com/*', 'https://openminds.one/*', 'https://api.12zx.net/*', 'https://turborouter.us.ci/*']);
if (manifest.host_permissions.length !== allowed.size || manifest.host_permissions.some(host => !allowed.has(host))) throw new Error('Unexpected host permission');
console.log(`Manifest and ${files.size} extension files checked.`);

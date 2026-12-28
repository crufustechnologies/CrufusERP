/** The panel files are served, and nothing private is */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const app = require('../src/app');
const { pool } = require('../src/db');
let server, base;
test.before(async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(async () => { server.close(); await pool.end(); });
test('panel opens without login, scripts only from the server itself', async () => {
  const r = await fetch(`${base}/`); assert.equal(r.status, 200); assert.match(await r.text(), /js\/app\.js/);
  const csp = r.headers.get('content-security-policy'); assert.match(csp, /script-src 'self'(;|$)/); assert.ok(!csp.includes('upgrade-insecure-requests'));
  const dir = path.join(__dirname, '..', 'public', 'js');
  for (const f of fs.readdirSync(dir)) {
    assert.match((await fetch(`${base}/js/${f}`)).headers.get('content-type'), /javascript/);
    for (const [, from] of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/from '\.\/([^']+)'/g)) assert.ok(fs.existsSync(path.join(dir, from)), `${f} -> ${from}`);
    assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(fs.readFileSync(path.join(dir, f), 'utf8')), `${f}: text must never become HTML`);
  }
});
test('private files are not reachable; unknown API stays JSON', async () => {
  for (const p of ['/.env', '/package.json', '/src/config.js', '/uploads/', '/..%2f.env', '/js/..%2f..%2fpackage.json']) assert.ok([403, 404].includes((await fetch(base + p)).status), p);
  const r = await fetch(`${base}/api/institutes`); assert.equal(r.status, 401); assert.match(r.headers.get('content-type'), /json/);
});

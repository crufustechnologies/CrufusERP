/** Shared by the test files that run after foundation.test.js */
const assert = require('node:assert/strict');
const app = require('../src/app');
const { pool } = require('../src/db');
let server, base;
const start = async () => { await new Promise((r) => { server = app.listen(0, r); }); base = `http://127.0.0.1:${server.address().port}`; };
const stop = async () => { server.close(); await pool.end(); };
const api = async (method, path, token, body, headers = {}) => {
  const form = body instanceof FormData;
  const r = await fetch(`${base}/api${path}`, { method, headers: { ...(form ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: form ? body : body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer()), text = buf.toString(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, buf, type: r.headers.get('content-type') };
};
const ok = (r, status = 200) => { assert.equal(r.status, status, typeof r.data === 'string' ? r.data.slice(0, 500) : JSON.stringify(r.data)); return r.data; };
const login = (username, password) => api('POST', '/auth/login', null, { username, password });
const PW = 'Test@123456';
/** first login + password change, returns the token */
async function enter(username, temp = PW) {
  const l = ok(await login(username, temp)); ok(await api('POST', '/auth/change-password', l.access_token, { old_password: temp, new_password: `New${PW}` }));
  return ok(await login(username, `New${PW}`)).access_token;
}
const file = (buf, name, fields = {}) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, String(v)); f.append('file', new Blob([buf]), name); return f; };
module.exports = { start, stop, api, ok, login, enter, file, pool, PW, assert };

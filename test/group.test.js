/** Step 0 part 2: Group Admin, Master Dashboard, global settings, versions, copy. Runs after foundation.test.js on the same database. */
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const { pool } = require('../src/db');
const { getSetting } = require('../src/lib/settings');

let server, base;
const S = {};
const api = async (method, path, token, body, headers = {}) => {
  const r = await fetch(base + '/api' + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data)); return r.data; };
const login = (username, password) => api('POST', '/auth/login', null, { username, password });
async function firstLogin(username, temp, pw) {
  const l = ok(await login(username, temp));
  ok(await api('POST', '/auth/change-password', l.access_token, { old_password: temp, new_password: pw }));
  return ok(await login(username, pw));
}
const open = async (token, school_id) => ok(await api('POST', '/auth/switch-school', token, { school_id })).access_token;
const val = async (token, key, session) => ok(await api('GET', '/settings', token, null, session ? { 'x-session-id': String(session) } : {})).find((s) => s.key === key);
const Y1 = { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' }, Y2 = { name: '2027-28', start_date: '2027-04-01', end_date: '2028-03-31' };

test.before(async () => { await new Promise((res) => { server = app.listen(0, res); }); base = `http://127.0.0.1:${server.address().port}`; });
test.after(async () => { server.close(); await pool.end(); });

test('CRUFUS creates a client, a Group Admin and the first school', async () => {
  S.platform = ok(await login('crufus.support', 'Support@12345')).access_token;
  S.org = ok(await api('POST', '/organizations', S.platform, { name: 'Trust One' }), 201).id;
  S.org2 = ok(await api('POST', '/organizations', S.platform, { name: 'Trust Two' }), 201).id;
  assert.equal((await api('POST', '/platform/schools', S.platform, { organization_id: S.org, school: { code: 'T1A', name: 'School A' }, session: Y1 })).status, 409, 'nobody would be admin');
  S.a = ok(await api('POST', '/platform/schools', S.platform, { organization_id: S.org, school: { code: 'T1A', name: 'School A', affiliation_no: 'AFF-1', established_on: '1998-07-01' }, session: Y1,
    admin: { username: 't1a.admin', full_name: 'Admin A', password: 'Temp@1234' } }), 201);
  assert.equal(S.a.school.affiliation_no, 'AFF-1');
  assert.equal(S.a.school.established_on, '1998-07-01');
  S.x = ok(await api('POST', '/platform/schools', S.platform, { organization_id: S.org2, school: { code: 'T2X', name: 'School X' }, session: Y1,
    admin: { username: 't2x.admin', full_name: 'Admin X', password: 'Temp@1234' } }), 201);
  ok(await api('POST', `/organizations/${S.org}/admins`, S.platform, { username: 'trust.one', full_name: 'Trust Owner', password: 'Temp@1234' }), 201);
  const l = await firstLogin('trust.one', 'Temp@1234', 'Trust@2026');
  S.group = l.access_token;
  assert.equal(l.landing, 'institutes');
  assert.equal(l.school, null);
  assert.deepEqual(l.schools.map((s) => s.code), ['T1A']);
  S.adminA = (await firstLogin('t1a.admin', 'Temp@1234', 'AdminA@2026')).access_token;
  S.adminX = (await firstLogin('t2x.admin', 'Temp@1234', 'AdminX@2026')).access_token;
});

test('Group Admin adds institutes only when CRUFUS allows, within the limit', async () => {
  const b = { school: { code: 'T1B', name: 'School B' }, session: Y1 };
  assert.equal((await api('POST', '/institutes', S.group, b)).status, 403);
  assert.equal((await api('PUT', `/organizations/${S.org}`, S.group, { can_add_schools: true })).status, 403, 'cannot allow himself');
  ok(await api('PUT', `/organizations/${S.org}`, S.platform, { can_add_schools: true, max_schools: 3 }));
  assert.equal((await api('POST', '/institutes', S.group, { ...b, organization_id: S.org2 })).status, 404, 'not into another client');
  S.b = ok(await api('POST', '/institutes', S.group, b), 201);
  assert.equal(S.b.admin_user_id, null);
  assert.equal((await api('POST', '/institutes', S.adminA, b)).status, 403);
});

test('Master Dashboard: own schools, session, modules, status; open and come back', async () => {
  const d = ok(await api('GET', '/institutes', S.group));
  assert.deepEqual(d.rows.map((r) => r.code), ['T1A', 'T1B']);
  assert.deepEqual(d.summary, { total: 2, active: 2, inactive: 0 });
  assert.equal(d.rows[0].current_session.name, '2026-27');
  assert.equal(d.rows[0].current_session.start_date, '2026-04-01');
  assert.equal(d.rows[0].active_modules, d.rows[0].total_modules);

  const inA = await open(S.group, S.a.school.id);
  assert.ok(ok(await api('GET', '/auth/me', inA)).is_owner);
  ok(await api('PUT', '/school/modules', inA, { modules: [{ code: 'transport', is_enabled: false }] }));
  const back = ok(await api('POST', '/auth/leave-school', inA));
  assert.equal(back.landing, 'institutes');
  const a = ok(await api('GET', '/institutes?q=t1a', back.access_token)).rows[0];
  assert.equal(a.active_modules, a.total_modules - 1);
  assert.ok(!a.modules.some((m) => m.code === 'transport'));

  assert.equal((await api('GET', '/institutes', S.adminA)).status, 403);
  assert.equal((await api('POST', '/auth/leave-school', S.adminA)).status, 403);
  assert.equal((await api('POST', '/auth/switch-school', S.group, { school_id: S.x.school.id })).status, 403);
  assert.ok(ok(await api('GET', '/institutes', S.platform)).total >= 3);

  ok(await api('PUT', `/platform/schools/${S.b.school.id}/status`, S.platform, { is_active: false }));
  assert.deepEqual(ok(await api('GET', '/institutes?status=inactive', S.group)).rows.map((r) => r.code), ['T1B']);
  ok(await api('PUT', `/platform/schools/${S.b.school.id}/status`, S.platform, { is_active: true }));
});

test('global setting reaches all schools; a school with its own value keeps it, or is overwritten if chosen', async () => {
  const url = `/organizations/${S.org}/settings`, key = 'print.footer_text';
  S.inB = await open(S.group, S.b.school.id);
  ok(await api('PUT', '/settings', S.inB, { values: { [key]: 'B own' } }));

  const p = ok(await api('POST', `${url}/preview`, S.group, { values: { [key]: 'Trust footer' } }));
  assert.deepEqual(p.kept_own_value.map((k) => [k.school_name, k.own_value]), [['School B', 'B own']]);
  assert.deepEqual(p.effect.filter((e) => e.value_changes).map((e) => [e.school_name, e.old_value, e.new_value]), [['School A', '', 'Trust footer']]);
  assert.equal((await val(S.adminA, key)).value, '', 'preview saves nothing');
  assert.equal(ok(await api('GET', `${url}/versions`, S.group)).total, 1);

  ok(await api('POST', `${url}/publish`, S.group, { values: { [key]: 'Trust footer' }, base_version: p.base_version }));
  assert.equal((await val(S.adminA, key)).value, 'Trust footer');
  const h = ok(await api('GET', `${url}/versions`, S.group)).rows[0].changes[0]; assert.deepEqual([h.old, h.new], [null, 'Trust footer'], 'history shows old and new value');
  assert.equal((await val(S.adminA, key)).source, 'global');
  assert.equal((await val(S.inB, key)).value, 'B own');
  assert.equal((await val(S.adminX, key)).value, '', 'other client not touched');
  assert.equal((await api('POST', `${url}/publish`, S.group, { values: { [key]: 'Z' }, base_version: p.base_version })).status, 409, 'old preview');
  assert.equal((await api('POST', `${url}/publish`, S.adminA, { values: { [key]: 'Z' }, base_version: 2 })).status, 403);
  assert.equal((await api('GET', `/organizations/${S.org2}/settings`, S.group)).status, 404);
  assert.ok(ok(await api('GET', '/activity?action=global_settings', S.adminA)).total >= 1);

  // same value, but now also replace B's own value
  ok(await api('POST', `${url}/publish`, S.group, { values: { [key]: 'Trust footer' }, base_version: 2, overwrite_school_ids: [S.b.school.id] }));
  assert.equal((await val(S.inB, key)).value, 'Trust footer');
  // B can still get its own value back from its history
  const v = ok(await api('GET', '/settings/versions', S.inB)).rows;
  assert.equal(v[0].kind, 'global_overwrite');
  ok(await api('POST', '/settings/restore', S.inB, { version_no: v[0].version_no - 1, base_version: v[0].version_no }));
  assert.equal((await val(S.inB, key)).value, 'B own');
  // and drop it again
  ok(await api('PUT', '/settings', S.inB, { reset: [key] }));
  assert.equal((await val(S.inB, key)).source, 'global');
});

test('setting from a chosen session; restore does not touch past sessions', async () => {
  const t = S.adminA, key = 'print.show_logo';
  const s1 = S.a.session_id, s2 = ok(await api('POST', '/sessions', t, Y2), 201).id;
  const p = ok(await api('POST', '/settings/preview', t, { values: { [key]: false }, effective_session_id: s2 }));
  assert.deepEqual(p.effect.map((e) => [e.session_name, e.old_value, e.new_value]), [['2027-28', true, false]]);
  const v = ok(await api('POST', '/settings/publish', t, { values: { [key]: false }, effective_session_id: s2, base_version: p.base_version, note: 'New stationery' }));
  assert.equal((await val(t, key, s1)).value, true);
  assert.equal((await val(t, key, s2)).value, false);
  assert.equal(await getSetting(S.a.school.id, key), true);
  assert.equal(await getSetting(S.a.school.id, key, undefined, s2), false);

  const w = ok(await api('POST', '/settings/preview', t, { values: { [key]: true } }));
  assert.equal(w.warnings[0].code, 'LATER_CHANGE_SCHEDULED');

  // correcting the start date of a session keeps its settings
  ok(await api('PUT', `/sessions/${s2}`, t, { ...Y2, start_date: '2027-04-10' }));
  assert.equal((await val(t, key, s2)).value, false);
  ok(await api('PUT', `/sessions/${s2}`, t, Y2));

  ok(await api('POST', '/settings/publish', t, { values: { 'academic.week_start_day': 'sun' }, base_version: v.version_no })); // year 1
  ok(await api('POST', `/sessions/${s2}/set-current`, t));
  assert.equal((await api('POST', '/settings/preview', t, { values: { [key]: true }, effective_session_id: s1 })).status, 400, 'past session');

  const r = ok(await api('POST', '/settings/restore/preview', t, { version_no: 1 }));
  assert.equal((await val(t, key)).value, false, 'preview saves nothing');
  ok(await api('POST', '/settings/restore', t, { version_no: 1, base_version: r.base_version }));
  assert.equal((await val(t, key, s2)).value, true);
  assert.equal((await val(t, 'academic.week_start_day', s2)).value, 'mon');
  assert.equal((await val(t, 'academic.week_start_day', s1)).value, 'sun', 'last year stays as it was');

  // restore the restore
  ok(await api('POST', '/settings/restore', t, { version_no: r.base_version, base_version: r.base_version + 1 }));
  assert.equal((await val(t, key, s2)).value, false);
  assert.equal((await api('POST', '/settings/restore', t, { version_no: 999, base_version: r.base_version + 2 })).status, 404);
  await assert.rejects(pool.query('DELETE FROM setting_version'), /append-only/);
});

test('group change that would alter a past / locked session needs confirmation; security works at once', async () => {
  const url = `/organizations/${S.org}/settings`;                 // A is in 2027-28, B still in 2026-27
  const base_version = ok(await api('GET', url, S.group)).version_no;
  const body = { values: { 'academic.session_start_month': 7 }, base_version };
  const r = await api('POST', `${url}/publish`, S.group, body);
  assert.equal(r.status, 409);
  assert.equal(r.data.error.details.closed_sessions_affected[0].session_name, '2026-27');
  ok(await api('POST', `${url}/publish`, S.group, { ...body, effective_from: '2027-04-01' }));
  assert.equal((await val(S.adminA, 'academic.session_start_month')).value, 7);
  assert.equal((await val(S.inB, 'academic.session_start_month')).value, 4);

  ok(await api('POST', `${url}/publish`, S.group, { values: { 'security.password_min_length': 12 }, effective_from: '2027-04-01', base_version: base_version + 1 }));
  assert.equal(await getSetting(S.b.school.id, 'security.password_min_length'), 12);
  assert.equal((await api('POST', `${url}/preview`, S.group, { values: { 'security.password_min_length': 1 } })).status, 400);
  ok(await api('POST', `${url}/restore`, S.group, { version_no: 1, base_version: base_version + 2, confirm_closed: true }));
  assert.equal(await getSetting(S.b.school.id, 'security.password_min_length'), 8);

  // locked current session: session settings closed, security still open
  ok(await api('POST', `/sessions/${S.b.session_id}/lock`, S.inB));
  assert.equal((await api('PUT', '/settings', S.inB, { values: { 'print.show_logo': false } })).status, 423);
  ok(await api('PUT', '/settings', S.inB, { values: { 'security.lock_minutes': 20 } }));
  ok(await api('POST', `/sessions/${S.b.session_id}/unlock`, S.inB));
});

test('new institute copies roles, permissions, modules, settings - never users', async () => {
  const inA = await open(S.group, S.a.school.id);
  const role = ok(await api('POST', '/roles', inA, { name: 'Exam Incharge', permissions: [{ module: 'exams', action: 'view', scope: 'assigned' }] }), 201);
  const lib = ok(await api('GET', '/roles', inA)).find((r) => r.name === 'Librarian');
  ok(await api('DELETE', `/roles/${lib.id}`, inA));
  ok(await api('PUT', '/settings', inA, { values: { 'general.date_format': 'DD-MM-YYYY' } }));

  const make = (from) => ({ school: { code: 'T1C', name: 'School C' }, session: Y1, copy_from: { school_id: from } });
  assert.equal((await api('POST', '/institutes', S.group, make(S.x.school.id))).status, 404, 'not from another client');
  S.c = ok(await api('POST', '/institutes', S.group, make(S.a.school.id)), 201);
  const inC = await open(S.group, S.c.school.id);
  const roles = ok(await api('GET', '/roles', inC));
  assert.ok(!roles.some((r) => r.name === 'Librarian'));
  const copy = roles.find((r) => r.name === 'Exam Incharge');
  assert.notEqual(copy.id, role.id);
  assert.deepEqual(ok(await api('GET', `/roles/${copy.id}`, inC)).permissions, [{ module: 'exams', action: 'view', scope: 'assigned' }]);
  assert.equal(ok(await api('GET', '/school/modules', inC)).find((m) => m.code === 'transport').is_enabled, false);
  assert.equal((await val(inC, 'general.date_format')).value, 'DD-MM-YYYY');
  assert.equal(ok(await api('GET', '/users', inC)).total, 0);
  // independent afterwards
  ok(await api('PUT', '/settings', inC, { values: { 'general.date_format': 'YYYY-MM-DD' } }));
  assert.equal((await val(inA, 'general.date_format')).value, 'DD-MM-YYYY');
  assert.equal((await api('POST', '/institutes', S.group, { ...make(S.a.school.id), school: { code: 'T1D', name: 'School D' } })).status, 409, 'limit 3 reached');
  S.inC = inC;
});

test('one login in two schools, and one school cannot take that login over', async () => {
  const rolesC = ok(await api('GET', '/roles', S.inC));
  const link = (t, username, role_ids = []) => api('POST', '/users/link', t, { username, role_ids });
  const u = ok(await api('POST', '/users', S.adminA, { username: 'shared.t', full_name: 'Shared Teacher', password: 'Shared@1234' }), 201);
  ok(await link(S.inC, 'shared.t', [rolesC.find((r) => r.name === 'Teacher').id]), 201);
  assert.equal((await link(S.inC, 'shared.t')).status, 409);
  assert.equal((await link(S.adminX, 'shared.t')).status, 404, 'other client cannot even find the user');
  assert.deepEqual((await firstLogin('shared.t', 'Shared@1234', 'Shared@2026')).schools.map((s) => s.code).sort(), ['T1A', 'T1C']);

  assert.equal((await api('POST', `/users/${u.id}/reset-password`, S.adminA, {})).status, 403);
  assert.equal((await api('POST', `/users/${u.id}/block`, S.adminA)).status, 403);
  ok(await api('POST', `/users/${u.id}/reset-password`, S.inC, {})); // Group Admin may
  ok(await api('DELETE', `/users/${u.id}`, S.adminA));               // removing from own school is fine
  assert.deepEqual(ok(await api('GET', '/users', S.inC)).rows.map((r) => r.username), ['shared.t']);
});

test('a user with only "users.edit" cannot take over a stronger login by resetting its password', async () => {
  const role = ok(await api('POST', '/roles', S.adminA, { name: 'User Desk', permissions: [{ module: 'users', action: 'view' }, { module: 'users', action: 'edit' }] }), 201);
  const principal = ok(await api('GET', '/roles', S.adminA)).find((r) => r.name === 'Principal');
  ok(await api('POST', '/users', S.adminA, { username: 'desk.a', full_name: 'Desk', password: 'Desk@1234567', role_ids: [role.id] }), 201);
  const p = ok(await api('POST', '/users', S.adminA, { username: 'principal.a', full_name: 'Principal', password: 'Princ@123456', role_ids: [principal.id] }), 201);
  const desk = (await firstLogin('desk.a', 'Desk@1234567', 'Desk@7654321')).access_token;
  assert.equal((await api('POST', `/users/${p.id}/reset-password`, desk, {})).status, 403);
});

test('Group Admin add / remove: immediate, protected, no school left without an admin', async () => {
  const url = `/organizations/${S.org}/admins`;
  const owner = ok(await api('GET', url, S.group))[0];
  assert.equal((await api('DELETE', `${url}/${owner.id}`, S.group)).status, 400, 'not himself');
  assert.equal((await api('DELETE', `${url}/${owner.id}`, S.platform)).status, 409, 'B and C have no School Admin');
  assert.equal((await api('POST', url, S.group, { existing_username: 't2x.admin' })).status, 404);

  const a = ok(await api('POST', url, S.group, { existing_username: 't1a.admin' }), 201);
  assert.equal((await api('GET', '/institutes', S.adminA)).status, 200, 'works without new login');
  const inB = await open(S.adminA, S.b.school.id);
  assert.equal((await api('GET', '/users', inB)).status, 200);
  ok(await api('DELETE', `${url}/${a.id}`, S.group));
  assert.equal((await api('GET', '/users', inB)).status, 401, 'access gone at once');
  assert.equal((await api('GET', '/institutes', S.adminA)).status, 403);

  const log = ok(await api('GET', `/organizations/${S.org}/activity?limit=200`, S.group)).rows.map((r) => r.action);
  for (const x of ['create', 'group_admin_add', 'group_admin_remove', 'publish', 'restore']) assert.ok(log.includes(x), x);
});

test('CRUFUS moves an old school under a client; switching a client off closes it', async () => {
  ok(await api('PUT', `/platform/schools/${S.x.school.id}/organization`, S.platform, { organization_id: S.org }));
  const inX = await open(S.group, S.x.school.id);
  assert.equal((await api('GET', '/users', inX)).status, 200);
  assert.equal((await api('GET', '/users', S.adminX)).status, 200, 'its own admin still works');
  ok(await api('PUT', `/organizations/${S.org}`, S.platform, { is_active: false }));
  assert.equal((await api('GET', '/users', S.adminX)).status, 401);
  assert.equal((await api('GET', '/institutes', S.group)).status, 403);
  ok(await api('PUT', `/organizations/${S.org}`, S.platform, { is_active: true }));
  assert.equal((await api('GET', '/users', S.adminX)).status, 200);
});

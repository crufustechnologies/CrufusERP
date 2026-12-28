/**
 * End-to-end test of Step 0 against a real PostgreSQL database.
 *   npm test      (needs .env with an EMPTY test database already migrated)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const { pool } = require('../src/db');

let server, base;
const api = async (method, path, { token, body, session } = {}) => {
  const r = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(session ? { 'x-session-id': String(session) } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};
const login = async (username, password, school_code) => (await api('POST', '/api/auth/login', { body: { username, password, school_code } }));

const S = {}; // shared state

test.before(async () => {
  await new Promise((res) => { server = app.listen(0, res); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await pool.end(); });

test('platform admin creates a school with first School Admin', async () => {
  const l = await login('crufus.support', 'Support@12345');
  assert.equal(l.status, 200);
  S.platform = l.data.access_token;
  const r = await api('POST', '/api/platform/schools', { token: S.platform, body: {
    school: { code: 'KBV', name: 'Kanchan Balika Vidyalaya', name_hi: 'कंचन बालिका विद्यालय', board: 'UP Board', district: 'Jaunpur', pincode: '222165' },
    session: { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' },
    admin: { username: 'kbv.admin', full_name: 'Santosh Gupta', mobile: '9452557367', password: 'Temp@1234' },
  } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  S.schoolId = r.data.school.id;
});

test('first login forces password change', async () => {
  const l = await login('kbv.admin', 'Temp@1234');
  assert.equal(l.status, 200);
  assert.equal(l.data.must_change_password, true);
  const blocked = await api('GET', '/api/roles', { token: l.data.access_token });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.error.code, 'PASSWORD_CHANGE_REQUIRED');
  const c = await api('POST', '/api/auth/change-password', { token: l.data.access_token, body: { old_password: 'Temp@1234', new_password: 'Kanchan@2026' } });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const l2 = await login('9452557367', 'Kanchan@2026'); // login with mobile also works
  assert.equal(l2.status, 200);
  S.admin = l2.data.access_token;
  S.adminRefresh = l2.data.refresh_token;
  const me = await api('GET', '/api/auth/me', { token: S.admin });
  assert.equal(me.data.is_owner, true);
  assert.equal(me.data.school.code, 'KBV');
  assert.ok(me.data.permissions['roles.edit']);
  S.adminId = me.data.user.id;
});

test('school sees starting roles and can build its own role', async () => {
  const roles = await api('GET', '/api/roles', { token: S.admin });
  assert.equal(roles.status, 200);
  const names = roles.data.map((r) => r.name);
  for (const n of ['School Admin', 'Principal', 'Teacher', 'Accountant', 'Office Clerk', 'Librarian', 'Student', 'Parent']) assert.ok(names.includes(n), n);
  S.ownerRole = roles.data.find((r) => r.is_owner).id;
  S.teacherRole = roles.data.find((r) => r.name === 'Teacher').id;

  const cat = await api('GET', '/api/permissions/catalogue', { token: S.admin });
  assert.equal(cat.status, 200);
  assert.ok(cat.data.modules.find((m) => m.code === 'students').actions.some((a) => a.action === 'import'));

  const r = await api('POST', '/api/roles', { token: S.admin, body: {
    name: 'Fee Clerk', name_hi: 'फ़ीस लिपिक',
    permissions: [{ module: 'fees', action: 'view' }, { module: 'fees', action: 'add' }, { module: 'fee_followup', action: 'view' }],
  } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  S.feeRole = r.data.id;

  const dup = await api('POST', '/api/roles', { token: S.admin, body: { name: 'fee clerk' } });
  assert.equal(dup.status, 409);
  const bad = await api('POST', '/api/roles', { token: S.admin, body: { name: 'X', permissions: [{ module: 'fees', action: 'fly' }] } });
  assert.equal(bad.status, 400);
});

test('school creates a user; permissions come from the role', async () => {
  const u = await api('POST', '/api/users', { token: S.admin, body: { username: 'ramesh', full_name: 'Ramesh Kumar', mobile: '9876543210', role_ids: [S.feeRole] } });
  assert.equal(u.status, 201, JSON.stringify(u.data));
  assert.ok(u.data.temporary_password);
  S.rameshId = u.data.id;
  const l = await login('ramesh', u.data.temporary_password);
  await api('POST', '/api/auth/change-password', { token: l.data.access_token, body: { old_password: u.data.temporary_password, new_password: 'Ramesh@123' } });
  S.ramesh = (await login('ramesh', 'Ramesh@123')).data.access_token;
  const me = await api('GET', '/api/auth/me', { token: S.ramesh });
  assert.deepEqual(Object.keys(me.data.permissions).sort(), ['fee_followup.view', 'fees.add', 'fees.view']);
  assert.equal((await api('GET', '/api/users', { token: S.ramesh })).status, 403);
});

test('change in role works immediately (no re-login)', async () => {
  const r = await api('PUT', `/api/roles/${S.feeRole}/permissions`, { token: S.admin, body: { permissions: [
    { module: 'fees', action: 'view' }, { module: 'fees', action: 'add' }, { module: 'fees', action: 'print' },
    { module: 'users', action: 'view' }, { module: 'roles', action: 'view' }, { module: 'roles', action: 'add' }, { module: 'roles', action: 'edit' },
    { module: 'students', action: 'view', scope: 'assigned' },
  ] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const me = await api('GET', '/api/auth/me', { token: S.ramesh });
  assert.equal(me.data.permissions['fees.print'], 'all');
  assert.equal(me.data.permissions['students.view'], 'assigned');
  assert.equal(me.data.permissions['fee_followup.view'], undefined);
  assert.equal((await api('GET', '/api/users', { token: S.ramesh })).status, 200);
});

test('nobody can give a permission they do not have', async () => {
  const esc = await api('POST', '/api/roles', { token: S.ramesh, body: { name: 'Power', permissions: [{ module: 'settings', action: 'edit' }] } });
  assert.equal(esc.status, 403);
  assert.deepEqual(esc.data.error.details.missing, ['settings.edit']);
  const wide = await api('POST', '/api/roles', { token: S.ramesh, body: { name: 'Wide', permissions: [{ module: 'students', action: 'view', scope: 'all' }] } });
  assert.equal(wide.status, 403, 'cannot give wider scope than own');
  const ok = await api('POST', '/api/roles', { token: S.ramesh, body: { name: 'Fee Helper', permissions: [{ module: 'fees', action: 'view' }] } });
  assert.equal(ok.status, 201);
  const own = await api('PUT', `/api/roles/${S.feeRole}/permissions`, { token: S.ramesh, body: { permissions: [{ module: 'fees', action: 'view' }] } });
  assert.equal(own.status, 403, 'cannot edit own role');
  const owner = await api('PUT', `/api/roles/${S.ownerRole}/permissions`, { token: S.admin, body: { permissions: [] } });
  assert.equal(owner.status, 403, 'School Admin role is fixed');
  const copyOwner = await api('POST', '/api/roles', { token: S.admin, body: { name: 'Copy', copy_from_role_id: S.ownerRole } });
  assert.equal(copyOwner.status, 400);
});

test('personal allow / deny', async () => {
  const r = await api('PUT', `/api/users/${S.rameshId}/overrides`, { token: S.admin, body: { overrides: [
    { module: 'fees', action: 'add', effect: 'deny' }, { module: 'visitors', action: 'view', effect: 'allow' }] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const me = await api('GET', '/api/auth/me', { token: S.ramesh });
  assert.equal(me.data.permissions['fees.add'], undefined);
  assert.equal(me.data.permissions['visitors.view'], 'all');
  const self = await api('PUT', `/api/users/${S.rameshId}/overrides`, { token: S.ramesh, body: { overrides: [] } });
  assert.equal(self.status, 403);
});

test('switching a module off removes it for everybody', async () => {
  assert.equal((await api('PUT', '/api/school/modules', { token: S.admin, body: { modules: [{ code: 'visitors', is_enabled: false }] } })).status, 200);
  const me = await api('GET', '/api/auth/me', { token: S.ramesh });
  assert.equal(me.data.permissions['visitors.view'], undefined);
  assert.equal((await api('PUT', '/api/school/modules', { token: S.admin, body: { modules: [{ code: 'roles', is_enabled: false }] } })).status, 400);
  await api('PUT', '/api/school/modules', { token: S.admin, body: { modules: [{ code: 'visitors', is_enabled: true }] } });
});

test('School Admin cannot be lost', async () => {
  const r = await api('PUT', `/api/users/${S.adminId}/roles`, { token: S.admin, body: { role_ids: [S.teacherRole] } });
  assert.equal(r.status, 409);
  assert.equal((await api('POST', `/api/users/${S.adminId}/block`, { token: S.admin })).status, 400);
  assert.equal((await api('DELETE', `/api/roles/${S.ownerRole}`, { token: S.admin })).status, 403);
  assert.equal((await api('DELETE', `/api/roles/${S.feeRole}`, { token: S.admin })).status, 409, 'role in use');
  // non-owner cannot touch the owner
  assert.equal((await api('POST', `/api/users/${S.adminId}/reset-password`, { token: S.ramesh })).status, 403);
});

test('block works immediately', async () => {
  assert.equal((await api('POST', `/api/users/${S.rameshId}/block`, { token: S.admin })).status, 200);
  assert.equal((await api('GET', '/api/auth/me', { token: S.ramesh })).status, 401);
  assert.equal((await login('ramesh', 'Ramesh@123')).status, 401);
  await api('POST', `/api/users/${S.rameshId}/unblock`, { token: S.admin });
  assert.equal((await login('ramesh', 'Ramesh@123')).status, 200);
});

test('wrong password locks the account', async () => {
  await api('PUT', '/api/settings', { token: S.admin, body: { values: { 'security.max_failed_logins': 3 } } });
  for (let i = 0; i < 3; i++) await login('ramesh', 'wrong-pass');
  assert.equal((await login('ramesh', 'Ramesh@123')).status, 401, 'locked even with right password');
  await api('POST', `/api/users/${S.rameshId}/reset-password`, { token: S.admin, body: { new_password: 'Reset@1234' } });
  const l = await login('ramesh', 'Reset@1234');
  assert.equal(l.status, 200);
  assert.equal(l.data.must_change_password, true);
});

test('settings: school controls values, unsafe values refused', async () => {
  const g = await api('GET', '/api/settings', { token: S.admin });
  assert.equal(g.data.find((s) => s.key === 'general.language').value, 'hi');
  assert.equal((await api('PUT', '/api/settings', { token: S.admin, body: { values: { 'general.language': 'en', 'security.password_min_length': 10 } } })).status, 200);
  assert.equal((await api('PUT', '/api/settings', { token: S.admin, body: { values: { 'security.password_min_length': 2 } } })).status, 400);
  assert.equal((await api('PUT', '/api/settings', { token: S.admin, body: { values: { 'general.language': 'fr' } } })).status, 400);
  const u = await api('POST', '/api/users', { token: S.admin, body: { username: 'short', full_name: 'Short Pw', password: 'Abc12345' } });
  assert.equal(u.status, 400, 'min length 10 now applies');
});

test('sessions: add, overlap refused, switch, lock', async () => {
  const a = await api('POST', '/api/sessions', { token: S.admin, body: { name: '2027-28', start_date: '2027-04-01', end_date: '2028-03-31' } });
  assert.equal(a.status, 201);
  const o = await api('POST', '/api/sessions', { token: S.admin, body: { name: 'bad-1', start_date: '2027-01-01', end_date: '2027-06-30' } });
  assert.equal(o.status, 409);
  assert.equal((await api('POST', `/api/sessions/${a.data.id}/set-current`, { token: S.admin })).status, 200);
  const me = await api('GET', '/api/auth/me', { token: S.admin });
  assert.equal(me.data.session.name, '2027-28');
  const old = me.data.sessions.find((s) => s.name === '2026-27');
  assert.equal((await api('POST', `/api/sessions/${old.id}/lock`, { token: S.admin })).status, 200);
  assert.equal((await api('PUT', `/api/sessions/${old.id}`, { token: S.admin, body: { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' } })).status, 423);
  const viaHeader = await api('GET', '/api/auth/me', { token: S.admin, session: old.id });
  assert.equal(viaHeader.data.session.status, 'locked');
});

test('refresh token rotation and reuse detection', async () => {
  const r1 = await api('POST', '/api/auth/refresh', { body: { refresh_token: S.adminRefresh } });
  assert.equal(r1.status, 200);
  const twin = await api('POST', '/api/auth/refresh', { body: { refresh_token: S.adminRefresh } });
  assert.equal(twin.status, 200, 'two tabs at the same moment');
  assert.equal((await api('GET', '/api/auth/me', { token: r1.data.access_token })).status, 200);
  await pool.query("UPDATE user_login_session SET rotated_at = now() - interval '1 minute' WHERE rotated_at IS NOT NULL");
  const reuse = await api('POST', '/api/auth/refresh', { body: { refresh_token: S.adminRefresh } });
  assert.equal(reuse.status, 401);
  const r2 = await api('POST', '/api/auth/refresh', { body: { refresh_token: r1.data.refresh_token } });
  assert.equal(r2.status, 401, 'all sessions revoked after reuse');
  assert.equal((await api('GET', '/api/auth/me', { token: S.admin })).status, 401, 'old access token refused too');
  S.admin = (await login('kbv.admin', 'Kanchan@2026')).data.access_token;
});

test('activity log records everything and cannot be edited', async () => {
  const rc = await api('PUT', `/api/users/${S.rameshId}/roles`, { token: S.admin, body: { role_ids: [S.feeRole, S.teacherRole] } });
  assert.equal(rc.status, 200, JSON.stringify(rc.data));
  const l = await api('GET', '/api/activity?limit=200', { token: S.admin });
  assert.equal(l.status, 200);
  const actions = new Set(l.data.rows.map((r) => r.action));
  for (const a of ['login', 'login_failed', 'create', 'permission_change', 'role_change', 'block', 'password_reset', 'lock']) assert.ok(actions.has(a), a);
  assert.ok(!JSON.stringify(l.data).includes('$2a$'), 'no password hashes in log');
  const csv = await api('GET', '/api/activity/export', { token: S.admin });
  assert.equal(csv.status, 200);
  assert.ok(String(csv.data).replace(/^\uFEFF/, '').startsWith('Date time'));
  await assert.rejects(pool.query('DELETE FROM activity_log'), /append-only/);
  assert.equal((await api('GET', '/api/activity', { token: S.ramesh })).status, 401);
});

test('another school cannot see this school', async () => {
  const r = await api('POST', '/api/platform/schools', { token: S.platform, body: {
    school: { code: 'GIS', name: 'Global International School' },
    session: { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' },
    admin: { username: 'gis.admin', full_name: 'Ashutosh', password: 'Temp@1234' } } });
  assert.equal(r.status, 201);
  const l = await login('gis.admin', 'Temp@1234');
  await api('POST', '/api/auth/change-password', { token: l.data.access_token, body: { old_password: 'Temp@1234', new_password: 'Global@2026' } });
  const g = (await login('gis.admin', 'Global@2026')).data.access_token;
  assert.equal((await api('GET', `/api/users/${S.rameshId}`, { token: g })).status, 404);
  assert.equal((await api('GET', `/api/roles/${S.feeRole}`, { token: g })).status, 404);
  assert.equal((await api('POST', '/api/auth/switch-school', { token: g, body: { school_id: Number(S.schoolId) } })).status, 403);
  assert.equal((await api('GET', '/api/platform/schools', { token: S.admin })).status, 403);
});

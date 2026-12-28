/** One user -> School Admin of many schools in one request */
const test = require('node:test');
const { start, stop, api, ok, enter, pool, PW, assert, login } = require('./helpers');
const S = {}, Y = { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' };
const url = () => `/organizations/${S.org}/school-admin-assignments`;
const assign = (user_id, school_ids, token = S.group) => api('POST', url(), token, { user_id, school_ids });
const school = async (org, code, admin) => ok(await api('POST', '/institutes', S.platform, { organization_id: org, school: { code, name: `School ${code}` }, session: Y, ...(admin ? { admin: { username: admin, full_name: admin, password: PW } } : {}) }), 201).school.id;
const links = async (u) => (await pool.query('SELECT us.school_id, us.is_active, r.is_owner, r.name FROM user_school us LEFT JOIN user_role ur ON ur.user_id = us.user_id AND ur.school_id = us.school_id LEFT JOIN role r ON r.id = ur.role_id WHERE us.user_id = $1 ORDER BY 1, 4', [u])).rows;
const open = async (t, id) => ok(await api('POST', '/auth/switch-school', t, { school_id: id })).access_token;
async function user(token, username, role) {
  const roles = ok(await api('GET', '/roles', token));
  return ok(await api('POST', '/users', token, { username, full_name: `${username} Kumar`, password: PW, role_ids: role ? [roles.find((r) => r.name === role).id] : [] }), 201).id;
}
test.before(start); test.after(stop);

test('setup: two clients, schools A B C and X', async () => {
  S.platform = ok(await login('crufus.support', 'Support@12345')).access_token;
  S.org = ok(await api('POST', '/organizations', S.platform, { name: 'Bulk Group' }), 201).id; S.other = ok(await api('POST', '/organizations', S.platform, { name: 'Other Group' }), 201).id;
  ok(await api('POST', `/organizations/${S.org}/admins`, S.platform, { username: 'bulk.group', full_name: 'Bulk Owner', password: PW }), 201);
  S.A = await school(S.org, 'BA', 'ba.admin'); S.B = await school(S.org, 'BB'); S.C = await school(S.org, 'BC'); S.X = await school(S.other, 'BX', 'bx.admin');
  S.group = await enter('bulk.group'); S.adminA = await enter('ba.admin'); S.adminX = await enter('bx.admin');
  S.ravi = await user(S.adminA, 'ravi', 'Teacher'); S.raviToken = await enter('ravi');
  S.stranger = await user(S.adminX, 'ravi.x');
});
test('search shows only this group\'s people and schools', async () => {
  const r = ok(await api('GET', `/organizations/${S.org}/users?q=ravi`, S.group));
  assert.deepEqual(r.rows.map((u) => u.username), ['ravi']);
  assert.deepEqual(r.rows[0].schools, [{ school_id: S.A, code: 'BA', name: 'School BA', membership_active: true, is_school_admin: false }]);
  assert.equal(ok(await api('GET', `/organizations/${S.org}/users?q=%25`, S.group)).total, 0, '% is not a wildcard');
  assert.equal((await api('GET', `/organizations/${S.other}/users`, S.group)).status, 404);
  assert.equal((await api('GET', `/organizations/${S.org}/users`, S.adminA)).status, 403);
  assert.deepEqual(ok(await api('GET', `/institutes?organization_id=${S.org}&status=active`, S.group)).rows.map((s) => s.code), ['BA', 'BB', 'BC']);
});
test('A + B in one request: existing role kept, C stays closed, not a Group Admin, old login works', async () => {
  const hash = (await pool.query('SELECT password_hash FROM app_user WHERE id = $1', [S.ravi])).rows[0].password_hash;
  const r = ok(await assign(S.ravi, [S.B, S.A, S.B]));
  assert.deepEqual(r.assigned.map((s) => s.code), ['BA', 'BB']); assert.deepEqual(r.already_assigned, []);
  assert.deepEqual((await links(S.ravi)).map((x) => [x.school_id, x.name]), [[S.A, 'School Admin'], [S.A, 'Teacher'], [S.B, 'School Admin']]);
  // the token from before the assignment is enough
  assert.ok(ok(await api('GET', '/auth/me', S.raviToken)).is_owner);
  assert.equal((await api('GET', '/users', await open(S.raviToken, S.B))).status, 200);
  assert.equal((await api('POST', '/auth/switch-school', S.raviToken, { school_id: S.C })).status, 403);
  assert.equal((await api('GET', '/institutes', S.raviToken)).status, 403);
  assert.equal((await pool.query('SELECT 1 FROM organization_admin WHERE user_id = $1', [S.ravi])).rowCount, 0);
  const u = (await pool.query("SELECT password_hash FROM app_user WHERE username = 'ravi'")).rows; assert.equal(u.length, 1); assert.equal(u[0].password_hash, hash);
  const log = ok(await api('GET', `/organizations/${S.org}/activity`, S.group)).rows.filter((x) => x.action === 'school_admin_assign');
  assert.deepEqual(log.map((x) => x.school_name).sort(), ['School BA', 'School BB']); assert.equal(log[0].full_name, 'Bulk Owner'); assert.ok(log[0].created_at);
});
test('repeat: nothing new; already in A -> only C is new', async () => {
  const n = async () => (await pool.query("SELECT count(*)::int AS n FROM activity_log WHERE action = 'school_admin_assign'")).rows[0].n, before = await n();
  const again = ok(await assign(S.ravi, [S.A, S.B])); assert.deepEqual([again.assigned.length, again.already_assigned.length], [0, 2]); assert.equal(await n(), before);
  const u = await user(S.adminA, 'part.one', 'School Admin'); const r = ok(await assign(u, [S.A, S.C]));
  assert.deepEqual([r.assigned.map((s) => s.code), r.already_assigned.map((s) => s.code)], [['BC'], ['BA']]);
});
test('same request many times together: no error, no double rows', async () => {
  const u = await user(S.adminA, 'fast.user', 'Teacher'), all = await Promise.all([[S.A, S.B, S.C], [S.C, S.B, S.A], [S.B, S.C], [S.A, S.C], [S.C, S.A, S.B]].map((s) => assign(u, s)));
  for (const r of all) ok(r);
  assert.equal(all.flatMap((r) => r.data.assigned).length, 3); assert.equal((await links(u)).filter((x) => x.is_owner).length, 3);
});
test('who may not call it', async () => {
  assert.equal((await assign(S.ravi, [S.C], S.adminA)).status, 403, 'School Admin'); assert.equal((await assign(S.ravi, [S.C], S.raviToken)).status, 403, 'himself');
  assert.equal((await assign(S.ravi, [S.C], null)).status, 401);
  ok(await api('POST', `/organizations/${S.other}/admins`, S.platform, { username: 'other.group', full_name: 'Other Owner', password: PW }), 201);
  assert.equal((await assign(S.ravi, [S.C], await enter('other.group'))).status, 404, 'Group Admin of another client');
  for (const b of [{ user_id: S.ravi, school_ids: [] }, { user_id: S.ravi }, { user_id: 'x', school_ids: [S.C] }]) assert.equal((await api('POST', url(), S.group, b)).status, 400);
});
test('cross-group user or school, inactive school, blocked user / membership: refused and nothing is saved', async () => {
  const same = async (u, fn) => { const before = await links(u), logs = (await pool.query('SELECT count(*) FROM activity_log WHERE action = $1', ['school_admin_assign'])).rows[0].count; const r = await fn(); assert.deepEqual(await links(u), before); assert.equal((await pool.query('SELECT count(*) FROM activity_log WHERE action = $1', ['school_admin_assign'])).rows[0].count, logs); return r; };
  assert.equal((await same(S.stranger, () => assign(S.stranger, [S.C]))).status, 404);
  assert.equal((await assign(999999, [S.C])).data.error.message, (await assign(S.stranger, [S.C])).data.error.message, 'cannot be told apart from "does not exist"');
  const u = await user(S.adminA, 'roll.back', 'Teacher');
  const cross = await same(u, () => assign(u, [S.A, S.B, S.X])); assert.equal(cross.status, 404); assert.deepEqual(cross.data.error.details.schools, [{ school_id: S.X, reason: 'SCHOOL_NOT_IN_GROUP' }]);
  ok(await api('PUT', `/platform/schools/${S.C}/status`, S.platform, { is_active: false }));
  const off = await same(u, () => assign(u, [S.A, S.B, S.C])); assert.equal(off.status, 409); assert.equal(off.data.error.details.schools[0].reason, 'SCHOOL_INACTIVE');
  ok(await api('PUT', `/platform/schools/${S.C}/status`, S.platform, { is_active: true }));

  const inB = await open(S.group, S.B); ok(await api('POST', '/users/link', inB, { username: 'roll.back' }), 201); ok(await api('DELETE', `/users/${u}`, inB));
  const m = await same(u, () => assign(u, [S.A, S.B])); assert.equal(m.status, 409); assert.equal(m.data.error.details.schools[0].reason, 'MEMBERSHIP_INACTIVE');

  ok(await api('POST', `/users/${u}/block`, S.adminA)); const b = await same(u, () => assign(u, [S.A])); assert.equal(b.status, 409); assert.equal(b.data.error.details.reason, 'USER_BLOCKED');
  assert.equal((await pool.query('SELECT status FROM app_user WHERE id = $1', [u])).rows[0].status, 'blocked');
});
test('a database error at the last school undoes the first ones too', async () => {
  const u = await user(S.adminA, 'db.fail', 'Teacher'), before = await links(u);
  await pool.query(`CREATE FUNCTION test_fail() RETURNS trigger AS $$ BEGIN IF NEW.school_id = ${S.C} THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql; CREATE TRIGGER t_fail BEFORE INSERT ON activity_log FOR EACH ROW EXECUTE FUNCTION test_fail()`);
  const err = console.error; console.error = () => {}; let r;
  try { r = await assign(u, [S.A, S.B, S.C]); } finally { console.error = err; await pool.query('DROP TRIGGER t_fail ON activity_log; DROP FUNCTION test_fail()'); }
  assert.equal(r.status, 500); assert.deepEqual(await links(u), before);
  assert.equal(ok(await assign(u, [S.A, S.B, S.C])).assigned.length, 3);
});

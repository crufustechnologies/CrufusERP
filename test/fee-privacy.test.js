/** Student and parent logins must never see the receipts of other students */
const test = require('node:test');
const { start, stop, api, ok, enter, login, pool, PW, assert } = require('./helpers');
test.before(start); test.after(stop);

test('fee receipts: student and parent logins cannot open the school list', async () => {
  const p = ok(await login('crufus.support', 'Support@12345')).access_token;
  ok(await api('POST', '/platform/schools', p, { school: { code: 'FPR', name: 'Fee Privacy School' }, session: { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' }, admin: { username: 'fpr.admin', full_name: 'Admin', password: PW } }), 201);
  const admin = await enter('fpr.admin'), roles = ok(await api('GET', '/roles', admin)), role = (n) => roles.find((r) => r.name === n).id;
  const user = async (username, name, user_type) => { ok(await api('POST', '/users', admin, { username, full_name: username, password: PW, user_type, role_ids: [role(name)] }), 201); return enter(username); };
  // the panel creates a parent login without user_type, so the role alone must protect it
  const logins = { parent: await user('fpr.parent', 'Parent'), student: await user('fpr.student', 'Student', 'student') };
  for (const [who, token] of Object.entries(logins)) {
    assert.equal(ok(await api('GET', '/auth/me', token)).permissions['fees.view'], 'own', who);
    assert.equal((await api('GET', '/receipts', token)).status, 403, who);
    assert.equal((await api('GET', '/receipts/export', token)).status, 403, who);
  }
  ok(await api('GET', '/receipts', await user('fpr.accounts', 'Accountant')));
  // second lock: even if a school gives the whole list to the role by mistake
  await pool.query("UPDATE role_permission SET scope = 'all' WHERE role_id = $1", [role('Student')]);
  await pool.query("UPDATE school SET perm_version = perm_version + 1 WHERE code = 'FPR'");
  assert.equal((await api('GET', '/receipts', logins.student)).status, 403);
});

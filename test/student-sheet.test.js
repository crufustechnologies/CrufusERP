/** Points of the client's admission sheet: new/old, grid, pickup -> route, result, rights by status, regulation */
const test = require('node:test');
const { start, stop, api, ok, enter, login, PW, assert } = require('./helpers');
const S = {}, Y = { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' };
const opt = async (t) => ok(await api('GET', `/masters/${t}/options`, S.a)), code = async (t, c) => (await opt(t)).find((x) => x.code === c).id;
let n = 0; const admit = async (cls, v = {}, more = {}) => api('POST', '/students', S.a, { class_id: await code('class', cls), values: { name_en: `Kid ${++n}`, dob: '2010-01-01', gender: await code('gender', 'female'), father_name: 'F', mother_name: 'M', mobile: '9876500001', ...v }, ...more });
const get = async (id) => ok(await api('GET', `/students/${id}`, S.a));
test.before(start); test.after(stop);
test('setup', async () => {
  const p = ok(await login('crufus.support', 'Support@12345')).access_token; ok(await api('POST', '/platform/schools', p, { school: { code: 'SH', name: 'Sheet School' }, session: Y, admin: { username: 'sh.admin', full_name: 'Admin', password: PW } }), 201); S.a = await enter('sh.admin');
  ok(await api('PUT', '/settings', S.a, { values: { 'students.verify_by_other': false } }));
});
test('new / old and session of admission', async () => {
  const o = ok(await admit('5', {}, { is_new: false }), 201), w = ok(await admit('5'), 201); let d = await get(o.id); assert.equal(d.enrollment.is_new, false); assert.equal(d.admission_session, '2026-27'); assert.equal((await get(w.id)).enrollment.is_new, true);
  assert.deepEqual(ok(await api('GET', '/students?is_new=false', S.a)).rows.map((r) => r.id), [o.id]); ok(await api('PUT', `/students/${o.id}`, S.a, { is_new: true })); assert.equal((await get(o.id)).enrollment.is_new, true); ok(await api('PUT', `/students/${o.id}`, S.a, { values: { mobile: '9876500002' } })); assert.equal((await get(o.id)).enrollment.is_new, true);
});
test('grid: chosen columns, search in them, marked students only', async () => {
  const hindu = await code('religion', 'hindu'), x = ok(await admit('5', { religion: hindu, name_hi: 'आशा', height_cm: 140 }), 201), r = ok(await api('GET', `/students?columns=religion,age,height_cm&filters=${encodeURIComponent(JSON.stringify({ religion: hindu, name_hi: 'आशा', dob: '2010-01-01' }))}`, S.a)); assert.equal(r.total, 1); assert.equal(r.rows[0].display.religion, 'Hindu'); assert.equal(r.rows[0].display.height_cm, '140'); assert.match(r.rows[0].display.age, /years/);
  assert.equal(ok(await api('GET', `/students?ids=${x.id},999999`, S.a)).total, 1); assert.equal((await api('GET', '/students?ids=1;drop', S.a)).status, 400); assert.equal((await api('GET', '/students?columns=nothing', S.a)).status, 400); const p = ok(await api('GET', `/students/print?ids=${x.id}&columns=religion`, S.a)); assert.match(p, /Hindu/); assert.equal((p.match(/<tr>/g) || []).length, 2); assert.match(p, /font:14pt/);
});
test('pickup point gives route and KM', async () => {
  const add = async (t, b) => ok(await api('POST', `/masters/${t}/items`, S.a, b), 201).id, r1 = await add('route', { name_en: 'Route 1' }), r2 = await add('route', { name_en: 'Route 2' }), stop1 = await add('stop', { name_en: 'Badlapur Chowk', parent_id: r2, extra: { distance_km: 7.5 } });
  const s = await get(ok(await admit('5', { transport: true, pickup_point: stop1 }), 201).id); assert.deepEqual([s.values.transport_route, s.values.transport_distance], [r2, 7.5]); const t = await get(ok(await admit('5', { transport: true, transport_route: r1, pickup_point: stop1 }), 201).id); assert.equal(t.values.transport_route, r2, 'a wrong route is corrected'); assert.equal((await get(ok(await admit('5', { transport: false, pickup_point: stop1 }), 201).id)).values.pickup_point, undefined);
});
test('result of class 10 from marks, the clerk may choose another', async () => {
  const p = 'class10_first_', m = (o) => ({ [`${p}max_marks`]: 600, [`${p}obtained_marks`]: o }), pass = await code('result_status', 'pass'), fail = await code('result_status', 'fail'), comp = await code('result_status', 'compartment'), r = async (v) => (await get(ok(await admit('11', v), 201).id)).values[`${p}result`];
  assert.equal(await r(m(400)), pass); assert.equal(await r(m(100)), fail); assert.equal(await r({ ...m(400), [`${p}result`]: comp }), comp); assert.equal(await r({}), undefined);
});
test('regulation: number of subjects only when Yes', async () => {
  const yes = await code('regulation', 'yes'), no = await code('regulation', 'no'); assert.equal((await get(ok(await admit('9', { regulation: yes, regulation_subjects: 5 }), 201).id)).values.regulation_subjects, 5); assert.equal((await get(ok(await admit('9', { regulation: no, regulation_subjects: 5 }), 201).id)).values.regulation_subjects, undefined);
});
test('school decides which rights stay after suspension', async () => {
  const s = ok(await admit('5'), 201), v = ok(await api('POST', `/students/${s.id}/verify`, S.a, {})), t = await enter(v.login.username, v.login.password), me = async () => ok(await api('GET', '/auth/me', t)); assert.ok((await me()).permissions['library.view']);
  ok(await api('POST', `/students/${s.id}/status`, S.a, { status: 'suspended', reason: 'Fees' })); assert.deepEqual(Object.keys((await me()).permissions), ['mobile_app.view']); assert.equal((await api('PUT', '/student-status-rules/suspended', S.a, { keep: ['students.delete'] })).status, 400, 'cannot give more than the role has'); assert.equal((await api('PUT', '/student-status-rules/active', S.a, { keep: [] })).status, 404);
  ok(await api('PUT', '/student-status-rules/suspended', S.a, { keep: ['fees.view'], message: 'Meet the office' })); const m = await me(); assert.deepEqual(Object.keys(m.permissions).sort(), ['fees.view', 'mobile_app.view']); assert.equal(m.student.status_message, 'Meet the office'); assert.equal((await api('GET', '/student-status-rules', t)).status, 403);
});

/** Step 1: Master Engine */
const test = require('node:test');
const { start, stop, api, ok, enter, login, file, PW, assert } = require('./helpers');
const { toExcel, fromExcel } = require('../src/lib/excel');
const S = {}, Y = { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' };
const items = async (t, type, q = '') => ok(await api('GET', `/masters/${type}/items?limit=500${q}`, t)).rows;
const by = async (t, type, code) => (await items(t, type)).find((i) => i.code === code);
test.before(start); test.after(stop);

test('setup', async () => {
  S.platform = ok(await login('crufus.support', 'Support@12345')).access_token;
  S.org = ok(await api('POST', '/organizations', S.platform, { name: 'Master Group' }), 201).id;
  for (const c of ['MA', 'MB']) ok(await api('POST', '/institutes', S.platform, { organization_id: S.org, school: { code: c, name: `School ${c}` }, session: Y, admin: { username: `${c.toLowerCase()}.admin`, full_name: c, password: PW } }), 201);
  ok(await api('POST', `/organizations/${S.org}/admins`, S.platform, { username: 'master.group', full_name: 'Owner', password: PW }), 201);
  S.a = await enter('ma.admin'); S.b = await enter('mb.admin'); S.g = await enter('master.group');
});
test('lists come ready in Hindi and English', async () => {
  const types = ok(await api('GET', '/masters', S.a)); assert.ok(types.length >= 80);
  assert.equal(types.find((t) => t.code === 'district').items, 75); assert.equal(types.find((t) => t.code === 'state').items, 36); assert.equal(types.find((t) => t.code === 'class').items, 15);
  assert.equal((await by(S.a, 'gender', 'female')).name_hi, 'बालिका');
  assert.equal(ok(await api('GET', '/masters/state/options', S.a)).find((x) => x.is_default).code, 'uttar_pradesh');
});
test('a school changes its own list; the other school is not touched; reset', async () => {
  const c = await by(S.a, 'class', '9');
  ok(await api('PUT', `/masters/class/items/${c.id}`, S.a, { name_en: 'Class IX', short_name: null, is_default: true }));
  assert.deepEqual([(await by(S.a, 'class', '9')).name_en, (await by(S.a, 'class', '9')).short_name, (await by(S.a, 'class', '9')).is_default], ['Class IX', null, true]);
  assert.equal((await by(S.b, 'class', '9')).name_en, 'Class 9');
  ok(await api('PUT', `/masters/class/items/${c.id}`, S.a, { is_active: false }));
  assert.ok(!ok(await api('GET', '/masters/class/options', S.a)).some((x) => x.id === c.id)); assert.ok(ok(await api('GET', '/masters/class/options', S.b)).some((x) => x.id === c.id));
  const r = ok(await api('POST', `/masters/class/items/${c.id}/reset`, S.a)); assert.deepEqual([r.name_en, r.is_active, r.level], ['Class 9', true, 'system']);
});
test('add, duplicate, delete, locked and used items', async () => {
  const x = ok(await api('POST', '/masters/house/items', S.a, { name_en: 'Lotus', name_hi: 'कमल', short_name: 'L' }), 201); assert.equal(x.code, 'lotus'); assert.equal(x.level, 'school');
  assert.equal((await api('POST', '/masters/house/items', S.a, { name_en: 'lotus' })).status, 409); assert.equal(await by(S.b, 'house', 'lotus'), undefined);
  assert.equal((await api('PUT', `/masters/house/items/${x.id}`, S.b, { name_en: 'Hack' })).status, 404);
  ok(await api('DELETE', `/masters/house/items/${x.id}`, S.a)); ok(await api('POST', '/masters/house/items', S.a, { name_en: 'Lotus' }), 201);
  const red = await by(S.a, 'house', 'red'); ok(await api('DELETE', `/masters/house/items/${red.id}`, S.a)); assert.equal(await by(S.a, 'house', 'red'), undefined); assert.ok(await by(S.b, 'house', 'red'));
  assert.equal((await api('DELETE', `/masters/gender/items/${(await by(S.a, 'gender', 'male')).id}`, S.a)).status, 403);
  const up = await by(S.a, 'state', 'uttar_pradesh'), d = await api('DELETE', `/masters/state/items/${up.id}`, S.a); assert.equal(d.status, 409); assert.deepEqual(d.data.error.details.used_in, ['other master items']);
  const hindiOnly = ok(await api('POST', '/masters/caste/items', S.a, { name_en: 'यादव', parent_id: (await by(S.a, 'category', 'obc')).id }), 201); assert.ok(hindiOnly.code);
  assert.equal((await api('POST', '/masters/caste/items', S.a, { name_en: 'No parent' })).status, 400);
});
test('group list reaches all schools, a school can still change it', async () => {
  const u = `/organizations/${S.org}/masters`, x = ok(await api('POST', `${u}/fee_head/items`, S.g, { name_en: 'Trust Fund' }), 201); assert.equal(x.level, 'global');
  assert.ok(await by(S.a, 'fee_head', 'trust_fund')); assert.ok(await by(S.b, 'fee_head', 'trust_fund'));
  ok(await api('PUT', `/masters/fee_head/items/${x.id}`, S.b, { name_en: 'Building Fund' })); ok(await api('PUT', `${u}/fee_head/items/${x.id}`, S.g, { name_en: 'Trust Fee', short_name: 'TF' }));
  assert.deepEqual([(await by(S.a, 'fee_head', 'trust_fund')).name_en, (await by(S.b, 'fee_head', 'trust_fund')).name_en, (await by(S.b, 'fee_head', 'trust_fund')).short_name], ['Trust Fee', 'Building Fund', 'TF']);
  assert.equal((await api('GET', `${u}/fee_head/items`, S.a)).status, 403);
});
test('village fills block, tehsil, district, state, country, PIN', async () => {
  const t = await by(S.a, 'tehsil', 'jnp_badlapur'), b = ok(await api('POST', '/masters/block/items', S.a, { name_en: 'Test Block', parent_id: t.id }), 201);
  const v = ok(await api('POST', '/masters/village/items', S.a, { name_en: 'Barawan', parent_id: b.id, extra: { post: 'Banchwa', pincode: '222165' } }), 201);
  assert.deepEqual(ok(await api('GET', `/masters/village/items/${v.id}/path`, S.a)).map((x) => x.name_en), ['Barawan', 'Test Block', 'Badlapur', 'Jaunpur', 'Uttar Pradesh', 'India']);
});
test('own new master, class-wise items, sequence', async () => {
  const t = ok(await api('POST', '/masters', S.a, { name_en: 'Bus Colour' }), 201); ok(await api('POST', `/masters/${t.code}/items`, S.a, { name_en: 'Yellow' }), 201);
  assert.equal((await api('GET', `/masters/${t.code}/items`, S.b)).status, 404); assert.equal((await api('DELETE', `/masters/${t.code}`, S.a)).status, 409); assert.equal((await api('DELETE', '/masters/class', S.a)).status, 403);
  const c12 = await by(S.a, 'class', '12'), c1 = await by(S.a, 'class', '1'), phy = await by(S.a, 'subject', 'physics');
  ok(await api('PUT', `/masters/subject/items/${phy.id}`, S.a, { class_ids: [c12.id], extra: { board_code: 'P1' } }));
  assert.ok(!ok(await api('GET', `/masters/subject/options?class_id=${c1.id}`, S.a)).some((x) => x.id === phy.id)); assert.ok(ok(await api('GET', `/masters/subject/options?class_id=${c12.id}`, S.a)).some((x) => x.id === phy.id));
  const blood = await items(S.a, 'blood_group'), ids = blood.map((x) => x.id).reverse(); ok(await api('PUT', '/masters/blood_group/order', S.a, { ids })); assert.deepEqual((await items(S.a, 'blood_group')).map((x) => x.id), ids);
});
test('Excel: export, check, import, errors with row number; print page', async () => {
  const ex = await api('GET', '/masters/occupation/export', S.a); ok(ex); const list = await fromExcel(ex.buf); assert.equal(list.rows.length, 10); assert.equal(list.rows[0].name, 'Farmer');
  const sheet = (rows) => toExcel([{ name: 'x', columns: ['Name *', 'Name (Hindi)', 'Code', 'Sequence', 'Parent *'].map((title) => ({ title })), rows }]), before = (await items(S.a, 'district')).length;
  const good = await sheet([['Test Nagar', 'टेस्ट नगर', '', '500', 'Uttar Pradesh'], ['Jaunpur City', '', 'up_jaunpur', '', 'Uttar Pradesh']]);
  const dry = ok(await api('POST', '/masters/district/import?dry_run=true', S.a, file(good, 'a.xlsx'))); assert.deepEqual([dry.added, dry.updated, dry.errors.length], [1, 1, 0]); assert.equal((await items(S.a, 'district')).length, before);
  ok(await api('POST', '/masters/district/import', S.a, file(good, 'a.xlsx'))); assert.equal((await by(S.a, 'district', 'up_jaunpur')).name_en, 'Jaunpur City'); assert.equal((await by(S.b, 'district', 'up_jaunpur')).name_en, 'Jaunpur');
  const bad = await api('POST', '/masters/district/import', S.a, file(await sheet([['Good Nagar', '', '', '', 'Bihar'], ['Bad Nagar', '', '', '', 'Nowhere']]), 'b.xlsx'));
  assert.equal(bad.status, 400); assert.equal(bad.data.error.details.errors[0].row, 3); assert.equal((await items(S.a, 'district')).length, before + 1, 'good row is not saved alone');
  assert.equal((await api('POST', '/masters/district/import', S.a, file(Buffer.from('not excel'), 'c.xlsx'))).status, 400);
  ok(await api('POST', '/masters/house/items', S.a, { name_en: '<script>alert(1)</script>', code: 'xss' }), 201); const p = await api('GET', '/masters/house/print', S.a); assert.match(p.type, /html/); assert.ok(p.data.includes('&lt;script&gt;') && !p.data.includes('<script>'));
});
test('permission: view only', async () => {
  const role = ok(await api('POST', '/roles', S.a, { name: 'Viewer', permissions: [{ module: 'masters', action: 'view' }] }), 201);
  ok(await api('POST', '/users', S.a, { username: 'm.viewer', full_name: 'Viewer', password: PW, role_ids: [role.id] }), 201); const v = await enter('m.viewer');
  ok(await api('GET', '/masters/class/items', v)); assert.equal((await api('POST', '/masters/house/items', v, { name_en: 'X1' })).status, 403); assert.equal((await api('GET', '/masters/class/export', v)).status, 403);
});

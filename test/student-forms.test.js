/** Admission form per class and per school */
const test = require('node:test');
const { start, stop, api, ok, enter, login, pool, PW, assert } = require('./helpers');
const S = {}, Y = { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' };
const form = async (t, c, all) => ok(await api('GET', `/forms/admission?${c ? `class_id=${c}&` : ''}${all ? 'all=true' : ''}`, t)).sections;
const field = (sections, key) => sections.flatMap((s) => s.fields).find((f) => f.field_key === key);
const put = (t, f, b) => api('PUT', `/forms/fields/${f.id}/classes`, t, b);
let kid = 0; const admit = async (t, c, v = {}) => api('POST', '/students', t, { class_id: c, values: { name_en: `Child ${++kid}`, dob: '2012-01-01', gender: S.girl, father_name: 'F', mother_name: 'M', mobile: '9876500001', ...v } });
test.before(start); test.after(stop);
test('setup', async () => {
  S.p = ok(await login('crufus.support', 'Support@12345')).access_token; S.org = ok(await api('POST', '/organizations', S.p, { name: 'Form Group' }), 201).id;
  const mk = async (code, copy_from) => ok(await api('POST', '/institutes', S.p, { organization_id: S.org, school: { code, name: `School ${code}` }, session: Y, admin: { username: `${code.toLowerCase()}.admin`, full_name: code, password: PW }, copy_from }), 201); S.mk = mk;
  S.A = (await mk('FA')).school.id; S.B = (await mk('FB')).school.id; S.a = await enter('fa.admin'); S.b = await enter('fb.admin');
  const cls = ok(await api('GET', '/masters/class/options', S.a)); S.c = Object.fromEntries(cls.map((c) => [c.code, c.id])); S.girl = ok(await api('GET', '/masters/gender/options', S.a)).find((g) => g.code === 'female').id;
});
test('one class: required, optional, hidden, renamed, own order; other classes and schools stay', async () => {
  const base = await form(S.a, null, true), blood = field(base, 'blood_group'), mob = field(base, 'mobile');
  ok(await put(S.a, blood, { class_ids: [S.c[9]], is_required: true, label_hi: 'खून का ग्रुप' })); ok(await put(S.a, mob, { class_ids: [S.c[9], S.c[10]], is_required: false }));
  assert.match((await admit(S.a, S.c[9])).data.error.message, /Blood Group: required/); ok(await admit(S.a, S.c[8]), 201);
  assert.equal(field(await form(S.a, S.c[9]), 'blood_group').label_hi, 'खून का ग्रुप'); assert.equal(field(await form(S.a, S.c[8]), 'blood_group').label_hi, 'रक्त समूह'); assert.equal((await admit(S.b, S.c[9])).status, 201, 'other school');
  ok(await admit(S.a, S.c[10], { mobile: undefined }), 201); assert.match((await admit(S.a, S.c[8], { mobile: undefined })).data.error.message, /Mobile/);
  ok(await put(S.a, field(base, 'religion'), { class_ids: [S.c[1]], is_active: false })); assert.equal(field(await form(S.a, S.c[1]), 'religion'), undefined); assert.ok(field(await form(S.a, S.c[2]), 'religion')); assert.equal(field(await form(S.a, S.c[1], true), 'religion').is_active, false);
  assert.deepEqual(field(await form(S.a, null, true), 'blood_group').changed_in, [S.c[9]]);
  const h = base.find((s) => s.section_key === 'health'); ok(await api('PUT', `/forms/admission/classes/${S.c[9]}/order`, S.a, { what: 'fields', ids: h.fields.map((f) => f.id).reverse() })); assert.equal((await form(S.a, S.c[9])).find((s) => s.section_key === 'health').fields[0].field_key, 'medical_condition'); assert.equal((await form(S.a, S.c[8])).find((s) => s.section_key === 'health').fields[0].field_key, 'blood_group');
  assert.equal((await put(S.b, blood, { class_ids: [S.c[9]], is_required: false })).status, 404); assert.equal((await put(S.a, field(base, 'dob'), { class_ids: [S.c[9]], is_active: false })).status, 403);
  // a field that is off everywhere can be opened in one class; Excel import knows it too
  ok(await api('PUT', `/forms/fields/${field(base, 'rte').id}`, S.a, { is_active: false })); ok(await put(S.a, field(base, 'rte'), { class_ids: [S.c[1]], is_active: true })); assert.ok(field(await form(S.a, S.c[1]), 'rte')); assert.equal(field(await form(S.a, S.c[2]), 'rte'), undefined); assert.ok(field(await form(S.a), 'rte'));
});
test('hiding a field keeps what was filled; section per class', async () => {
  const s = ok(await admit(S.a, S.c[3], { unique_id_no: 'U-77' }), 201), f = field(await form(S.a, null, true), 'unique_id_no'); ok(await put(S.a, f, { class_ids: [S.c[3]], is_active: false }));
  ok(await api('PUT', `/students/${s.id}`, S.a, { values: { mobile: '9876500002' } })); assert.equal((await pool.query('SELECT data FROM student WHERE id = $1', [s.id])).rows[0].data.unique_id_no, 'U-77');
  const h = (await form(S.a, null, true)).find((x) => x.section_key === 'health'); ok(await api('PUT', `/forms/sections/${h.id}/classes`, S.a, { class_ids: [S.c[3]], is_active: false })); assert.ok(!(await form(S.a, S.c[3])).some((x) => x.section_key === 'health')); assert.ok((await form(S.a, S.c[4])).some((x) => x.section_key === 'health'));
  const st = (await form(S.a, null, true)).find((x) => x.section_key === 'student'); assert.equal((await api('PUT', `/forms/sections/${st.id}/classes`, S.a, { class_ids: [S.c[3]], is_active: false })).status, 403);
});
test('give one class form to others; back to the common form; common changes still arrive', async () => {
  ok(await api('POST', '/forms/admission/classes/copy', S.a, { from_class_id: S.c[9], to_class_ids: [S.c[11], S.c[7]] })); const shape = (x) => x.map((s) => [s.section_key, s.fields.map((f) => [f.field_key, f.is_required, f.label_hi])]);
  assert.deepEqual(shape(await form(S.a, S.c[11])), shape(await form(S.a, S.c[9]))); assert.deepEqual(shape(await form(S.a, S.c[7])), shape(await form(S.a, S.c[9])));
  const house = field(await form(S.a, null, true), 'house'); ok(await api('PUT', `/forms/fields/${house.id}`, S.a, { label_en: 'House Team' })); assert.equal(field(await form(S.a, S.c[11]), 'house').label_en, 'House Team');
  ok(await api('DELETE', `/forms/admission/classes/${S.c[7]}`, S.a)); assert.equal(field(await form(S.a, S.c[7]), 'blood_group').is_required, false); assert.equal(field(await form(S.a, S.c[11]), 'blood_group').is_required, true);
});
test('same form in other schools: preview, own fields stay, unshared lists reported, only this group', async () => {
  const sec = (await form(S.a, null, true)).find((s) => s.section_key === 'other').id, secB = (await form(S.b, null, true)).find((s) => s.section_key === 'other').id, list = ok(await api('POST', '/masters', S.a, { name_en: 'Bus Colour' }), 201).code;
  ok(await api('POST', '/forms/admission/fields', S.a, { section_id: sec, label_en: 'Bus Pass', field_type: 'text' }), 201); ok(await api('POST', '/forms/admission/fields', S.a, { section_id: sec, label_en: 'Bus Colour', field_type: 'select', master_type: list }), 201); ok(await api('POST', '/forms/admission/fields', S.b, { section_id: secB, label_en: 'Only B', field_type: 'text' }), 201);
  const u = `/organizations/${S.org}/form-copies`, body = { from_school_id: S.A, to_school_ids: [S.B] }; assert.equal((await api('POST', u, S.a, body)).status, 403);
  const p = ok(await api('POST', `${u}?dry_run=true`, S.p, body)).schools[0]; assert.deepEqual([p.added, p.own_fields_kept, p.left_out], [1, ['Only B'], [{ field: 'Bus Colour', reason: 'LIST_ONLY_IN_THAT_SCHOOL' }]]); assert.equal(field(await form(S.b), 'x_bus_pass'), undefined);
  ok(await api('POST', u, S.p, body)); assert.ok(field(await form(S.b), 'x_bus_pass') && field(await form(S.b), 'x_only_b')); assert.equal(field(await form(S.b, S.c[9]), 'blood_group').is_required, true); assert.equal(field(await form(S.b, S.c[8]), 'blood_group').is_required, false);
  const x = (await pool.query("SELECT id FROM school WHERE organization_id <> $1 LIMIT 1", [S.org])).rows[0].id; assert.equal((await api('POST', u, S.p, { from_school_id: S.A, to_school_ids: [S.B, x] })).status, 404);
  const n = await S.mk('FC', { school_id: S.A }); assert.equal(n.copied.form.left_out.length, 1); S.t = await enter('fc.admin'); assert.equal(field(await form(S.t, S.c[9]), 'blood_group').is_required, true);
  // afterwards every school is free again
  ok(await put(S.t, field(await form(S.t, null, true), 'blood_group'), { class_ids: [S.c[9]], is_required: false })); assert.equal(field(await form(S.a, S.c[9]), 'blood_group').is_required, true);
});

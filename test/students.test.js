/** Step 2: form builder, enquiry, admission, documents, search, import, SR / TC, promotion, certificates */
const test = require('node:test');
const { start, stop, api, ok, enter, login, file, pool, PW, assert } = require('./helpers');
const { validAadhaar } = require('../src/lib/forms');
const { toExcel, fromExcel } = require('../src/lib/excel');
const { dateWords } = require('../src/lib/certificates');
const S = { m: {} }, Y1 = { name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' }, Y2 = { name: '2027-28', start_date: '2027-04-01', end_date: '2028-03-31' };
const uid = (n) => { for (let d = 0; d < 10; d++) { const a = `${20000000000 + n}${d}`; if (validAadhaar(a)) return a; } };
const m = async (type, code) => { S.m[type] ??= ok(await api('GET', `/masters/${type}/options`, S.admin)); const x = S.m[type].find((i) => i.code === code); assert.ok(x, `${type}.${code}`); return x.id; };
const base = async (o = {}) => ({ name_en: 'Asha Yadav', dob: '2012-08-15', gender: await m('gender', 'female'), father_name: 'Ram Yadav', mother_name: 'Sita Devi', mobile: '9876500001', admission_date: '2026-04-05', ...o });
const admit = async (cls, values, more = {}, t = S.clerk) => api('POST', '/students', t, { class_id: await m('class', cls), section_id: await m('section', 'a'), values: await base(values), ...more });
const student = async (cls, values, more) => { const s = ok(await admit(cls, values, more), 201); return { ...s, ...ok(await api('POST', `/students/${s.id}/verify`, S.admin, {})) }; };
const get = async (id, t = S.admin, s) => ok(await api('GET', `/students/${id}`, t, null, s ? { 'x-session-id': String(s) } : {}));
test.before(start); test.after(async () => { await stop(); await require('fs/promises').rm(require('../src/config').uploadDir, { recursive: true, force: true }); });

test('setup', async () => {
  const p = ok(await login('crufus.support', 'Support@12345')).access_token;
  const r = ok(await api('POST', '/platform/schools', p, { school: { code: 'STU', name: 'Student School', udise_code: '09630000000' }, session: Y1, admin: { username: 'stu.admin', full_name: 'Admin', password: PW } }), 201); S.s1 = r.session_id;
  ok(await api('POST', '/platform/schools', p, { school: { code: 'STZ', name: 'Other School' }, session: Y1, admin: { username: 'stz.admin', full_name: 'Admin Z', password: PW } }), 201);
  S.admin = await enter('stu.admin'); S.other = await enter('stz.admin'); S.s2 = ok(await api('POST', '/sessions', S.admin, Y2), 201).id;
  S.roles = ok(await api('GET', '/roles', S.admin)); const add = (username, role) => api('POST', '/users', S.admin, { username, full_name: username, password: PW, role_ids: [S.roles.find((x) => x.name === role).id] });
  ok(await add('stu.clerk', 'Office Clerk'), 201); S.teacherId = ok(await add('stu.teacher', 'Teacher'), 201).id; S.clerk = await enter('stu.clerk'); S.teacher = await enter('stu.teacher');
});
test('form follows the client\'s sheet and the class; school adds, hides, requires fields', async () => {
  const c1 = ok(await api('GET', `/forms/admission?class_id=${await m('class', '1')}`, S.clerk)), c12 = ok(await api('GET', `/forms/admission?class_id=${await m('class', '12')}`, S.clerk)), keys = (f) => f.sections.flatMap((s) => s.fields.map((x) => x.field_key));
  assert.ok(keys(c12).includes('class12_first_roll_no') && !keys(c1).includes('class12_first_roll_no')); assert.ok(c1.documents.some((d) => d.code === 'photo' && d.max_kb === 200));
  const all = ok(await api('GET', '/forms/admission?all=true', S.admin)), sec = all.sections.find((s) => s.section_key === 'student'), f = (k) => all.sections.flatMap((s) => s.fields).find((x) => x.field_key === k);
  assert.equal((await api('POST', '/forms/admission/fields', S.clerk, { section_id: sec.id, label_en: 'X', field_type: 'text' })).status, 403);
  const x = ok(await api('POST', '/forms/admission/fields', S.admin, { section_id: sec.id, label_en: 'Bus Pass No', label_hi: 'बस पास', field_type: 'text', is_required: true, class_ids: [await m('class', '6')], validation: { only: 'digits' } }), 201); assert.equal(x.field_key, 'x_bus_pass_no'); S.field = x.id;
  assert.match((await admit('6', {})).data.error.message, /Bus Pass No: required/); assert.match((await admit('6', { x_bus_pass_no: 'ab' })).data.error.message, /digits/);
  assert.equal((await api('PUT', `/forms/fields/${f('name_en').id}`, S.admin, { is_active: false })).status, 403); assert.equal((await api('DELETE', `/forms/fields/${f('ews').id}`, S.admin)).status, 403);
  ok(await api('PUT', `/forms/fields/${f('ews').id}`, S.admin, { is_active: false })); assert.equal((await admit('5', { ews: true })).status, 400, 'hidden field is not accepted');
  assert.equal((await api('PUT', `/forms/fields/${x.id}`, S.other, { label_en: 'Hack' })).status, 404);
});
test('wrong values are refused with the field name', async () => {
  const bad = async (v, re) => { const r = await admit('5', v); assert.equal(r.status, 400, JSON.stringify(v)); assert.match(JSON.stringify(r.data.error), re); };
  await bad({ aadhaar: '234567890123' }, /not a valid Aadhaar/); await bad({ mobile: '12345' }, /10 digit/); await bad({ dob: '2012-02-30' }, /date required/); await bad({ dob: '2099-01-01' }, /not possible/); await bad({ name_en: '' }, /required/);
  await bad({ gender: await m('religion', 'hindu') }, /not in the list/); await bad({ nothing: 1 }, /not in the form/); await bad({ has_disability: true }, /Disability Type/); await bad({ prev_max_marks: 100, prev_obtained_marks: 101 }, /more than maximum/); await bad({ husband_mobile: '9876500001' }, /Husband's Name/);
});
test('admission by one user, verification by another: SR No., login, rights', async () => {
  const s = ok(await admit('5', { aadhaar: uid(1), father_aadhaar: uid(2), has_ration_card: false, ration_card_no: 'dropped', prev_max_marks: 500, prev_obtained_marks: 310, permanent_address: { village: 'Barawan', district: 'Jaunpur', pincode: '222165' }, father_address: { same_as_permanent: true } }), 201); S.asha = s.id;
  assert.equal(s.student_code, 'STU260001'); assert.equal(s.status_code, 'pending'); assert.equal(s.roll_no, 1);
  let d = await get(s.id); assert.equal(d.sr_no, null); assert.deepEqual([d.auto.prev_percentage, d.auto.prev_division, d.auto.sex_code], [62, 'First', 'F']); assert.equal(d.values.ration_card_no, undefined); assert.match(d.display.father_address, /Barawan/);
  assert.equal((await api('POST', `/students/${s.id}/verify`, S.clerk, {})).status, 403);
  const own = ok(await admit('5', { name_en: 'Own Entry' }, {}, S.admin), 201); assert.match((await api('POST', `/students/${own.id}/verify`, S.admin, {})).data.error.message, /Another user/); ok(await api('DELETE', `/students/${own.id}`, S.admin));
  const v = ok(await api('POST', `/students/${s.id}/verify`, S.admin, {})); assert.equal(v.sr_no, '1'); assert.equal(v.login.username, 'STU260001'); assert.equal((await api('POST', `/students/${s.id}/verify`, S.admin, {})).status, 409);
  S.ashaToken = await enter(v.login.username, v.login.password); const me = ok(await api('GET', '/auth/me', S.ashaToken)); assert.equal(me.student.status_code, 'active'); assert.ok(me.permissions['fees.view']);
  ok(await api('POST', `/students/${s.id}/status`, S.admin, { status: 'suspended', reason: 'Test reason' })); const off = ok(await api('GET', '/auth/me', S.ashaToken)); assert.deepEqual(Object.keys(off.permissions), ['mobile_app.view']); assert.equal(off.student.status_reason, 'Test reason');
  ok(await api('POST', `/students/${s.id}/status`, S.admin, { status: 'active' })); assert.ok(ok(await api('GET', '/auth/me', S.ashaToken)).permissions['fees.view']);
  const log = JSON.stringify(ok(await api('GET', `/activity?entity=student&entity_id=${s.id}&limit=100`, S.admin))); assert.ok(!log.includes(uid(1)) && !log.includes(uid(2)), 'no full Aadhaar in the log');
});
test('same Aadhaar cannot be registered twice; shows whose it is', async () => {
  const r = await admit('5', { name_en: 'Copy', aadhaar: uid(1) }); assert.equal(r.status, 409); assert.equal(r.data.error.details.student.name_en, 'Asha Yadav');
  assert.ok(ok(await api('GET', `/students/lookup?aadhaar=${uid(1)}`, S.clerk)).blocks_new_admission); assert.equal(ok(await api('GET', '/students/lookup?sr_no=1', S.clerk)).students[0].id, S.asha);
  const two = await Promise.all([1, 2].map(() => admit('5', { name_en: 'Twin', aadhaar: uid(9) }))); assert.deepEqual(two.map((x) => x.status).sort(), [201, 409]);
  assert.equal((await api('GET', `/students/${S.asha}`, S.other)).status, 404);
});
test('edit: small change, change log, wrong roll no', async () => {
  const d = ok(await api('PUT', `/students/${S.asha}`, S.clerk, { values: { mobile: '9876500099', blood_group: await m('blood_group', 'b_pos') } })); assert.equal(d.values.mobile, '9876500099'); assert.equal(d.values.father_name, 'Ram Yadav'); assert.equal(d.display.blood_group, 'B+');
  assert.equal((await api('PUT', `/students/${S.asha}`, S.clerk, { values: { mobile: null } })).status, 400); assert.equal((await api('PUT', `/students/${S.asha}`, S.clerk, { class_id: await m('class', '6') })).status, 400); assert.equal((await api('PUT', `/students/${S.asha}`, S.clerk, { roll_no: 2 })).status, 409);
  const l = ok(await api('GET', `/activity?entity=student&entity_id=${S.asha}&action=update`, S.admin)).rows[0]; assert.equal(l.old_data.mobile, '9876500001'); assert.equal(l.new_data.mobile, '9876500099'); assert.equal(l.new_data.father_name, undefined);
  const bg = await m('blood_group', 'b_pos'); assert.equal((await api('DELETE', `/masters/blood_group/items/${bg}`, S.admin)).status, 409, 'list item in use');
});
test('subject group: each row has its own list', async () => {
  const [hi, en, ph, ch, bi, ma] = await Promise.all(['hindi', 'english', 'physics', 'chemistry', 'biology', 'maths'].map((x) => m('subject', x))), c11 = await m('class', '11');
  const g = ok(await api('POST', '/masters/subject_group/items', S.admin, { name_en: 'Science', class_ids: [c11], extra: { group_code: 'A', slots: [[hi], [en], [ph], [ch], [bi, ma]] } }), 201).id;
  assert.match((await admit('11', { name_en: 'Sub One' }, { subject_group_id: g, subject_ids: [hi, en, ph, ch, ph] })).data.error.message, /twice/); assert.match((await admit('11', { name_en: 'Sub One' }, { subject_group_id: g, subject_ids: [hi, ph, en, ch, ma] })).data.error.message, /Select-2/); assert.match((await admit('11', {}, { subject_group_id: g, subject_ids: [hi] })).data.error.message, /5 subjects/);
  assert.equal((await admit('5', {}, { subject_group_id: g })).status, 400); const s = ok(await admit('11', { name_en: 'Sub One' }, { subject_group_id: g, subject_ids: [hi, en, ph, ch, ma] }), 201); assert.deepEqual((await get(s.id)).enrollment.subjects, ['Hindi', 'English', 'Physics', 'Chemistry', 'Mathematics']);
});
test('enquiry -> follow-up -> admission', async () => {
  const e = ok(await api('POST', '/enquiries', S.clerk, { student_name: 'Enq Child', mobile: '9876511111', class_id: await m('class', '1'), next_follow_up: '2026-12-01' }), 201); assert.equal(e.enquiry_no, 'E26-0001');
  ok(await api('POST', `/enquiries/${e.id}/follow-ups`, S.clerk, { note: 'Will come', status: 'interested', next_follow_up: '2026-12-02' }), 201); assert.equal(ok(await api('GET', '/enquiries?due=true', S.clerk)).total, 1);
  const s = ok(await admit('1', { name_en: 'Enq Child' }, { enquiry_id: e.id }), 201); const x = ok(await api('GET', `/enquiries/${e.id}`, S.clerk)); assert.deepEqual([x.status_code, x.student_id], ['verification', s.id]); assert.equal((await admit('1', {}, { enquiry_id: e.id })).status, 409); assert.equal((await api('GET', `/enquiries/${e.id}`, S.other)).status, 404);
  const stage = async () => ok(await api('GET', '/enquiries/' + e.id, S.clerk)).status_code;
  const act = (action, token, body = {}) => api('POST', '/students/' + s.id + '/' + action, token, body);
  ok(await act('return', S.admin, { reason: 'Check birth date' }));
  assert.equal(await stage(), 'correction');
  assert.equal((await act('verify', S.admin)).status, 409);
  ok(await api('PUT', '/students/' + s.id, S.clerk, { values: { name_en: 'Enq Corrected' } }));
  ok(await act('resubmit', S.clerk));
  assert.equal(await stage(), 'verification');
  ok(await act('reject', S.admin, { reason: 'Seat declined' }));
  assert.equal(await stage(), 'rejected');
  ok(await api('POST', '/enquiries/' + e.id + '/reopen', S.admin, {}));
  assert.equal(await stage(), 'interested');
});
test('documents: type from the content, size limit, only this school', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500)]), u = `/students/${S.asha}/documents`, photo = await m('document_type', 'photo');
  const d = ok(await api('POST', u, S.clerk, file(png, 'p.png', { type_id: photo })), 201); const g = await api('GET', `${u}/${d.id}`, S.clerk); assert.equal(g.type, 'image/png'); assert.ok(g.buf.equals(png)); assert.equal((await api('GET', `${u}/${d.id}`, S.other)).status, 404);
  assert.equal((await api('POST', u, S.clerk, file(Buffer.from('<html>'), 'p.png', { type_id: photo }))).status, 400); assert.match((await api('POST', u, S.clerk, file(Buffer.concat([png, Buffer.alloc(210 * 1024)]), 'p.png', { type_id: photo }))).data.error.message, /damaged/);
});
test('list: counts, filters, own classes of a teacher, masked Aadhaar, Excel and print', async () => {
  const b = await student('5', { name_en: 'Ravi Kumar', has_siblings: true, siblings: [S.asha], gender: await m('gender', 'male'), aadhaar: uid(20), transport: true }); S.ravi = b.id; assert.equal((await get(b.id)).display.siblings, 'Asha Yadav (STU260001)'); const c5 = await m('class', '5');
  const l = ok(await api('GET', `/students?class_id=${c5}`, S.admin)); assert.deepEqual(l.counts.boys, { registered: 1, total: 1 }); assert.deepEqual(l.counts.girls, { registered: 1, total: 2 }); assert.equal(l.total, 3);
  assert.deepEqual(ok(await api('GET', `/students?filters=${encodeURIComponent('{"transport":true}')}`, S.admin)).rows.map((r) => r.name_en), ['Ravi Kumar']); assert.equal((await api('GET', `/students?filters=${encodeURIComponent('{"x\' or 1=1":1}')}`, S.admin)).status, 400);
  assert.equal(ok(await api('GET', '/students', S.teacher)).total, 0); ok(await api('PUT', `/users/${S.teacherId}/classes`, S.admin, { classes: [{ class_id: c5 }] })); const t = ok(await api('GET', '/students', S.teacher)); assert.equal(t.total, 3); assert.equal(t.rows.find((r) => r.id === S.ravi).aadhaar, `XXXX-XXXX-${uid(20).slice(-4)}`);
  const eleven = ok(await api('GET', `/students?class_id=${await m('class', '11')}`, S.admin)).rows[0].id; assert.equal((await api('GET', `/students/${eleven}`, S.teacher)).status, 404);
  const ex = await api('GET', `/students/export?class_id=${c5}&columns=transport,father_mobile`, S.clerk); ok(ex); const x = await fromExcel(ex.buf); assert.deepEqual(x.columns.slice(0, 6), ['s.n.', 'student id', 'aadhaar no.', 'udise pen no.', 'sr no.', 'session']); assert.equal(x.rows.find((r) => r["student's name"] === 'Ravi Kumar').transport, 'Yes');
  assert.match(ok(await api('GET', `/students/print?class_id=${c5}`, S.clerk)), /Ravi Kumar/); assert.match(ok(await api('GET', `/students/${S.asha}/print`, S.clerk)), /STUDENT ADMISSION FORM/);
});
test('old students from Excel: SR, TC, old dues; all or none; numbering continues', async () => {
  const t = await api('GET', '/student-import/template', S.admin); ok(t); const { default: read } = await import('read-excel-file/node'); const raw = await read(t.buf), head = (Array.isArray(raw[0]?.data) ? raw[0].data : raw)[0].map(String); assert.ok(head.includes('SR No.') && head.includes("Student's Name (English) *") && head.includes('Permanent Address: village'));
  const make = (rows) => toExcel([{ name: 'S', columns: head.map((title) => ({ title })), rows: rows.map((r) => { for (const k of Object.keys(r)) assert.ok(head.includes(k), k); return head.map((k) => r[k] ?? ''); }) }]);
  const N = "Student's Name (English) *", good = [{ 'SR No.': '4510', 'Class *': 'Class 8', Section: 'A', [N]: 'Old Active', 'Date of Birth': '05/07/2013', Gender: 'Male', 'Old Dues': '1,250.50', 'Permanent Address: village': 'Barawan' }, { 'SR No.': '4100', 'Class *': '8', [N]: 'Old Left', 'Date of Birth': '01/02/2012', Status: 'Left', 'TC No.': '77', 'TC Date': '10/05/2026', 'Admission Date': '01/07/2020' }];
  const bad = await api('POST', '/student-import', S.admin, file(await make([good[0], { ...good[1], 'SR No.': '4510', 'Class *': 'Class 80' }]), 'o.xlsx')); assert.equal(bad.status, 400); assert.equal(bad.data.error.details.errors[0].row, 3); assert.equal(ok(await api('GET', '/students/lookup?sr_no=4510', S.admin)).found, false);
  const dup = await api('POST', '/student-import?dry_run=true', S.admin, file(await make([good[0], { ...good[0], [N]: 'Same SR' }]), 'o.xlsx')); assert.match(JSON.stringify(ok(dup).errors), /4510 is already/);
  const dry = ok(await api('POST', '/student-import?dry_run=true', S.admin, file(await make(good), 'o.xlsx'))); assert.deepEqual([dry.ready, dry.error_count], [2, 0]); assert.equal(ok(await api('GET', '/students/lookup?sr_no=4510', S.admin)).found, false);
  ok(await api('POST', '/student-import', S.admin, file(await make(good), 'o.xlsx')), 201); const a = ok(await api('GET', '/students/lookup?sr_no=4510', S.admin)).students[0]; S.old = a.id; const d = await get(a.id); assert.equal(d.values.dob, '2013-07-05'); assert.equal(d.opening_due.amount, 1250.5); assert.equal(d.values.permanent_address.village, 'Barawan');
  assert.equal(ok(await api('GET', '/students/lookup?sr_no=4100', S.admin)).students[0].status_code, 'left'); assert.equal(ok(await api('GET', '/tc?q=77', S.admin)).rows[0].tc_no, '77');
  assert.equal((await student('5', { name_en: 'After Import' })).sr_no, '4511'); assert.equal((await api('POST', '/student-import', S.clerk, file(await make(good), 'o.xlsx'))).status, 400, 'same file again');
});
test('TC: dues, number, print, duplicate copy, rights closed, cancel; SR register', async () => {
  const reason_id = await m('tc_reason', 'parent_wish'), conduct_id = await m('conduct', 'good'), tc = (student_id, o = {}) => api('POST', '/tc', S.clerk, { student_id, reason_id, conduct_id, ...o });
  const due = await tc(S.old); assert.equal(due.status, 409); assert.equal(due.data.error.details.amount, 1250.5); assert.equal((await tc(S.asha, { leaving_date: '2020-01-01' })).status, 400);
  const t = ok(await tc(S.asha), 201); assert.equal(t.tc_no, '78', 'continues after the imported 77'); assert.equal((await tc(S.asha)).status, 409); const p = ok(await api('GET', `/tc/${t.id}/print`, S.clerk)); assert.match(p, /Fifteenth August two thousand twelve/); assert.match(p, /Asha Yadav/); assert.ok(!p.includes('DUPLICATE')); assert.match(ok(await api('GET', `/tc/${t.id}/print`, S.clerk)), /DUPLICATE COPY/);
  assert.deepEqual(Object.keys(ok(await api('GET', '/auth/me', S.ashaToken)).permissions), ['mobile_app.view']); assert.equal((await api('PUT', `/students/${S.asha}`, S.clerk, { values: { mobile: '9876500000' } })).status, 409);
  assert.equal((await api('POST', `/tc/${t.id}/cancel`, S.clerk, { reason: 'by mistake' })).status, 403); ok(await api('POST', `/tc/${t.id}/cancel`, S.admin, { reason: 'by mistake' })); assert.equal((await get(S.asha)).status_code, 'active'); assert.equal((await api('GET', `/tc/${t.id}/print`, S.clerk)).status, 404);
  const r = ok(await api('GET', '/sr-register', S.clerk)).rows; assert.deepEqual(r.map((x) => x.sr_no), ['1', '2', '4100', '4510', '4511']); assert.equal(r[2].tc_no, '77'); ok(await api('GET', '/sr-register/export', S.clerk));
  assert.equal(dateWords('2000-01-31'), 'Thirty-first January two thousand'); assert.equal(dateWords('1999-12-20'), 'Twentieth December one thousand nine hundred ninety-nine');
});
test('certificates: school\'s own text, unknown names refused, scripts removed', async () => {
  const t = ok(await api('GET', '/certificate-templates', S.admin)); assert.deepEqual(t.templates.map((x) => x.code).sort(), ['character', 'dob', 'study', 'tc']);
  assert.equal((await api('PUT', '/certificate-templates/sports', S.admin, { name_en: 'Sports', body_html: '<p>{studnt_name} played</p>' })).status, 400);
  const saved = ok(await api('PUT', '/certificate-templates/sports', S.admin, { name_en: 'Sports', body_html: '<p onclick="x()">{student_name} of {class_section}, {remarks}</p><script>alert(1)</script><img src=x onerror=alert(1)>' })); assert.equal(saved.body_html, '<p>{student_name} of {class_section}, {remarks}</p>');
  const c = ok(await api('POST', '/certificates', S.clerk, { student_id: S.asha, template_code: 'sports', remarks: '<b>first</b>' }), 201); assert.equal(c.certificate_no, 'C26-0001'); const p = ok(await api('GET', `/certificates/${c.id}/print`, S.clerk)); assert.match(p, /Asha Yadav of Class 5 - A, &lt;b&gt;first/);
  assert.equal((await api('GET', `/certificates/${c.id}/print`, S.other)).status, 404); assert.equal(ok(await api('GET', `/certificates?student_id=${S.asha}`, S.clerk)).total, 1);
});
test('promotion: preview, detain one, undo, again; class 12 passes out; demotion', async () => {
  const c5 = await m('class', '5'), c6 = await m('class', '6'), b = { to_session_id: S.s2, class_id: c5, exceptions: [{ student_id: S.ravi, action: 'detain' }] };
  assert.equal((await api('POST', '/promotions', S.clerk, b)).status, 403);
  const p = ok(await api('POST', '/promotions/preview', S.admin, b)); assert.deepEqual(p.counts, { promoted: 2, detained: 1, passed_out: 0, skipped: 1 }); assert.equal((await pool.query('SELECT 1 FROM student_enrollment WHERE session_id = $1', [S.s2])).rowCount, 0);
  const r = ok(await api('POST', '/promotions', S.admin, b), 201); let h = (await get(S.asha)).history; assert.deepEqual(h.map((x) => [x.session, x.class, x.outcome]), [['2026-27', 'Class 5', 'promoted'], ['2027-28', 'Class 6', null]]); assert.equal((await get(S.ravi)).history[1].class, 'Class 5');
  assert.equal((await api('POST', '/promotions', S.admin, { to_session_id: S.s2, class_id: c5 })).status, 400, 'nobody left to promote');
  ok(await api('POST', `/promotions/${r.batch_id}/undo`, S.admin)); assert.equal((await get(S.asha)).history.length, 1); assert.equal((await api('POST', `/promotions/${r.batch_id}/undo`, S.admin)).status, 404); const again = ok(await api('POST', '/promotions', S.admin, b), 201);
  const last = await student('12', { name_en: 'Last Class' }), q = ok(await api('POST', '/promotions', S.admin, { to_session_id: S.s2, class_id: await m('class', '12') }), 201); assert.equal(q.counts.passed_out, 1); assert.equal((await get(last.id)).status_code, 'passed_out');
  ok(await api('POST', `/sessions/${S.s2}/set-current`, S.admin)); assert.equal(ok(await api('GET', `/students?class_id=${c6}`, S.admin)).total, 2); assert.equal(ok(await api('GET', `/students?class_id=${c5}`, S.admin, null, { 'x-session-id': String(S.s1) })).total, 4);
  const d = ok(await api('POST', `/students/${S.asha}/change-class`, S.admin, { class_id: c5, reason: 'Wrong promotion' })); assert.equal(d.class_id, c5);
  const reason_id = await m('tc_reason', 'shifted'); ok(await api('POST', '/tc', S.admin, { student_id: S.asha, reason_id }), 201); assert.equal((await api('POST', `/promotions/${again.batch_id}/undo`, S.admin)).status, 409, 'changed after promotion');
});
test('number format: school sets it, repeating formats refused', async () => {
  const put = (c, b) => api('PUT', `/number-series/${c}`, S.admin, b); assert.equal((await put('sr_no', { format: 'KBV/' })).status, 400); assert.equal((await put('student_id', { format: '{SCHOOL}{SEQ}' })).status, 400, 'yearly restart without year'); assert.equal((await put('nothing', { format: '{SEQ}' })).status, 404);
  assert.equal(ok(await put('sr_no', { format: 'KBV/{YYYY}/{SEQ:5}', next_no: 5000 })).next, 'KBV/2027/05000'); assert.equal((await student('5', { name_en: 'New Format', admission_date: '2027-04-02' })).sr_no, 'KBV/2027/05000');
});
test('many admissions together: no duplicate ID or roll no', async () => {
  const all = await Promise.all(Array.from({ length: 12 }, (_, i) => admit('3', { name_en: `Child ${i}` }))); for (const r of all) ok(r, 201);
  assert.equal(new Set(all.map((r) => r.data.student_code)).size, 12); assert.deepEqual(all.map((r) => r.data.roll_no).sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1));
});
test('locked session is read only; deleting only before verification', async () => {
  ok(await api('POST', `/sessions/${S.s2}/lock`, S.admin)); assert.equal((await admit('3', {})).status, 423); ok(await api('POST', `/sessions/${S.s2}/unlock`, S.admin)); assert.equal((await api('DELETE', `/students/${S.ravi}`, S.admin)).status, 409);
  assert.equal((await api('DELETE', `/forms/fields/${S.field}`, S.admin)).status, 200);
});

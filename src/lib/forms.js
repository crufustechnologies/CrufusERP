/** Form builder engine: loads a school's form and checks / completes the values typed in it */
const { E } = require('./errors');
const { FORMS } = require('./formDefaults');
const M = require('./masters');

/** Fields kept in real columns of `student`. All others go to student.data */
const CORE = { name_en: 'name_en', name_hi: 'name_hi', father_name: 'father_name', mother_name: 'mother_name', dob: 'dob', gender: 'gender_id', mobile: 'mobile',
  aadhaar: 'aadhaar', udise_pen: 'udise_pen', apaar: 'apaar', admission_date: 'admission_date' };
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // date in India

const UNIQUE = ['aadhaar', 'udise_pen', 'apaar'], QUICK = ['name_en', 'gender', 'father_name', 'mobile'];
/** First use: copy the starting form for this school */
async function ensureForm(db, scope, code) {
  if (!FORMS[code]) throw E.notFound('Form not found');
  const has = async () => (await db.query('SELECT 1 FROM form_section WHERE school_id = $1 AND form_code = $2 LIMIT 1', [scope.schoolId, code])).rowCount;
  if (await has()) return;
  // One statement per form, so two first visitors cannot create it twice
  const sections = FORMS[code].map((s, n) => ({ k: s.key, en: s.en, hi: s.hi, o: !!s.optional, n: n + 1, c: s.classes || [] }));
  const { rows: [yes] } = await db.query("SELECT id FROM master_item WHERE type_code = 'regulation' AND code = 'yes' AND organization_id IS NULL AND school_id IS NULL");
  const cond = (c) => (c?.code === 'yes' ? (yes ? { field: c.field, equals: yes.id } : null) : c || null);
  const fields = FORMS[code].flatMap((s) => s.fields.map((x, n) => ({ s: s.key, k: x.key, en: x.en, hi: x.hi, t: x.type, m: x.master || null, p: x.parent || null, fo: x.formula || null, fof: x.of || null, r: !!x.required, rt: !!x.retype,
    v: x.validation || {}, si: cond(x.show_if), h: x.help || null, u: UNIQUE.includes(x.key), qk: QUICK.includes(x.key), n: n + 1, core: !!x.core })));
  await db.query(
    `WITH s AS (
       INSERT INTO form_section (school_id, form_code, section_key, label_en, label_hi, if_applicable, sort_order, class_ids)
       SELECT $1, $2, x.k, x.en, x.hi, x.o, x.n, COALESCE((SELECT array_agg(i.id) FROM master_item i WHERE i.type_code = 'class' AND i.organization_id IS NULL AND i.school_id IS NULL AND x.c ? i.code), '{}')
       FROM jsonb_to_recordset($3::jsonb) x(k text, en text, hi text, o boolean, n int, c jsonb)
       ON CONFLICT DO NOTHING RETURNING id, section_key)
     INSERT INTO form_field (school_id, form_code, section_id, field_key, label_en, label_hi, field_type, master_type, parent_field, formula, formula_of, is_required, retype, validation, show_if, help_en, sort_order, is_core, is_unique, is_quick)
     SELECT $1, $2, s.id, x.k, x.en, x.hi, x.t, x.m, x.p, x.fo, NULLIF(x.fof, 'null'), x.r, x.rt, x.v, NULLIF(x.si, 'null'), x.h, x.n, x.core, x.u, x.qk
     FROM jsonb_to_recordset($4::jsonb) x(s text, k text, en text, hi text, t text, m text, p text, fo text, fof jsonb, r boolean, rt boolean, v jsonb, si jsonb, h text, n int, core boolean, u boolean, qk boolean)
     JOIN s ON s.section_key = x.s ON CONFLICT DO NOTHING`, [scope.schoolId, code, JSON.stringify(sections), JSON.stringify(fields)]);
}

/** The software cannot work without these; every other field may be hidden or made optional */
const LOCKED = ['name_en', 'gender', 'dob', 'admission_date'];
const forClass = (x, classId) => !classId || !x.class_ids.length || x.class_ids.includes(classId);
const FIELD_KEYS = ['is_required', 'is_quick', 'label_en', 'label_hi', 'help_en', 'sort_order'], SECTION_KEYS = ['label_en', 'label_hi', 'sort_order'];
/** Common form + what is different in this class */
function forOneClass(x, own, classId, keys) {
  if (!classId) return x;
  const out = { ...x, is_active: own?.is_active ?? (x.is_active && forClass(x, classId)), class_changed: !!own };
  if (own) for (const k of keys) if (own[k] !== null) out[k] = own[k];
  return out;
}
/** classId: form of that class. all: also the hidden fields (for the form setup screen) */
async function loadForm(db, scope, code, { classId, all } = {}) {
  await ensureForm(db, scope, code);
  const p = [scope.schoolId, code];
  const { rows: sections } = await db.query('SELECT * FROM form_section WHERE school_id = $1 AND form_code = $2 ORDER BY sort_order, id', p);
  const { rows: fields } = await db.query('SELECT * FROM form_field WHERE school_id = $1 AND form_code = $2 ORDER BY sort_order, id', p);
  const { rows: sc } = await db.query('SELECT c.* FROM form_section_class c JOIN form_section s ON s.id = c.section_id WHERE s.school_id = $1 AND s.form_code = $2', p);
  const { rows: fc } = await db.query('SELECT c.* FROM form_field_class c JOIN form_field f ON f.id = c.field_id WHERE f.school_id = $1 AND f.form_code = $2', p);
  const bySort = (a, b) => a.sort_order - b.sort_order || a.id - b.id;
  // Without a class: also what is open in at least one class (Excel import, search, reports)
  const open = (x, own) => (classId ? x.is_active : x.is_active || own.some((o) => o.is_active));
  return sections.map((s) => { const own = sc.filter((o) => o.section_id === s.id); return { x: forOneClass(s, own.find((o) => o.class_id === classId), classId, SECTION_KEYS), own }; })
    .filter(({ x, own }) => all || open(x, own)).map(({ x }) => x).sort(bySort)
    .map((s) => ({ ...s, fields: fields.filter((f) => f.section_id === s.id).map((f) => { const own = fc.filter((o) => o.field_id === f.id); return { x: { ...forOneClass(f, own.find((o) => o.class_id === classId), classId, FIELD_KEYS), is_locked: LOCKED.includes(f.field_key), ...(all && !classId ? { changed_in: own.map((o) => o.class_id) } : {}) }, own }; })
      .filter(({ x, own }) => all || open(x, own)).map(({ x }) => x).sort(bySort) }))
    .filter((s) => all || s.fields.length);
}

/** Only the few fields asked at the counter; the student's name is always there */
const quickForm = (sections) => sections.map((s) => ({ ...s, if_applicable: false, fields: s.fields.filter((f) => f.is_quick || f.field_key === 'name_en') })).filter((s) => s.fields.length);

// ---------- checking values ----------
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
/** Aadhaar has a check digit (Verhoeff), so a typing mistake is caught */
const validAadhaar = (s) => /^[2-9]\d{11}$/.test(s) && [...s].reverse().reduce((c, d, i) => D[c][P[i % 8][Number(d)]], 0) === 0;
const validDate = (s) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s; };
const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.values(v).some((x) => !empty(x)));
const ADDRESS = ['house_no', 'landmark', 'village', 'post', 'block', 'tehsil', 'district', 'state', 'country', 'pincode'];

function one(f, v) { // -> clean value, or throws a message
  const bad = (m) => { throw m; }, r = f.validation || {};
  switch (f.field_type) {
    case 'text': case 'textarea': case 'mobile': case 'email': case 'aadhaar': {
      if (typeof v !== 'string') bad('text required');
      let s = v.trim().replace(/[ \t]+/g, ' ');
      if (f.field_type === 'aadhaar') { s = s.replace(/[\s-]/g, ''); if (!validAadhaar(s)) bad('not a valid Aadhaar number'); }
      if (f.field_type === 'mobile' && !/^[6-9]\d{9}$/.test(s)) bad('10 digit mobile number required');
      if (f.field_type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) bad('not a valid email');
      if (s.length > (r.max_length || (f.field_type === 'textarea' ? 2000 : 200))) bad('too long');
      if (r.min_length && s.length < r.min_length) bad(`at least ${r.min_length} letters`);
      if (r.only === 'digits' && !/^\d+$/.test(s)) bad('only digits allowed');
      if (r.only === 'letters_digits' && !/^[\p{L}\p{M}\p{N} ]+$/u.test(s)) bad('only letters and numbers allowed');
      if (r.pattern && !new RegExp(r.pattern, 'u').test(s)) bad(f.help_en ? `wrong format (${f.help_en})` : 'wrong format');
      return s;
    }
    case 'number': if (typeof v !== 'number' || !Number.isFinite(v)) bad('number required');
      if (r.min !== undefined && v < r.min) bad(`minimum ${r.min}`); if (r.max !== undefined && v > r.max) bad(`maximum ${r.max}`); return v;
    case 'date': if (typeof v !== 'string' || !validDate(v)) bad('date required (YYYY-MM-DD)'); return v;
    case 'yesno': if (typeof v !== 'boolean') bad('Yes / No required'); return v;
    case 'select': if (!Number.isInteger(v)) bad('choose from the list'); return v;
    case 'multiselect': case 'students': if (!Array.isArray(v) || v.length > 50 || !v.every(Number.isInteger)) bad('choose from the list'); return [...new Set(v)];
    case 'address': {
      if (typeof v !== 'object' || Array.isArray(v)) bad('address required');
      const wrong = Object.keys(v).filter((k) => ![...ADDRESS, 'village_id', 'same_as_permanent'].includes(k));
      if (wrong.length) bad(`unknown part ${wrong[0]}`);
      if (v.same_as_permanent === true) return { same_as_permanent: true };
      const out = {};
      for (const k of ADDRESS) if (!empty(v[k])) { if (typeof v[k] !== 'string' || v[k].length > 200) bad(`${k}: text required`); out[k] = v[k].trim(); }
      if (out.pincode && !/^[1-9]\d{5}$/.test(out.pincode)) bad('PIN code must have 6 digits');
      if (!empty(v.village_id)) { if (!Number.isInteger(v.village_id)) bad('choose the village from the list'); out.village_id = v.village_id; }
      return out;
    }
    default: return undefined;
  }
}
const shown = (f, values) => !f.show_if || (f.show_if.in ? f.show_if.in.includes(values[f.show_if.field]) : values[f.show_if.field] === f.show_if.equals);

/**
 * sections : loadForm() for the class
 * values   : what was typed.  previous: what is stored (edit)
 * strict   : false = old records from an import may have empty required fields
 */
async function checkValues(db, scope, sections, values, { previous = {}, strict = true } = {}) {
  const fields = sections.flatMap((s) => s.fields), errors = [], fail = (f, m) => errors.push({ field: f.field_key, label: f.label_en, message: m });
  const known = new Set(fields.map((f) => f.field_key));
  for (const k of Object.keys(values)) if (!known.has(k)) errors.push({ field: k, message: 'This field is not in the form of this class' });
  const out = Object.fromEntries(Object.entries(previous).filter(([k, v]) => !empty(v) && !known.has(k))), changed = new Set(); // data of fields switched off later is kept
  for (const f of fields) {
    if (f.field_type === 'auto') continue;
    const k = f.field_key, typed = Object.hasOwn(values, k);
    if (!typed) { if (!empty(previous[k])) out[k] = previous[k]; continue; }
    if (JSON.stringify(values[k]) !== JSON.stringify(previous[k])) changed.add(k);
    if (empty(values[k])) continue;
    if (!changed.has(k)) { out[k] = previous[k]; continue; }
    try { out[k] = one(f, values[k]); } catch (m) { if (typeof m !== 'string') throw m; fail(f, m); }
  }
  for (let i = 0; i < 3; i++) for (const f of fields) if (!shown(f, out)) delete out[f.field_key]; // "Open if Yes"

  // Pickup point chosen -> route and KM come from the master (client's sheet: "Transport Root (AUTO)")
  if (out.pickup_point && known.has('transport_route')) {
    const stop = (await M.byIds(db, scope, [out.pickup_point])).get(out.pickup_point);
    if (stop?.type_code === 'stop') { out.transport_route = stop.parent_id; changed.delete('transport_route'); if (stop.extra.distance_km !== undefined && stop.extra.distance_km !== null) out.transport_distance = stop.extra.distance_km; }
  }
  // Class 10 / 12: Result comes from the marks when nothing is chosen. The clerk can still choose Compartment, Absent ...
  for (const f of fields.filter((x) => /^class1[02]_(first|second)_result$/.test(x.field_key) && out[x.field_key] === undefined)) {
    const p = f.field_key.slice(0, -6), max = out[`${p}max_marks`], got = out[`${p}obtained_marks`];
    if (max && got !== undefined) { const i = await M.byCode(db, scope, 'result_status', (got / max) * 100 >= 33 ? 'pass' : 'fail'); if (i && !i.is_deleted && i.is_active) out[f.field_key] = i.id; }
  }

  // Lists: right list, still applicable (an old value that was not touched is accepted), parent matches
  const lists = fields.filter((f) => f.master_type && out[f.field_key] !== undefined);
  const villages = fields.filter((f) => f.field_type === 'address' && out[f.field_key]?.village_id);
  const items = await M.byIds(db, scope, [...lists.flatMap((f) => out[f.field_key]), ...villages.map((f) => out[f.field_key].village_id)]);
  for (const f of lists) for (const id of [out[f.field_key]].flat()) {
    const i = items.get(id);
    if (!i || i.type_code !== f.master_type) { fail(f, 'not in the list'); continue; }
    if (changed.has(f.field_key) && (i.is_deleted || !i.is_active)) fail(f, `"${i.name_en}" is not applicable`);
    if (f.parent_field && i.parent_id && out[f.parent_field] !== i.parent_id && (changed.has(f.field_key) || changed.has(f.parent_field))) fail(f, `"${i.name_en}" does not belong to the selected ${f.parent_field.replace(/_/g, ' ')}`);
  }
  for (const f of villages) {
    const a = out[f.field_key];
    if (items.get(a.village_id)?.type_code !== 'village') { fail(f, 'village is not in the list'); continue; }
    const chain = await M.path(db, scope, a.village_id); // village chosen: the rest fills itself
    for (const i of chain) a[i.type_code] = i.name_en;
    if (chain[0].extra.post) a.post = chain[0].extra.post;
    if (chain[0].extra.pincode) a.pincode = String(chain[0].extra.pincode);
  }
  for (const f of fields.filter((x) => x.field_type === 'students' && out[x.field_key] && changed.has(x.field_key))) {
    const { rows } = await db.query('SELECT id FROM student WHERE school_id = $1 AND id = ANY($2::bigint[]) AND NOT is_deleted', [scope.schoolId, out[f.field_key]]);
    if (rows.length !== out[f.field_key].length) fail(f, 'student not found');
  }
  if (out.dob && (out.dob > today() || out.dob < '1930-01-01')) errors.push({ field: 'dob', message: 'Date of birth is not possible' });

  if (strict) for (const s of sections) {
    if (s.if_applicable && !s.fields.some((f) => out[f.field_key] !== undefined && out[f.field_key] !== false)) continue;
    for (const f of s.fields) if (f.is_required && f.field_type !== 'auto' && out[f.field_key] === undefined && shown(f, out)) fail(f, 'required');
  }
  for (const f of fields.filter((x) => x.formula === 'percentage')) {
    const { obtained, max } = f.formula_of;
    if (out[obtained] > out[max]) errors.push({ field: obtained, message: 'Obtained marks are more than maximum marks' });
  }
  return { values: out, errors };
}

/** Values of "Auto" fields. Not stored, always worked out. */
function autoValues(sections, values, items) {
  const out = {};
  for (const f of sections.flatMap((s) => s.fields).filter((x) => x.field_type === 'auto')) {
    const got = values[f.formula_of?.obtained], max = values[f.formula_of?.max], pc = got !== undefined && max ? Math.round((got / max) * 10000) / 100 : undefined;
    if (f.formula === 'age' && values.dob) out[f.field_key] = age(values.dob);
    if (f.formula === 'sex_code' && values.gender) out[f.field_key] = items.get(values.gender)?.extra?.sex_code;
    if (f.formula === 'percentage' && pc !== undefined) out[f.field_key] = pc;
    if (f.formula === 'division' && pc !== undefined) out[f.field_key] = pc >= 60 ? 'First' : pc >= 45 ? 'Second' : pc >= 33 ? 'Third' : 'Fail';
  }
  return out;
}
function age(dob, on = today()) {
  const [y, m, d] = dob.split('-').map(Number), [Y, Mo, Da] = on.split('-').map(Number);
  let months = (Y - y) * 12 + Mo - m; if (Da < d) months--;
  return `${Math.floor(months / 12)} years ${months % 12} months`;
}
module.exports = { quickForm, LOCKED, ensureForm, CORE, loadForm, checkValues, autoValues, today, validAadhaar, validDate, empty, forClass, ADDRESS };

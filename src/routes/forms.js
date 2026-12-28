/** Form Builder (sections and fields of the admission form) and automatic number formats */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query, idParam } = require('../middleware/validate');
const { can, canAny } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const M = require('../lib/masters');
const F = require('../lib/forms');
const N = require('../lib/numbering');

const label = z.string().trim().min(1).max(150), hi = z.string().trim().max(150).nullable().optional(), ids = z.array(z.number().int().positive()).max(50).optional();
const scope = M.scopeOfReq;

// Form as the admission screen draws it, for one class
router.get('/forms/:code', canAny(['forms', 'view'], ['students', 'view'], ['students', 'add']), query(z.object({ class_id: z.coerce.number().int().positive().optional(), all: z.enum(['true', 'false']).default('false') })), h(async (req, res) => {
  const sections = await F.loadForm({ query: q }, scope(req), req.params.code, { classId: req.q.class_id, all: req.q.all === 'true' && req.ctx.perms.has('forms.view') });
  const docs = await M.list(M.DB, scope(req), 'document_type', { active: true, class_id: req.q.class_id });
  res.json({ form: req.params.code, sections, documents: docs.map(({ id, code, name_en, name_hi, extra }) => ({ id, code, name_en, name_hi, min_kb: extra.min_kb ?? 0, max_kb: extra.max_kb ?? 500, required: !!extra.required })) });
}));

async function checkClasses(db, req, list) {
  for (const id of list || []) await M.mustItem(db, scope(req), 'class', id, 'Class');
}
const sectionBody = z.object({ label_en: label, label_hi: hi, class_ids: ids, if_applicable: z.boolean().optional(), sort_order: z.number().int().optional(), is_active: z.boolean().optional() });
router.post('/forms/:code/sections', can('forms', 'add'), body(sectionBody), h(async (req, res) => {
  const out = await tx(async (db) => {
    await F.loadForm(db, scope(req), req.params.code); await checkClasses(db, req, req.body.class_ids);
    const b = req.body, { rows: [s] } = await db.query(
      `INSERT INTO form_section (school_id, form_code, section_key, label_en, label_hi, class_ids, if_applicable, sort_order)
       SELECT $1, $2, 'c' || nextval(pg_get_serial_sequence('form_section', 'id')), $3, $4, COALESCE($5::bigint[], '{}'), COALESCE($6, false), COALESCE($7, max(sort_order) + 1) FROM form_section WHERE school_id = $1 AND form_code = $2 RETURNING *`,
      [req.ctx.schoolId, req.params.code, b.label_en, b.label_hi, b.class_ids, b.if_applicable, b.sort_order]);
    await audit(db, req, { action: 'create', entity: 'form_section', entityId: s.id, summary: `Form section "${s.label_en}" added`, newData: s });
    return s;
  });
  res.status(201).json(out);
}));
router.put('/forms/sections/:id', can('forms', 'edit'), idParam, body(sectionBody.partial()), h(async (req, res) => {
  const out = await tx(async (db) => {
    const { rows: [old] } = await db.query('SELECT * FROM form_section WHERE id = $1 AND school_id = $2 FOR UPDATE', [req.id, req.ctx.schoolId]);
    if (!old) throw E.notFound('Section not found');
    await checkClasses(db, req, req.body.class_ids);
    if (req.body.is_active === false || req.body.class_ids?.length) {
      const { rowCount } = await db.query('SELECT 1 FROM form_field WHERE section_id = $1 AND field_key = ANY($2) LIMIT 1', [old.id, F.LOCKED]);
      if (rowCount) throw E.forbidden('This section has fields that the software needs. It cannot be hidden.');
    }
    const keys = Object.keys(req.body); if (!keys.length) throw E.bad('Nothing to save');
    const { rows: [s] } = await db.query(`UPDATE form_section SET ${keys.map((k, n) => `${k} = $${n + 2}`).join(', ')} WHERE id = $1 RETURNING *`, [old.id, ...keys.map((k) => req.body[k])]);
    await audit(db, req, { action: 'update', entity: 'form_section', entityId: s.id, summary: `Form section "${s.label_en}" changed`, oldData: old, newData: s });
    return s;
  });
  res.json(out);
}));

const TYPES = ['text', 'textarea', 'number', 'date', 'yesno', 'select', 'multiselect', 'mobile', 'email', 'aadhaar', 'address'];
const validation = z.object({ min: z.number().optional(), max: z.number().optional(), min_length: z.number().int().min(0).max(2000).optional(), max_length: z.number().int().min(1).max(2000).optional(), only: z.enum(['digits', 'letters_digits']).optional() }).strict();
const showIf = z.union([z.object({ field: z.string(), equals: z.union([z.boolean(), z.number(), z.string()]) }).strict(), z.object({ field: z.string(), in: z.array(z.union([z.number(), z.string()])).min(1) }).strict()]);
const fieldBody = z.object({ section_id: z.number().int().positive(), label_en: label, label_hi: hi, field_type: z.enum(TYPES), master_type: z.string().nullable().optional(), is_required: z.boolean().optional(), is_unique: z.boolean().optional(), is_quick: z.boolean().optional(), retype: z.boolean().optional(),
  validation: validation.optional(), show_if: showIf.nullable().optional(), class_ids: ids, help_en: z.string().trim().max(200).nullable().optional(), sort_order: z.number().int().optional(), is_active: z.boolean().optional() });

const CAN_UNIQUE = ['text', 'number', 'mobile', 'email', 'aadhaar'];
async function checkField(db, req, code, b, key) {
  if (b.is_unique && !CAN_UNIQUE.includes(b.field_type)) throw E.bad('Duplicates can be checked only in text, number, mobile, email and Aadhaar fields');
  if (b.section_id) {
    const { rowCount } = await db.query('SELECT 1 FROM form_section WHERE id = $1 AND school_id = $2 AND form_code = $3', [b.section_id, req.ctx.schoolId, code]);
    if (!rowCount) throw E.bad('Section not found');
  }
  await checkClasses(db, req, b.class_ids);
  if (b.show_if) {
    const { rows: [t] } = await db.query('SELECT field_key, show_if FROM form_field WHERE school_id = $1 AND form_code = $2 AND field_key = $3', [req.ctx.schoolId, code, b.show_if.field]);
    if (!t || t.field_key === key) throw E.bad('"Open if" field not found');
    if (key && t.show_if?.field === key) throw E.bad('Two fields cannot open each other');
  }
}
router.post('/forms/:code/fields', can('forms', 'add'), body(fieldBody), h(async (req, res) => {
  const out = await tx(async (db) => {
    const b = req.body, code = req.params.code;
    await F.loadForm(db, scope(req), code); await checkField(db, req, code, b);
    const isList = ['select', 'multiselect'].includes(b.field_type);
    if (isList && !b.master_type) throw E.bad('Choose the master (list) for this field');
    if (isList) await M.getType(db, scope(req), b.master_type);
    const { rows } = await db.query('SELECT field_key FROM form_field WHERE school_id = $1 AND form_code = $2', [req.ctx.schoolId, code]);
    const base = `x_${M.slug(b.label_en) || 'field'}`; let key = base; // x_ = the school's own field
    for (let n = 2; rows.some((r) => r.field_key === key); n++) key = `${base}_${n}`;
    const { rows: [f] } = await db.query(
      `INSERT INTO form_field (school_id, form_code, section_id, field_key, label_en, label_hi, field_type, master_type, is_required, retype, validation, show_if, class_ids, help_en, sort_order, is_unique, is_quick)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,false),COALESCE($10,false),COALESCE($11::jsonb,'{}'),$12,COALESCE($13::bigint[],'{}'),$14,COALESCE($15, (SELECT COALESCE(max(sort_order),0)+1 FROM form_field WHERE section_id = $3)), COALESCE($16,false), COALESCE($17,false)) RETURNING *`,
      [req.ctx.schoolId, code, b.section_id, key, b.label_en, b.label_hi, b.field_type, isList ? b.master_type : null, b.is_required, b.retype, b.validation ? JSON.stringify(b.validation) : null, b.show_if ? JSON.stringify(b.show_if) : null, b.class_ids, b.help_en, b.sort_order, b.is_unique, b.is_quick]);
    await audit(db, req, { action: 'create', entity: 'form_field', entityId: f.id, summary: `Form field "${f.label_en}" added`, newData: f });
    return f;
  });
  res.status(201).json(out);
}));
// The type and the list of a field never change, because old records are stored in it. Make a new field instead.
router.put('/forms/fields/:id', can('forms', 'edit'), idParam, body(fieldBody.omit({ field_type: true, master_type: true }).partial()), h(async (req, res) => {
  const out = await tx(async (db) => {
    const { rows: [old] } = await db.query('SELECT * FROM form_field WHERE id = $1 AND school_id = $2 FOR UPDATE', [req.id, req.ctx.schoolId]);
    if (!old) throw E.notFound('Field not found');
    const b = req.body, keys = Object.keys(b); if (!keys.length) throw E.bad('Nothing to save');
    await checkField(db, req, old.form_code, { ...b, field_type: old.field_type }, old.field_key);
    if (b.is_quick && old.field_type === 'auto') throw E.bad('This field fills itself');
    if (old.is_core) {
      if (F.LOCKED.includes(old.field_key) && (b.is_active === false || b.is_required === false)) throw E.forbidden('The software needs this field in every admission. It can be renamed or moved, not hidden or made optional.');
      if (b.class_ids?.length || b.show_if) throw E.forbidden('To hide this field in some classes, open the form of that class.');
      if (b.section_id && F.LOCKED.includes(old.field_key)) { const { rows: [s] } = await db.query('SELECT is_active, class_ids FROM form_section WHERE id = $1', [b.section_id]); if (!s.is_active || s.class_ids.length) throw E.bad('Move it to a section that is open for all classes'); }
    }
    if (b.validation && old.validation.pattern) b.validation = { ...b.validation, pattern: old.validation.pattern };
    const { rows: [f] } = await db.query(`UPDATE form_field SET ${keys.map((k, n) => `${k} = $${n + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
      [old.id, ...keys.map((k) => (['validation', 'show_if'].includes(k) && b[k] ? JSON.stringify(b[k]) : b[k]))]);
    await audit(db, req, { action: 'update', entity: 'form_field', entityId: f.id, summary: `Form field "${f.label_en}" changed`, oldData: old, newData: f });
    return f;
  });
  res.json(out);
}));
router.delete('/forms/fields/:id', can('forms', 'delete'), idParam, h(async (req, res) => {
  await tx(async (db) => {
    const { rows: [f] } = await db.query('SELECT * FROM form_field WHERE id = $1 AND school_id = $2 FOR UPDATE', [req.id, req.ctx.schoolId]);
    if (!f) throw E.notFound('Field not found');
    if (!f.field_key.startsWith('x_')) throw E.forbidden('A ready-made field can be switched off, not deleted');
    const { rowCount } = await db.query('SELECT 1 FROM student WHERE school_id = $1 AND data ? $2 LIMIT 1', [req.ctx.schoolId, f.field_key]);
    if (rowCount) throw E.conflict('Students already have data in this field. Switch it off instead.');
    const { rowCount: dep } = await db.query("SELECT 1 FROM form_field WHERE school_id = $1 AND show_if ->> 'field' = $2 LIMIT 1", [req.ctx.schoolId, f.field_key]);
    if (dep) throw E.conflict('Another field opens because of this field');
    await db.query('DELETE FROM form_field WHERE id = $1', [f.id]);
    await audit(db, req, { action: 'delete', entity: 'form_field', entityId: f.id, summary: `Form field "${f.label_en}" deleted`, oldData: f });
  });
  res.json({ ok: true });
}));

// ----- One class: only what is different from the common form. null = same as the common form again -----
const classes = z.array(z.number().int().positive()).min(1).max(50), nb = z.boolean().nullable().optional(), nt = z.string().trim().min(1).max(150).nullable().optional();
async function saveForClasses(db, req, what, b) {
  const T = what === 'field' ? { t: 'form_field', o: 'form_field_class', c: 'field_id' } : { t: 'form_section', o: 'form_section_class', c: 'section_id' };
  const { rows: [x] } = await db.query(`SELECT * FROM ${T.t} WHERE id = $1 AND school_id = $2 FOR UPDATE`, [req.id, req.ctx.schoolId]);
  if (!x) throw E.notFound(what === 'field' ? 'Field not found' : 'Section not found');
  const { class_ids: list, ...v } = b, keys = Object.keys(v); if (!keys.length) throw E.bad('Nothing to save');
  await checkClasses(db, req, list);
  const locked = what === 'field' ? F.LOCKED.includes(x.field_key) : (await db.query('SELECT 1 FROM form_field WHERE section_id = $1 AND field_key = ANY($2) LIMIT 1', [x.id, F.LOCKED])).rowCount > 0;
  if (locked && (v.is_active === false || v.is_required === false)) throw E.forbidden('The software needs this in every class. It can be renamed or moved, not hidden or made optional.');
  for (const c of new Set(list)) await db.query(`INSERT INTO ${T.o} (${T.c}, class_id, updated_by, ${keys.join(', ')}) VALUES ($1,$2,$3,${keys.map((_, n) => `$${n + 4}`).join(',')})
    ON CONFLICT (${T.c}, class_id) DO UPDATE SET updated_by = EXCLUDED.updated_by, updated_at = now(), ${keys.map((k) => `${k} = EXCLUDED.${k}`).join(', ')}`, [x.id, c, req.ctx.userId, ...keys.map((k) => v[k])]);
  // nothing different any more: forget the row
  await db.query(`DELETE FROM ${T.o} WHERE ${T.c} = $1 AND num_nonnulls(is_active, label_en, label_hi, sort_order${what === 'field' ? ', is_required, is_quick, help_en' : ''}) = 0`, [x.id]);
  await audit(db, req, { action: 'update', entity: `${T.t}_class`, entityId: x.id, summary: `Form of ${await classNames(db, req, list)}: "${x.label_en}" changed`, newData: b });
}
const classNames = async (db, req, list) => { const m = await M.byIds(db, scope(req), list); return [...new Set(list)].map((i) => m.get(i)?.name_en).join(', '); };
router.put('/forms/fields/:id/classes', can('forms', 'edit'), idParam, body(z.object({ class_ids: classes, is_active: nb, is_required: nb, is_quick: nb, label_en: nt, label_hi: nt, help_en: z.string().trim().max(200).nullable().optional() }).strict()), h(async (req, res) => { await tx((db) => saveForClasses(db, req, 'field', req.body)); res.json({ ok: true }); }));
router.put('/forms/sections/:id/classes', can('forms', 'edit'), idParam, body(z.object({ class_ids: classes, is_active: nb, label_en: nt, label_hi: nt }).strict()), h(async (req, res) => { await tx((db) => saveForClasses(db, req, 'section', req.body)); res.json({ ok: true }); }));
// Sequence in one class: all fields of a section, or all sections
router.put('/forms/:code/classes/:classId/order', can('forms', 'edit'), body(z.object({ what: z.enum(['fields', 'sections']), ids: z.array(z.number().int().positive()).min(1).max(300) })), h(async (req, res) => {
  await tx(async (db) => {
    const c = Number(req.params.classId), f = req.body.what === 'fields', ids2 = [...new Set(req.body.ids)]; await checkClasses(db, req, [c]);
    const { rowCount } = await db.query(`SELECT 1 FROM ${f ? 'form_field' : 'form_section'} WHERE school_id = $1 AND form_code = $2 AND id = ANY($3::bigint[])`, [req.ctx.schoolId, req.params.code, ids2]); if (rowCount !== ids2.length) throw E.notFound('Field not found');
    for (const [n, i] of ids2.entries()) await db.query(`INSERT INTO ${f ? 'form_field_class (field_id' : 'form_section_class (section_id'}, class_id, sort_order, updated_by) VALUES ($1,$2,$3,$4) ON CONFLICT (${f ? 'field_id' : 'section_id'}, class_id) DO UPDATE SET sort_order = EXCLUDED.sort_order`, [i, c, n + 1, req.ctx.userId]);
    await audit(db, req, { action: 'update', entity: 'form_class', entityId: c, summary: `Form of ${await classNames(db, req, [c])}: sequence changed` });
  });
  res.json({ ok: true });
}));
const wipe = async (db, req, code, list) => { for (const [o, c, t] of [['form_field_class', 'field_id', 'form_field'], ['form_section_class', 'section_id', 'form_section']]) await db.query(`DELETE FROM ${o} USING ${t} t WHERE ${o}.${c} = t.id AND t.school_id = $1 AND t.form_code = $2 AND ${o}.class_id = ANY($3::bigint[])`, [req.ctx.schoolId, code, list]); };
// The class follows the common form again
router.delete('/forms/:code/classes/:classId', can('forms', 'edit'), h(async (req, res) => {
  await tx(async (db) => { const c = Number(req.params.classId); await checkClasses(db, req, [c]); await wipe(db, req, req.params.code, [c]); await audit(db, req, { action: 'reset', entity: 'form_class', entityId: c, summary: `Form of ${await classNames(db, req, [c])} is the common form again` }); });
  res.json({ ok: true });
}));
// Make other classes exactly like this one
router.post('/forms/:code/classes/copy', can('forms', 'edit'), body(z.object({ from_class_id: z.number().int().positive(), to_class_ids: classes })), h(async (req, res) => {
  await tx(async (db) => {
    const { from_class_id: from, to_class_ids: to0 } = req.body, to = [...new Set(to0)].filter((c) => c !== from); if (!to.length) throw E.bad('Select at least one other class'); await checkClasses(db, req, [from, ...to]);
    const a = await F.loadForm(db, scope(req), req.params.code, { classId: from, all: true }); await wipe(db, req, req.params.code, to);
    for (const c of to) {
      const b = await F.loadForm(db, scope(req), req.params.code, { classId: c, all: true }), sec = new Map(b.map((s) => [s.id, s])), fld = new Map(b.flatMap((s) => s.fields).map((f) => [f.id, f]));
      const diff = (x, y, ks) => ks.map((k) => (x[k] === y[k] ? null : x[k] ?? '')); // only real differences, so later changes of the common form still arrive
      for (const s of a) {
        const d = diff(s, sec.get(s.id), ['is_active', 'label_en', 'label_hi', 'sort_order']); if (d.some((v) => v !== null)) await db.query('INSERT INTO form_section_class (section_id, class_id, updated_by, is_active, label_en, label_hi, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)', [s.id, c, req.ctx.userId, ...d]);
        for (const f of s.fields) { const e = diff(f, fld.get(f.id), ['is_active', 'is_required', 'label_en', 'label_hi', 'help_en', 'sort_order', 'is_quick']); if (e.some((v) => v !== null)) await db.query('INSERT INTO form_field_class (field_id, class_id, updated_by, is_active, is_required, label_en, label_hi, help_en, sort_order, is_quick) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [f.id, c, req.ctx.userId, ...e]); }
      }
    }
    await audit(db, req, { action: 'form_copy', entity: 'form_class', entityId: from, summary: `Form of ${await classNames(db, req, [from])} given to ${await classNames(db, req, to)}` });
  });
  res.json({ ok: true });
}));

// ----- Number formats -----
router.get('/number-series', can('settings', 'view'), h(async (req, res) => {
  const db = { query: q }, { school, session } = await N.context(db, req.ctx.schoolId, req.ctx.sessionId), out = [];
  for (const code of Object.keys(N.SERIES)) {
    const c = await N.config(db, req.ctx.schoolId, code);
    const { rows: [r] } = await q('SELECT last_no FROM number_counter WHERE school_id = $1 AND code = $2 AND period = $3', [req.ctx.schoolId, code, c.reset_yearly ? session.name : '']);
    out.push({ ...c, last_no: r?.last_no || 0, next: N.make(c, school, session, (r?.last_no || 0) + 1) });
  }
  res.json(out);
}));
// next_no: e.g. the school's register is already at SR 4512 -> next_no 4513
router.put('/number-series/:code', can('settings', 'edit'), body(z.object({ format: z.string().trim().min(3).max(60).optional(), reset_yearly: z.boolean().optional(), next_no: z.number().int().positive().max(1e12).optional() })), h(async (req, res) => {
  const out = await tx(async (db) => {
    const old = await N.config(db, req.ctx.schoolId, req.params.code), c = { ...old, ...Object.fromEntries(Object.entries(req.body).filter(([k, v]) => k !== 'next_no' && v !== undefined)) };
    N.checkFormat(c.format, c.reset_yearly);
    await db.query(`INSERT INTO number_series (school_id, code, format, reset_yearly, updated_by) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (school_id, code) DO UPDATE SET format = EXCLUDED.format, reset_yearly = EXCLUDED.reset_yearly, updated_by = EXCLUDED.updated_by, updated_at = now()`, [req.ctx.schoolId, c.code, c.format, c.reset_yearly, req.ctx.userId]);
    const { school, session } = await N.context(db, req.ctx.schoolId, req.ctx.sessionId), period = c.reset_yearly ? session.name : '';
    if (req.body.next_no) await db.query(`INSERT INTO number_counter (school_id, code, period, last_no) VALUES ($1,$2,$3,$4) ON CONFLICT (school_id, code, period) DO UPDATE SET last_no = EXCLUDED.last_no`, [req.ctx.schoolId, c.code, period, req.body.next_no - 1]);
    const { rows: [r] } = await db.query('SELECT last_no FROM number_counter WHERE school_id = $1 AND code = $2 AND period = $3', [req.ctx.schoolId, c.code, period]);
    await audit(db, req, { action: 'update', entity: 'number_series', entityId: c.code, summary: `${c.name_en} format changed`, oldData: old, newData: { ...c, next_no: req.body.next_no } });
    return { ...c, next: N.make(c, school, session, (r?.last_no || 0) + 1) };
  });
  res.json(out);
}));
module.exports = router;

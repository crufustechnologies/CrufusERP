/** Old students from Excel, with their SR No., class, TC and old dues. First check (dry_run), then import; all rows or none. */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { query } = require('../middleware/validate');
const { can, requireOpenSession } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { dryRun } = require('../lib/settings');
const { toExcel, sendExcel, fromExcel, upload, norm } = require('../lib/excel');
const M = require('../lib/masters');
const F = require('../lib/forms');
const S = require('../lib/students');
const D = require('../lib/duplicates');
const { issueTc } = require('./tc');
const { nextNumber, noteUsed } = require('../lib/numbering');
const DB = { query: q };

const FIXED = ['SR No.', 'Student ID', 'Class *', 'Section', 'Class Roll No.', 'Status', 'TC No.', 'TC Date', 'Old Dues'];
const STATUS = { '': 'active', active: 'active', suspended: 'suspended', dropout: 'dropout', left: 'left', tc: 'left', 'passed out': 'passed_out', passed_out: 'passed_out' };
/** One column per field; an address becomes several columns. Same label twice -> section name in front. */
async function columns(db, scope) {
  const sections = await F.loadForm(db, scope, 'admission'), list = [];
  for (const s of sections) for (const f of s.fields) {
    if (['auto', 'students'].includes(f.field_type)) continue;
    if (f.field_type === 'address') for (const k of F.ADDRESS) list.push({ f, part: k, title: `${f.label_en}: ${k.replace(/_/g, ' ')}`, s }); else list.push({ f, title: f.label_en, s });
  }
  const seen = (t) => list.filter((x) => norm(x.title) === norm(t)).length + FIXED.filter((x) => norm(x) === norm(t)).length;
  const dup = new Set(list.filter((x) => seen(x.title) > 1)); for (const x of dup) x.title = `${x.s.label_en}: ${x.title}`;
  for (const [n, x] of list.entries()) if (list.findIndex((y) => norm(y.title) === norm(x.title)) !== n) x.title = `${x.title} [${x.f.field_key}]`;
  return { sections, list };
}
const MUST = ['name_en'];
router.get('/student-import/template', can('bulk_import', 'import'), h(async (req, res) => {
  const { list } = await columns(DB, M.scopeOfReq(req)), help = [['Class', (await M.list(DB, M.scopeOfReq(req), 'class', { active: true })).map((c) => c.name_en).join(', ')], ['Section', (await M.list(DB, M.scopeOfReq(req), 'section', { active: true })).map((c) => c.name_en).join(', ')],
    ['Status', 'Active, Suspended, Dropout, Left, Passed out (blank = Active)'], ['Dates', 'DD/MM/YYYY'], ['Yes / No', 'Yes or No']];
  for (const t of [...new Set(list.map((x) => x.f.master_type).filter(Boolean))]) { const items = await M.list(DB, M.scopeOfReq(req), t, { active: true }); help.push([list.filter((x) => x.f.master_type === t).map((x) => x.title).join(' / '), items.slice(0, 80).map((i) => i.name_en).join(', ') || '(this master is empty)']); }
  sendExcel(res, 'student_import', await toExcel([{ name: 'Students', columns: [...FIXED.map((title) => ({ title })), ...list.map((x) => ({ title: MUST.includes(x.f.field_key) ? `${x.title} *` : x.title }))], rows: [] }, { name: 'Help', columns: [{ title: 'Column', width: 40 }, { title: 'What to write', width: 100 }], rows: help }]));
}));

function readDate(v) {
  const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/), s = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v;
  if (!F.validDate(s)) throw E.bad(`"${v}" is not a date. Write DD/MM/YYYY`); return s;
}
async function importRows(db, req, rows, head, fileName) {
  const scope = M.scopeOfReq(req), { sections, list } = await columns(db, scope), errors = [], warnings = [], types = new Map();
  const known = new Set([...FIXED, ...list.map((x) => x.title)].map(norm)), extra = head.filter((t) => !known.has(t)); if (extra.length) throw E.bad('Unknown columns. Download the template first.', { columns: extra });
  const find = async (type, text) => {
    if (!types.has(type)) { const m = new Map(); for (const i of await M.list(db, scope, type, { active: true })) for (const k of new Set([i.code, i.name_en, i.name_hi, i.short_name].filter(Boolean).map((s) => s.toLowerCase()))) m.set(k, m.has(k) ? 'many' : i.id); types.set(type, m); }
    const v = types.get(type).get(text.toLowerCase()); if (!v) throw E.bad(`"${text}" is not in the list`); if (v === 'many') throw E.bad(`"${text}" matches more than one item. Write its code.`); return v;
  };
  const { rows: [batch] } = await db.query('INSERT INTO import_batch (school_id, session_id, file_name, row_count, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id', [req.ctx.schoolId, req.ctx.sessionId, fileName, rows.length, req.ctx.userId]);
  for (const [series, title] of [['sr_no', 'SR No.'], ['student_id', 'Student ID'], ['tc_no', 'TC No.']]) await noteUsed(db, req.ctx.schoolId, req.ctx.sessionId, series, rows.map((r) => r[norm(title)]));
  let done = 0;
  for (const r of rows) {
    const bad = [], tryIt = async (title, fn) => { try { return await fn(); } catch (e) { if (!e.status) throw e; bad.push({ column: title, message: e.message }); return undefined; } };
    await db.query('SAVEPOINT r');
    try {
      const values = {};
      for (const x of list) {
        const v = r[norm(x.title)]; if (!v) continue;
        await tryIt(x.title, async () => {
          const t = x.f.field_type, k = x.f.field_key;
          if (x.part) { values[k] = { ...values[k], [x.part]: v }; return; }
          if (t === 'number') { if (!/^-?\d+(\.\d+)?$/.test(v)) throw E.bad('number required'); values[k] = Number(v); }
          else if (t === 'yesno') { if (!/^(yes|no|y|n|हाँ|नहीं)$/i.test(v)) throw E.bad('write Yes or No'); values[k] = /^(y|yes|हाँ)$/i.test(v); }
          else if (t === 'date') values[k] = readDate(v); else if (t === 'select') values[k] = await find(x.f.master_type, v); else if (t === 'multiselect') { values[k] = []; for (const p of v.split(',')) values[k].push(await find(x.f.master_type, p.trim())); } else values[k] = v;
        });
      }
      const g = (t) => r[norm(t)] || '', status = STATUS[g('Status').toLowerCase()];
      if (!status) bad.push({ column: 'Status', message: `"${g('Status')}" is not correct` });
      const classId = await tryIt('Class', async () => { if (!g('Class *')) throw E.bad('Class is required'); return find('class', g('Class *')); }), sectionId = g('Section') ? await tryIt('Section', () => find('section', g('Section'))) : null;
      const roll = g('Class Roll No.'), due = g('Old Dues').replace(/,/g, ''), sr = g('SR No.'), code = g('Student ID'), tcNo = g('TC No.');
      if (roll && !/^\d{1,5}$/.test(roll)) bad.push({ column: 'Class Roll No.', message: 'number required' }); if (due && !/^\d+(\.\d{1,2})?$/.test(due)) bad.push({ column: 'Old Dues', message: 'amount required' });
      const tcDate = g('TC Date') ? await tryIt('TC Date', async () => readDate(g('TC Date'))) : undefined;
      if (tcNo && status !== 'left') bad.push({ column: 'TC No.', message: 'Write "Left" in Status when a TC is given' }); if (status === 'left' && tcNo && !g('TC Date')) bad.push({ column: 'TC Date', message: 'TC date is required' });
      if (!values.name_en) bad.push({ column: 'Name', message: "Student's name is required" });
      if (status && ['active', 'suspended'].includes(status) && !sr) warnings.push({ row: r._row, message: 'SR No. is blank; the next number will be given' });
      if (!bad.length) {
        const formOfClass = await F.loadForm(db, scope, 'admission', { classId });
        const c = await F.checkValues(db, scope, formOfClass, values, { strict: false }); for (const e of c.errors) bad.push({ column: e.label || e.field, message: e.message });
        if (!bad.length) await tryIt('', async () => {
          if (sr && (await db.query('SELECT 1 FROM student WHERE school_id = $1 AND sr_no = $2 AND NOT is_deleted', [req.ctx.schoolId, sr])).rowCount) throw E.conflict(`SR No. ${sr} is already in the software`);
          if (code && (await db.query('SELECT 1 FROM student WHERE school_id = $1 AND student_code = $2', [req.ctx.schoolId, code])).rowCount) throw E.conflict(`Student ID ${code} is already in the software`);
          if (['active', 'suspended'].includes(status)) { const twin = await D.findStudents(db, req, formOfClass, c.values), sure = twin.find((t) => t.field !== 'name_en'); if (sure) throw E.conflict(`${sure.label} is already registered: ${sure.student.name_en}, ID ${sure.student.student_code}`); if (twin.length) warnings.push({ row: r._row, message: `Looks like the same student: ${twin[0].student.name_en}, ID ${twin[0].student.student_code}` }); }
          const place = await S.checkPlacement(db, req, { class_id: classId, section_id: sectionId }, null, { capacity: false }), first = status === 'left' && tcNo ? 'active' : status;
          const s = await S.insertStudent(db, req, { placement: place, roll_no: roll ? Number(roll) : null, values: c.values, status: first, student_code: code || undefined, sr_no: sr || await nextNumber(db, req.ctx.schoolId, req.ctx.sessionId, 'sr_no'), is_new: false, batchId: batch.id });
          await db.query('UPDATE student SET verified_by = $2, verified_at = now() WHERE id = $1', [s.id, req.ctx.userId]);
          if (status === 'left' && tcNo) await issueTc(db, req, { ...s, enrollment: { ...s.enrollment, session_name: req.ctx.session.name } }, { tc_no: tcNo, issue_date: tcDate, leaving_date: tcDate, remarks: 'Old record' });
          else if (['left', 'passed_out'].includes(status)) await db.query('UPDATE student_enrollment SET outcome = $2 WHERE id = $1', [s.enrollment.id, status]);
          if (Number(due) > 0) await db.query('INSERT INTO student_opening_due (student_id, school_id, session_id, amount, note) VALUES ($1,$2,$3,$4,$5)', [s.id, req.ctx.schoolId, req.ctx.sessionId, due, 'From old record']);
          const missing = formOfClass.flatMap((x) => (x.if_applicable ? [] : x.fields)).filter((f) => f.is_required && !f.show_if && F.empty(c.values[f.field_key])).map((f) => f.label_en); if (missing.length) warnings.push({ row: r._row, message: `Fill later: ${missing.join(', ')}` });
        });
      }
    } catch (e) { if (e.code !== '23505') throw e; bad.push({ column: '', message: 'Same number is already used in another row' }); }
    if (bad.length) { await db.query('ROLLBACK TO SAVEPOINT r'); errors.push({ row: r._row, name: r[norm(list.find((x) => x.f.field_key === 'name_en').title)] || '', problems: bad }); } else { await db.query('RELEASE SAVEPOINT r'); done++; }
  }
  return { batch_id: batch.id, total: rows.length, imported: done, errors: errors.slice(0, 300), error_count: errors.length, warnings: warnings.slice(0, 300), warning_count: warnings.length };
}
router.post('/student-import', can('bulk_import', 'import'), requireOpenSession, upload(10), query(z.object({ dry_run: z.enum(['true', 'false']).default('false') })), h(async (req, res) => {
  if (!req.ctx.sessionId) throw E.bad('Create an academic session first');
  const { rows, columns: head } = await fromExcel(req.file.buffer, { maxRows: 2000 }), name = String(req.file.originalname || '').slice(0, 200);
  if (req.q.dry_run === 'true') { const { batch_id, imported, ...r } = await dryRun((db) => importRows(db, req, rows, head, name)); return res.json({ dry_run: true, ready: imported, ...r }); }
  res.status(201).json(await tx(async (db) => {
    const r = await importRows(db, req, rows, head, name); if (r.error_count) throw E.bad('Nothing was imported. Correct these rows and try again.', { errors: r.errors, error_count: r.error_count });
    await audit(db, req, { action: 'import', entity: 'student', entityId: r.batch_id, summary: `${r.imported} old students imported from ${name}` }); return r;
  }));
}));
router.get('/student-import/batches', can('bulk_import', 'view'), h(async (req, res) => {
  const { rows } = await q('SELECT b.id, b.file_name, b.row_count, b.created_at, u.full_name AS created_by FROM import_batch b LEFT JOIN app_user u ON u.id = b.created_by WHERE b.school_id = $1 ORDER BY b.id DESC LIMIT 200', [req.ctx.schoolId]); res.json(rows);
}));
module.exports = router;

/** Admission fee per class, receipts (take, print, cancel) and the day's collection */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query, idParam } = require('../middleware/validate');
const { can, canAny, requireOpenSession } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const M = require('../lib/masters');
const S = require('../lib/students');
const F = require('../lib/forms');
const { feeBody, line, takeFee, checkLines } = require('../lib/fees');
const { page, schoolHead, esc, dmy, rupees } = require('../lib/print');
const { toExcel, sendExcel } = require('../lib/excel');
const DB = { query: q }, id = z.number().int().positive();

router.get('/admission-fees', canAny(['fees', 'view'], ['fees', 'add'], ['fees', 'edit']), query(z.object({ class_id: z.coerce.number().int().optional() })), h(async (req, res) => {
  const { rows } = await q('SELECT class_id, fee_head_id, amount::float AS amount FROM admission_fee WHERE school_id = $1 AND session_id = $2 AND ($3::bigint IS NULL OR class_id = $3)', [req.ctx.schoolId, req.ctx.sessionId, req.q.class_id || null]);
  const n = await M.byIds(DB, M.scopeOfReq(req), rows.map((r) => r.fee_head_id)); res.json(rows.map((r) => ({ ...r, name_en: n.get(r.fee_head_id)?.name_en, name_hi: n.get(r.fee_head_id)?.name_hi, sort: n.get(r.fee_head_id)?.sort_order })).sort((a, b) => a.sort - b.sort));
}));
// The same amounts for one or many classes; empty lines = no admission fee
router.put('/admission-fees', can('fees', 'edit'), requireOpenSession, body(z.object({ class_ids: z.array(id).min(1).max(50), lines: z.array(line).max(30) })), h(async (req, res) => {
  await tx(async (db) => {
    if (!req.ctx.sessionId) throw E.bad('Create an academic session first'); await checkLines(db, req, req.body.lines);
    for (const c of new Set(req.body.class_ids)) { await M.mustItem(db, M.scopeOfReq(req), 'class', c, 'Class'); await db.query('DELETE FROM admission_fee WHERE school_id = $1 AND session_id = $2 AND class_id = $3', [req.ctx.schoolId, req.ctx.sessionId, c]); for (const l of req.body.lines) await db.query('INSERT INTO admission_fee (school_id, session_id, class_id, fee_head_id, amount) VALUES ($1,$2,$3,$4,$5)', [req.ctx.schoolId, req.ctx.sessionId, c, l.fee_head_id, l.amount]); }
    await audit(db, req, { action: 'update', entity: 'admission_fee', summary: 'Admission fee changed', newData: req.body });
  });
  res.json({ ok: true });
}));

router.post('/students/:id/receipts', can('fees', 'add'), requireOpenSession, idParam, body(feeBody), h(async (req, res) => {
  res.status(201).json(await tx(async (db) => { const s = await S.getStudent(db, req, req.id, { lock: true }); if (s.enrollment?.session_id !== req.ctx.sessionId) throw E.conflict('This student is not in the selected session'); return takeFee(db, req, s, req.body); }));
}));
const listQ = query(z.object({ from: z.string().refine(F.validDate).optional(), to: z.string().refine(F.validDate).optional(), q: z.string().trim().optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50) }));
// The list shows every student's receipts: never for a student or parent login, whatever the role says
const allOnly = (req, res, next) => (req.scope === 'all' && !['student', 'parent'].includes(req.ctx.user.user_type) ? next() : next(E.forbidden('Permission for all records is needed')));
async function list(req, paged) {
  const f = req.q, p = [req.ctx.schoolId, req.ctx.sessionId, f.from || null, f.to || null, f.q ? `%${f.q}%` : null], w = 'r.school_id = $1 AND r.session_id = $2 AND ($3::date IS NULL OR r.receipt_date >= $3) AND ($4::date IS NULL OR r.receipt_date <= $4) AND ($5::text IS NULL OR r.receipt_no ILIKE $5 OR st.name_en ILIKE $5 OR st.admission_no ILIKE $5 OR r.ref_no ILIKE $5)', from = 'FROM fee_receipt r JOIN student st ON st.id = r.student_id';
  const { rows: sum } = await q(`SELECT r.mode_id, count(*)::int AS receipts, sum(r.total)::float AS total ${from} WHERE ${w} AND r.cancelled_at IS NULL GROUP BY 1`, p), { rows: [{ total }] } = await q(`SELECT count(*)::int AS total ${from} WHERE ${w}`, p);
  const { rows } = await q(`SELECT r.id, r.receipt_no, r.receipt_date, r.total::float AS total, r.mode_id, r.ref_no, r.cancelled_at, r.cancel_reason, st.id AS student_id, st.name_en, st.admission_no, st.student_code, u.full_name AS collected_by ${from} LEFT JOIN app_user u ON u.id = r.collected_by WHERE ${w} ORDER BY r.id DESC ${paged ? `LIMIT ${f.limit} OFFSET ${(f.page - 1) * f.limit}` : 'LIMIT 50000'}`, p);
  const n = await M.byIds(DB, M.scopeOfReq(req), [...sum, ...rows].map((r) => r.mode_id)), nm = (r) => ({ ...r, mode: n.get(r.mode_id)?.name_en, mode_hi: n.get(r.mode_id)?.name_hi });
  return { total, page: f.page, limit: f.limit, collected: Math.round(sum.reduce((a, s) => a + s.total, 0) * 100) / 100, by_mode: sum.map(nm), rows: rows.map(nm) };
}
router.get('/receipts', can('fees', 'view'), allOnly, listQ, h(async (req, res) => res.json(await list(req, true))));
router.get('/receipts/export', can('fees', 'export'), allOnly, listQ, h(async (req, res) => {
  const { rows } = await list(req, false); await audit(DB, req, { action: 'export', entity: 'fee_receipt', summary: `${rows.length} receipts exported` });
  sendExcel(res, 'receipts', await toExcel([{ name: 'Receipts', columns: ['Receipt No.', 'Date', 'Admission No.', 'Student ID', "Student's Name", 'Amount', 'Mode', 'Reference No.', 'Taken by', 'Cancelled'].map((title) => ({ title })), rows: rows.map((r) => [r.receipt_no, dmy(r.receipt_date), r.admission_no, r.student_code, r.name_en, r.total, r.mode, r.ref_no, r.collected_by, r.cancelled_at ? r.cancel_reason : '']) }]));
}));
router.get('/receipts/:id/print', can('fees', 'print'), idParam, h(async (req, res) => {
  const { rows: [r] } = await q('SELECT r.*, r.total::float AS total, u.full_name AS by_name FROM fee_receipt r LEFT JOIN app_user u ON u.id = r.collected_by WHERE r.id = $1 AND r.school_id = $2', [req.id, req.ctx.schoolId]); if (!r) throw E.notFound('Receipt not found');
  const s = await S.getStudent(DB, req, r.student_id), { rows: lines } = await q('SELECT fee_head_id, amount::float AS amount FROM fee_receipt_line WHERE receipt_id = $1', [r.id]), n = await M.byIds(DB, M.scopeOfReq(req), [...lines.map((l) => l.fee_head_id), r.mode_id, s.enrollment?.class_id, s.enrollment?.section_id]), nm = (i) => n.get(i)?.name_en || '';
  const { rows: [{ print_count: c }] } = await q('UPDATE fee_receipt SET print_count = print_count + 1 WHERE id = $1 RETURNING print_count', [r.id]), head = await schoolHead(req), money = (x) => x.toLocaleString('en-IN', { minimumFractionDigits: 2 });
  const tight = lines.length > 2, apart = lines.length > 3; // both copies on one A4 page when they fit, otherwise a page each
  const one = (copy) => `<h2 style="text-align:center;margin:4px 0">FEE RECEIPT / शुल्क रसीद <span style="font-weight:400">(${copy})</span></h2>${r.cancelled_at ? '<h2 style="text-align:center">CANCELLED / रद्द</h2>' : c > 1 ? '<p style="text-align:right;margin:0"><b>DUPLICATE COPY</b></p>' : ''}
<table class="plain"><tr><td>Receipt No.: <b>${esc(r.receipt_no)}</b></td><td>Date: <b>${dmy(r.receipt_date)}</b></td><td>Admission No.: <b>${esc(s.admission_no || s.student_code)}</b></td></tr><tr><td>Name: <b>${esc(s.name_en)}</b></td><td>Father: <b>${esc(s.father_name)}</b></td><td>Class: <b>${esc(`${nm(s.enrollment?.class_id)} ${nm(s.enrollment?.section_id)}`)}</b></td></tr></table>
<table><thead><tr><th>S.N.</th><th>Fee / शुल्क</th><th style="text-align:right">Amount (₹)</th></tr></thead><tbody>${lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(nm(l.fee_head_id))}</td><td style="text-align:right">${money(l.amount)}</td></tr>`).join('')}<tr><td colspan="2"><b>Total / कुल</b></td><td style="text-align:right"><b>${money(r.total)}</b></td></tr></tbody></table>
<p>${esc(rupees(r.total))}. Paid by ${esc(nm(r.mode_id))}${r.ref_no ? `, No. ${esc(r.ref_no)}` : ''}.${r.remarks ? ` ${esc(r.remarks)}` : ''}</p><p style="text-align:right;margin:${tight ? 14 : 26}px 0 0">Cashier: ${esc(r.by_name)}</p>`;
  res.type('html').send(page(head, `Receipt ${r.receipt_no}`, `${one('School copy')}<div style="${apart ? 'break-before:page' : `border-top:1px dashed #000;margin:${tight ? 10 : 22}px 0 0;padding-top:${tight ? 8 : 18}px`}"><h1 style="text-align:center">${esc(head.name)}</h1></div>${one('Parent copy')}`));
}));
router.post('/receipts/:id/cancel', can('fees', 'delete'), requireOpenSession, idParam, body(z.object({ reason: z.string().trim().min(3).max(300) })), h(async (req, res) => {
  await tx(async (db) => {
    const { rows: [r] } = await db.query('UPDATE fee_receipt SET cancelled_at = now(), cancelled_by = $3, cancel_reason = $4 WHERE id = $1 AND school_id = $2 AND session_id = $5 AND cancelled_at IS NULL RETURNING id, receipt_no, total::float AS total, student_id', [req.id, req.ctx.schoolId, req.ctx.userId, req.body.reason, req.ctx.sessionId]); if (!r) throw E.notFound('Receipt not found in this session, or already cancelled');
    await S.getStudent(db, req, r.student_id); await audit(db, req, { action: 'receipt_cancel', entity: 'fee_receipt', entityId: r.id, summary: `Receipt ${r.receipt_no} (₹${r.total}) cancelled: ${req.body.reason}` });
  });
  res.json({ ok: true });
}));
module.exports = router;

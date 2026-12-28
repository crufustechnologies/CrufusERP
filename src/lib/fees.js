/** Fee receipts. All sums in paise (whole numbers), so 0.1 + 0.2 never goes wrong. */
const { z } = require('zod');
const { E } = require('./errors');
const { audit } = require('./audit');
const M = require('./masters');
const F = require('./forms');
const { nextNumber } = require('./numbering');

const money = z.number().positive().max(1e7).refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'At most 2 digits after the point');
const line = z.object({ fee_head_id: z.number().int().positive(), amount: money }).strict();
const feeBody = z.object({ lines: z.array(line).min(1, 'Write at least one amount').max(30), mode_id: z.number().int().positive(), ref_no: z.string().trim().max(60).nullable().optional(), date: z.string().refine(F.validDate, 'Use YYYY-MM-DD').optional(),
  remarks: z.string().trim().max(300).nullable().optional(), request_key: z.uuid() }).strict();

async function checkLines(db, req, lines) {
  if (new Set(lines.map((l) => l.fee_head_id)).size !== lines.length) throw E.bad('The same fee head is written twice');
  for (const l of lines) await M.mustItem(db, M.scopeOfReq(req), 'fee_head', l.fee_head_id, 'Fee head');
}
/** Must run inside tx(). Pressing the button twice, or sending again on a weak network, gives the same receipt. */
async function takeFee(db, req, s, b) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`fee:${req.ctx.schoolId}:${b.request_key}`]);
  const { rows: [same] } = await db.query('SELECT id, student_id, receipt_no, total::float AS total FROM fee_receipt WHERE school_id = $1 AND request_key = $2', [req.ctx.schoolId, b.request_key]);
  if (same) { if (same.student_id !== s.id) throw E.conflict('This payment was already saved for another student'); return { ...same, repeated: true }; }
  if (['rejected'].includes(s.status_code)) throw E.conflict('The admission was rejected');
  await checkLines(db, req, b.lines);
  const mode = await M.mustItem(db, M.scopeOfReq(req), 'payment_mode', b.mode_id, 'Payment mode');
  if (mode.code !== 'cash' && !b.ref_no) throw E.bad(`Write the ${mode.name_en} reference / cheque number`, [{ field: 'ref_no', message: 'required' }]);
  const date = b.date || F.today(); if (date > F.today()) throw E.bad('Receipt date cannot be in the future', [{ field: 'date', message: 'in the future' }]);
  const total = b.lines.reduce((a, l) => a + Math.round(l.amount * 100), 0) / 100, no = await nextNumber(db, req.ctx.schoolId, req.ctx.sessionId, 'receipt_no');
  const { rows: [r] } = await db.query(`INSERT INTO fee_receipt (school_id, session_id, student_id, receipt_no, receipt_date, total, mode_id, ref_no, remarks, request_key, collected_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, student_id, receipt_no, total::float AS total`,
    [req.ctx.schoolId, req.ctx.sessionId, s.id, no, date, total, mode.id, b.ref_no || null, b.remarks || null, b.request_key, req.ctx.userId]);
  for (const l of b.lines) await db.query('INSERT INTO fee_receipt_line (receipt_id, fee_head_id, amount) VALUES ($1,$2,$3)', [r.id, l.fee_head_id, l.amount]);
  await audit(db, req, { action: 'fee_receipt', entity: 'fee_receipt', entityId: r.id, summary: `Receipt ${no}: ₹${total} from ${s.name_en} (${s.student_code}), ${mode.name_en}`, newData: { ...b, request_key: undefined, total } });
  return r;
}
async function receiptsOf(db, studentId) {
  return (await db.query(`SELECT r.id, r.receipt_no, r.receipt_date, r.total::float AS total, r.session_id, r.cancelled_at, r.cancel_reason, u.full_name AS collected_by FROM fee_receipt r LEFT JOIN app_user u ON u.id = r.collected_by WHERE r.student_id = $1 ORDER BY r.id`, [studentId])).rows;
}
module.exports = { feeBody, line, takeFee, checkLines, receiptsOf };

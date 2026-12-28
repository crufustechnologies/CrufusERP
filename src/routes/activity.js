const router = require('express').Router();
const { z } = require('zod');
const { q } = require('../db');
const { h } = require('../lib/errors');
const { query } = require('../middleware/validate');
const { can } = require('../middleware/auth');

const filters = z.object({
  user_id: z.coerce.number().int().optional(), entity: z.string().optional(), entity_id: z.string().optional(), action: z.string().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), q: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(500).default(50),
});
function where(req) {
  const f = req.q, p = [req.ctx.schoolId], w = ['l.school_id = $1'];
  const add = (sql, v) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
  if (f.user_id) add('l.user_id = ?', f.user_id);
  if (f.entity) add('l.entity = ?', f.entity);
  if (f.entity_id) add('l.entity_id = ?', f.entity_id);
  if (f.action) add('l.action = ?', f.action);
  if (f.from) add("l.created_at >= (?::date)::timestamp AT TIME ZONE 'Asia/Kolkata'", f.from);
  if (f.to) add("l.created_at < ((?::date) + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'", f.to);
  if (f.q) add('l.summary ILIKE ?', `%${f.q}%`);
  return { sql: w.join(' AND '), p };
}
const SELECT = `SELECT l.id, l.created_at, l.action, l.entity, l.entity_id, l.summary, l.ip, l.user_id, u.username, u.full_name,
  s.name AS session_name, l.old_data, l.new_data FROM activity_log l LEFT JOIN app_user u ON u.id = l.user_id
  LEFT JOIN academic_session s ON s.id = l.session_id`;

router.get('/activity', can('activity_log', 'view'), query(filters), h(async (req, res) => {
  const { sql, p } = where(req);
  const { rows: [{ total }] } = await q(`SELECT count(*)::int AS total FROM activity_log l WHERE ${sql}`, p);
  const { rows } = await q(`${SELECT} WHERE ${sql} ORDER BY l.id DESC LIMIT ${req.q.limit} OFFSET ${(req.q.page - 1) * req.q.limit}`, p);
  res.json({ total, page: req.q.page, limit: req.q.limit, rows });
}));

router.get('/activity/export', can('activity_log', 'export'), query(filters), h(async (req, res) => {
  const { sql, p } = where(req);
  const { rows } = await q(`${SELECT} WHERE ${sql} ORDER BY l.id DESC LIMIT 50000`, p);
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['Date time', 'User', 'Name', 'Action', 'Entity', 'Entity ID', 'Summary', 'Session', 'IP'];
  const lines = rows.map((r) => [new Date(r.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }), r.username, r.full_name, r.action, r.entity, r.entity_id, r.summary, r.session_name, r.ip].map(esc).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="activity_log.csv"');
  res.send('\uFEFF' + [head.join(','), ...lines].join('\n'));
}));
module.exports = router;

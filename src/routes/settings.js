/**
 * Settings of one school.   Normal flow: preview -> publish -> (if needed) restore.
 * PUT /settings is the quick save (applies from the current session, no preview).
 */
const router = require('express').Router();
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query } = require('../middleware/validate');
const { can } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const S = require('../lib/settings');

const scopeOf = (req) => ({ type: 'school', id: req.ctx.schoolId });
const edit = z.object({
  values: z.record(z.string(), z.any()).default({}),
  reset: z.array(z.string()).default([]),                         // follow global / default again
  effective_session_id: z.number().int().positive().optional(),   // blank = current session
  replace_later: z.boolean().default(false),                      // also remove changes already published for later sessions
  note: z.string().trim().max(300).optional(),
});
const restore = z.object({ version_no: z.number().int().positive(), effective_session_id: z.number().int().positive().optional(), note: z.string().trim().max(300).optional() });
const base = { base_version: z.number().int().nonnegative() };    // comes from preview; stops overwriting somebody else's change

/** Session from which the change applies: current or a later one, never a past one */
async function startFrom(db, schoolId, sessionId) {
  const { rows } = await db.query('SELECT id, name, start_date, status, is_current FROM academic_session WHERE school_id = $1', [schoolId]);
  const current = rows.find((s) => s.is_current);
  const s = sessionId ? rows.find((x) => x.id === sessionId) : current;
  if (sessionId && !s) throw E.bad('Invalid session');
  if (!s) return { from: S.ALWAYS, session: null };
  if (current && s.start_date < current.start_date) throw E.bad('Settings of a past session cannot be changed');
  return { from: s.start_date, session: { id: s.id, name: s.name }, locked: s.status === 'locked' };
}

async function run(db, req, what, { baseVersion, kind } = {}) {
  const { from, session, locked } = await startFrom(db, req.ctx.schoolId, req.body.effective_session_id);
  const before = await S.picture(db, [req.ctx.schoolId]);
  const r = await S.change(db, req, scopeOf(req), what, { from, baseVersion, note: req.body.note || null, kind });
  // Security / language settings are not part of a session, so they can still be changed
  if (locked && r.changes.some((c) => c.effective_from)) throw E.locked('Session is locked (read only)');
  const effect = S.compare(before, await S.picture(db, [req.ctx.schoolId]), await S.definitions(db));
  return { applies_from: session, ...r, effect };
}
const log = (db, req, r, action, summary) => audit(db, req, { action, entity: 'settings', entityId: r.version_no, summary,
  oldData: Object.fromEntries(r.changes.map((c) => [c.key, c.old])), newData: Object.fromEntries(r.changes.map((c) => [c.key, c.new])) });
const editOf = (b) => ({ values: b.values, reset: b.reset, replaceLater: b.replace_later });
const previewOut = ({ version_no, ...r }) => r; // version number is only given on publish

// Values of the selected session (X-Session-Id). source: school / global / default
router.get('/settings', can('settings', 'view'), h(async (req, res) => {
  const { rows } = await q(
    `SELECT d.key, d.group_code, d.label_en, d.label_hi, d.value_type, d.options, d.default_value, d.session_wise,
            e.value, e.source, e.global_value, (SELECT max(ss.updated_at) FROM school_setting ss WHERE ss.school_id = $1 AND ss.key = d.key) AS updated_at
     FROM effective_settings($1, setting_date($1, $2)) e JOIN setting_definition d ON d.key = e.key ORDER BY d.group_code, d.sort_order`,
    [req.ctx.schoolId, req.ctx.sessionId]);
  res.json(rows);
}));

router.put('/settings', can('settings', 'edit'), body(edit), h(async (req, res) => {
  const r = await tx(async (db) => {
    const out = await run(db, req, editOf(req.body));
    if (out.changes.length) await log(db, req, out, 'update', `Settings changed: ${out.changes.map((c) => c.key).join(', ')}`);
    return out;
  });
  res.json({ ok: true, version_no: r.version_no });
}));

router.post('/settings/preview', can('settings', 'edit'), body(edit), h(async (req, res) => {
  res.json(previewOut(await S.dryRun((db) => run(db, req, editOf(req.body)))));
}));
router.post('/settings/publish', can('settings', 'edit'), body(edit.extend(base)), h(async (req, res) => {
  const r = await tx(async (db) => {
    const out = await run(db, req, editOf(req.body), { baseVersion: req.body.base_version });
    if (!out.changes.length) throw E.bad('Nothing has changed');
    await log(db, req, out, 'publish', `Settings version ${out.version_no} published: ${out.changes.map((c) => c.key).join(', ')}`);
    return out;
  });
  res.json(r);
}));

router.get('/settings/versions', can('settings', 'view'), query(z.object({
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) })), h(async (req, res) => {
  res.json(await S.listVersions(scopeOf(req), req.q));
}));
router.post('/settings/restore/preview', can('settings', 'edit'), body(restore), h(async (req, res) => {
  res.json(previewOut(await S.dryRun((db) => run(db, req, { restore: req.body.version_no }))));
}));
router.post('/settings/restore', can('settings', 'edit'), body(restore.extend(base)), h(async (req, res) => {
  const r = await tx(async (db) => {
    const out = await run(db, req, { restore: req.body.version_no }, { baseVersion: req.body.base_version });
    if (!out.changes.length) throw E.bad('Settings are already the same as that version');
    await log(db, req, out, 'restore', `Settings restored to version ${req.body.version_no} (new version ${out.version_no})`);
    return out;
  });
  res.json(r);
}));
module.exports = router;

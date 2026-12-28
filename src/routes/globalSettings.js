/**
 * Global settings of a client: one value for all its schools.
 * A school that has its own value keeps it, unless that school is listed in
 * overwrite_school_ids (or overwrite_all is true).
 */
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query } = require('../middleware/validate');
const { audit } = require('../lib/audit');
const S = require('../lib/settings');

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const common = { effective_from: date.optional(), note: z.string().trim().max(300).optional() }; // effective_from: one of effective_options; blank = current session
const edit = z.object({ ...common, values: z.record(z.string(), z.any()).default({}), reset: z.array(z.string()).default([]), replace_later: z.boolean().default(false),
  overwrite_school_ids: z.array(z.number().int().positive()).default([]), overwrite_all: z.boolean().default(false) });
const restore = z.object({ ...common, version_no: z.number().int().positive() });
const publishExtra = { base_version: z.number().int().nonnegative(), confirm_closed: z.boolean().default(false) };

/** Session start dates that can be chosen. Schools may be in different sessions, so dates are used, not ids. */
async function options(db, orgId) {
  const { rows } = await db.query(
    `SELECT a.start_date, min(a.name) AS name, count(*)::int AS schools, bool_or(a.is_current) AS is_current
     FROM academic_session a JOIN school s ON s.id = a.school_id JOIN academic_session c ON c.school_id = s.id AND c.is_current
     WHERE s.organization_id = $1 AND a.start_date >= c.start_date GROUP BY a.start_date ORDER BY a.start_date`, [orgId]);
  return rows;
}

async function run(db, req, what, { baseVersion } = {}) {
  const b = req.body, scope = { type: 'organization', id: req.id };
  await db.query('SELECT id FROM organization WHERE id = $1 FOR UPDATE', [req.id]);
  const opts = await options(db, req.id);
  if (b.effective_from && !opts.some((o) => o.start_date === b.effective_from)) throw E.bad('Choose a start date of the current or a later session', { effective_options: opts });
  const from = b.effective_from || opts.find((o) => o.is_current)?.start_date || S.ALWAYS;

  const { rows: schools } = await db.query('SELECT id, name FROM school WHERE organization_id = $1 ORDER BY id', [req.id]);
  const ids = schools.map((s) => s.id);
  const wrong = (b.overwrite_school_ids || []).filter((id) => !ids.includes(id));
  if (wrong.length) throw E.bad('School is not in this group', { school_ids: wrong });
  const overwrite = b.overwrite_all ? ids : (b.overwrite_school_ids || []);

  const defs = await S.definitions(db);
  const before = await S.picture(db, ids);
  const r = await S.change(db, req, scope, what, { from, baseVersion, note: b.note || null });
  const overwritten = [];
  const keys = [...Object.keys(b.values || {}), ...(b.reset || [])];
  for (const id of ids.filter((x) => overwrite.includes(x))) {
    const o = await S.change(db, req, { type: 'school', id }, { reset: keys, replaceLater: true },
      { from, note: 'Own value replaced by global setting', kind: 'global_overwrite' });
    if (o.changes.length) overwritten.push({ school_id: id, school_name: schools.find((s) => s.id === id).name, version_no: o.version_no, changes: o.changes });
  }
  const after = await S.picture(db, ids);
  const effect = S.compare(before, after, defs);
  // Schools that keep their own value for a changed setting
  const seen = new Set();
  const kept = after.filter((x) => keys.includes(x.key) && !x.is_closed && x.source === 'school' && !seen.has(`${x.school_id}|${x.key}`) && seen.add(`${x.school_id}|${x.key}`))
    .map((x) => ({ school_id: x.school_id, school_name: x.school_name, key: x.key, own_value: x.value }));
  const closed = effect.filter((x) => x.is_closed && x.value_changes);
  return { applies_from: from === S.ALWAYS ? null : from, ...r, effect, kept_own_value: kept, overwritten, closed_sessions_affected: closed };
}

async function publish(req, what, action, text) {
  return tx(async (db) => {
    const r = await run(db, req, what, { baseVersion: req.body.base_version });
    if (!r.changes.length && !r.overwritten.length) throw E.bad('Nothing has changed');
    if (r.closed_sessions_affected.length && !req.body.confirm_closed) {
      throw E.conflict('This also changes a past or locked session of some schools. Choose a later date or confirm.', { closed_sessions_affected: r.closed_sessions_affected });
    }
    await audit(db, req, { schoolId: null, organizationId: req.id, action, entity: 'global_settings', entityId: r.version_no, summary: text(r),
      oldData: Object.fromEntries(r.changes.map((c) => [c.key, c.old])), newData: Object.fromEntries(r.changes.map((c) => [c.key, c.new])) });
    // Each school sees in its own log what changed for it
    for (const id of new Set(r.effect.filter((x) => x.value_changes).map((x) => x.school_id))) {
      const mine = r.effect.filter((x) => x.school_id === id && x.value_changes);
      await audit(db, req, { schoolId: id, action: 'global_settings', entity: 'settings', summary: `Changed by group settings: ${[...new Set(mine.map((x) => x.key))].join(', ')}`,
        newData: mine.map((x) => ({ key: x.key, session: x.session_name, old: x.old_value, new: x.new_value })) });
    }
    return r;
  });
}
const editOf = (b) => ({ values: b.values, reset: b.reset, replaceLater: b.replace_later });
const previewOut = ({ version_no, overwritten, ...r }) => ({ ...r, overwritten: overwritten.map(({ version_no: _, ...o }) => o) });

module.exports = (orgAccess) => {
  const router = require('express').Router();
  const at = '/organizations/:id/settings';

  router.get(at, orgAccess, query(z.object({ effective_from: date.optional() })), h(async (req, res) => {
    const db = { query: q }, opts = await options(db, req.id), rows = await S.ownRows(db, { type: 'organization', id: req.id });
    const on = req.q.effective_from || opts.find((o) => o.is_current)?.start_date || new Date().toISOString().slice(0, 10);
    const { rows: own } = await q(
      `SELECT sc.id AS school_id, sc.name AS school_name, e.key, e.value FROM school sc
       CROSS JOIN LATERAL effective_settings(sc.id, setting_date(sc.id)) e WHERE sc.organization_id = $1 AND e.source = 'school' ORDER BY sc.name`, [req.id]);
    const settings = [...(await S.definitions(db)).values()].map((d) => {
      const mine = S.at(rows, d.key, on);
      return { ...d, value: mine?.is_custom ? mine.value : d.default_value, source: mine?.is_custom ? 'global' : 'default',
        schools_with_own_value: own.filter((o) => o.key === d.key).map(({ key, ...o }) => o) };
    });
    res.json({ version_no: await S.lastVersion(db, { type: 'organization', id: req.id }), effective_options: opts, settings });
  }));
  router.post(`${at}/preview`, orgAccess, body(edit), h(async (req, res) => {
    res.json(previewOut(await S.dryRun((db) => run(db, req, editOf(req.body)))));
  }));
  router.post(`${at}/publish`, orgAccess, body(edit.extend(publishExtra)), h(async (req, res) => {
    res.json(await publish(req, editOf(req.body), 'publish', (r) => `Global settings version ${r.version_no} published`));
  }));
  router.get(`${at}/versions`, orgAccess, query(z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) })), h(async (req, res) => {
    res.json(await S.listVersions({ type: 'organization', id: req.id }, req.q));
  }));
  router.post(`${at}/restore/preview`, orgAccess, body(restore), h(async (req, res) => {
    res.json(previewOut(await S.dryRun((db) => run(db, req, { restore: req.body.version_no }))));
  }));
  router.post(`${at}/restore`, orgAccess, body(restore.extend(publishExtra)), h(async (req, res) => {
    res.json(await publish(req, { restore: req.body.version_no }, 'restore', (r) => `Global settings restored to version ${req.body.version_no} (new version ${r.version_no})`));
  }));
  return router;
};

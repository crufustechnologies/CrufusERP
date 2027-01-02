/**
 * Master screens. Same routes at two levels:
 *   /masters/...                       the selected school   (permission masters.*)
 *   /organizations/:id/masters/...     all schools of a client (Group Admin / CRUFUS)
 */
const { z } = require('zod');
const { q, tx } = require('../db');
const { E, h } = require('../lib/errors');
const { body, query } = require('../middleware/validate');
const { audit } = require('../lib/audit');
const { dryRun } = require('../lib/settings');
const { toExcel, sendExcel, fromExcel, upload, norm } = require('../lib/excel');
const { sendTable } = require('../lib/print');
const M = require('../lib/masters');

const txt = z.string().trim().max(200).nullable().optional();
const itemBody = z.object({
  code: z.string().trim().max(40).regex(/^[A-Za-z0-9 _.-]*$/, 'Only A-Z, 0-9').optional(), name_en: z.string().trim().min(1).max(200), name_hi: txt, short_name: txt,
  sort_order: z.number().int().min(0).max(1e6).optional(), parent_id: z.number().int().positive().nullable().optional(),
  class_ids: z.array(z.number().int().positive()).max(50).optional(), extra: z.record(z.string(), z.any()).optional(), is_active: z.boolean().optional(), is_default: z.boolean().optional(),
});
const filters = z.object({ q: z.string().trim().optional(), parent_id: z.coerce.number().int().optional(), class_id: z.coerce.number().int().optional(), status: z.enum(['active', 'inactive']).optional(),
  page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(500).default(100) });
const typeBody = z.object({ name_en: z.string().trim().min(2).max(80), name_hi: txt, parent_type: z.string().optional().nullable(), has_classes: z.boolean().optional() });
const yes = (v) => ['yes', 'y', '1', 'true', 'हाँ', 'ha', 'haan'].includes(String(v).toLowerCase());
const simple = (t) => t.extra_fields.filter((f) => f.type !== 'slots');

module.exports = ({ base, guard, scopeOf, optionsGuard }) => {
  const router = require('express').Router();
  const id = (req) => { const n = Number(req.params.itemId); if (!Number.isInteger(n) || n <= 0) throw E.bad('Invalid id'); return n; };
  const withType = (fn) => h(async (req, res) => fn(req, res, scopeOf(req), await M.getType(M.DB, scopeOf(req), req.params.type)));

  // ----- lists of masters -----
  router.get(base, guard('view'), h(async (req, res) => {
    const s = scopeOf(req);
    const { rows } = await q(
      `SELECT t.*, CASE WHEN t.school_id IS NOT NULL THEN 'school' WHEN t.organization_id IS NOT NULL THEN 'global' ELSE 'system' END AS level,
         (count(m.id) FILTER (WHERE NOT m.is_deleted))::int AS items, (count(m.id) FILTER (WHERE NOT m.is_deleted AND m.is_active))::int AS applicable
       FROM master_type t LEFT JOIN effective_master($1, $2) m ON m.type_code = t.code
       WHERE (t.organization_id IS NULL AND t.school_id IS NULL) OR t.organization_id = $1 OR t.school_id = $2
       GROUP BY t.code ORDER BY t.sort_order, t.name_en`, [s.orgId, s.schoolId]);
    res.json(rows);
  }));
  // the school's own new list ("Bus colour"), usable in forms
  router.post(base, guard('add'), body(typeBody), h(async (req, res) => {
    const s = scopeOf(req), b = req.body;
    const out = await tx(async (db) => {
      if (b.parent_type) await M.getType(db, s, b.parent_type);
      const { rowCount } = await db.query(`SELECT 1 FROM master_type WHERE lower(name_en) = lower($1) AND ((organization_id IS NULL AND school_id IS NULL) OR organization_id = $2 OR school_id = $3)`, [b.name_en, s.orgId, s.schoolId]);
      if (rowCount) throw E.conflict('A master with this name already exists');
      const code = `${s.schoolId ? `s${s.schoolId}` : `g${s.orgId}`}_${M.slug(b.name_en) || Date.now().toString(36)}`;
      const { rows: [t] } = await db.query(
        `INSERT INTO master_type (code, group_code, name_en, name_hi, parent_type, has_classes, organization_id, school_id, sort_order) VALUES ($1,'custom',$2,$3,$4,COALESCE($5,false),$6,$7,1000) RETURNING *`,
        [code, b.name_en, b.name_hi, b.parent_type || null, b.has_classes, s.schoolId ? null : s.orgId, s.schoolId]);
      await audit(db, req, { ...M.auditTo(s), action: 'create', entity: 'master_type', entityId: code, summary: `Master ${b.name_en} created`, newData: t });
      return t;
    });
    res.status(201).json(out);
  }));
  router.delete(`${base}/:type`, guard('delete'), withType(async (req, res, s, t) => {
    if (s.schoolId ? t.school_id !== s.schoolId : t.organization_id !== s.orgId) throw E.forbidden('Only your own master can be deleted');
    await tx(async (db) => {
      const { rowCount } = await db.query(
        `SELECT 1 FROM master_item WHERE type_code = $1 AND NOT is_deleted UNION ALL SELECT 1 FROM form_field WHERE master_type = $1 UNION ALL SELECT 1 FROM master_type WHERE parent_type = $1 LIMIT 1`, [t.code]);
      if (rowCount) throw E.conflict('This master has items or is used in a form');
      await db.query('DELETE FROM master_default WHERE type_code = $1', [t.code]);
      await db.query('DELETE FROM master_override WHERE item_id IN (SELECT id FROM master_item WHERE type_code = $1)', [t.code]);
      await db.query('DELETE FROM master_item WHERE type_code = $1', [t.code]);
      await db.query('DELETE FROM master_type WHERE code = $1', [t.code]);
      await audit(db, req, { ...M.auditTo(s), action: 'delete', entity: 'master_type', entityId: t.code, summary: `Master ${t.name_en} deleted`, oldData: t });
    });
    res.json({ ok: true });
  }));

  // ----- small lists for drop-downs; every logged-in user of the school needs these -----
  router.get(`${base}/:type/options`, optionsGuard, query(filters.pick({ parent_id: true, class_id: true, q: true })), withType(async (req, res, s, t) => {
    res.json((await M.list(M.DB, s, t.code, { ...req.q, active: true, page: 1, limit: 1000 })).rows
      .map(({ id, code, name_en, name_hi, short_name, parent_id, is_default, extra }) => ({ id, code, name_en, name_hi, short_name, parent_id, is_default, extra })));
  }));
  // village selected -> post, block, tehsil, district, state, country, PIN fill themselves
  router.get(`${base}/:type/items/:itemId/path`, optionsGuard, withType(async (req, res, s, t) => {
    await M.getItem(M.DB, s, t.code, id(req));
    res.json((await M.path(M.DB, s, id(req))).map(({ id: i, type_code, name_en, name_hi, extra }) => ({ id: i, type_code, name_en, name_hi, extra })));
  }));

  router.get(`${base}/:type/items`, guard('view'), query(filters), withType(async (req, res, s, t) => res.json({ type: t, ...(await M.list(M.DB, s, t.code, req.q)) })));
  router.post(`${base}/:type/items`, guard('add'), body(itemBody.extend({
    school_ids: z.array(z.number().int().positive()).min(1).max(200).optional()
  })), withType(async (req, res, s, t) => {
    const { school_ids, ...values } = req.body;
    const result = await tx(async db => {
      if (!school_ids) return M.add(db, req, s, t, values);
      if (s.schoolId || !s.orgId) throw E.forbidden('Use group masters to select multiple schools');
      const ids = [...new Set(school_ids)].sort((a,b)=>a-b);
      const targets = await db.query(
        `SELECT id FROM school WHERE organization_id=$1 AND is_active AND id=ANY($2::bigint[])
         ORDER BY id FOR SHARE`, [s.orgId,ids]);
      if (targets.rowCount !== ids.length) throw E.forbidden('Select active schools of this group only');
      const items = [];
      for (const schoolId of ids) {
        const ctx = { ...req.ctx, schoolId, sessionId:null };
        const request = Object.assign(Object.create(req),{ctx});
        items.push(await M.add(db,request,{ ...s,schoolId },t,values));
      }
      return {added:items.length};
    });
    res.status(201).json(result);
  }));
  router.put(`${base}/:type/items/:itemId`, guard('edit'), body(itemBody.omit({ code: true }).partial()), withType(async (req, res, s, t) => res.json(await tx((db) => M.edit(db, req, s, t, id(req), req.body)))));
  router.post(`${base}/:type/items/bulk-delete`, guard('delete'), body(z.object({
    ids: z.array(z.number().int().positive()).min(1).max(2000)
  })), withType(async (req, res, s, t) => {
    const ids = [...new Set(req.body.ids)];
    await tx(async db => {
      for (const itemId of ids) await M.remove(db, req, s, t, itemId);
    });
    res.json({ deleted: ids.length });
  }));
  router.delete(`${base}/:type/items/:itemId`, guard('delete'), withType(async (req, res, s, t) => { await tx((db) => M.remove(db, req, s, t, id(req))); res.json({ ok: true }); }));
  // forget the changes made at this level and follow the level above again
  router.post(`${base}/:type/items/:itemId/reset`, guard('edit'), withType(async (req, res, s, t) => {
    const out = await tx(async (db) => {
      const old = (await M.byIds(db, s, [id(req)])).get(id(req));
      if (!old || old.type_code !== t.code) throw E.notFound('Item not found');
      if (M.ownsItem(s, old)) throw E.bad('This item belongs here, there is nothing above it');
      await db.query(`DELETE FROM master_override WHERE item_id = $1 AND ${s.schoolId ? 'school_id' : 'organization_id'} = $2`, [old.id, s.schoolId || s.orgId]);
      const now = (await M.byIds(db, s, [old.id])).get(old.id);
      await audit(db, req, { ...M.auditTo(s), action: 'reset', entity: `master:${t.code}`, entityId: old.id, summary: `${t.name_en}: ${now.name_en} follows the common list again`, oldData: old, newData: now });
      return now;
    });
    res.json(out);
  }));
  router.put(`${base}/:type/order`, guard('edit'), body(z.object({ ids: z.array(z.number().int().positive()).min(1).max(2000) })), withType(async (req, res, s, t) => {
    await tx(async (db) => {
      if (new Set(req.body.ids).size !== req.body.ids.length) throw E.bad('Same item twice');
      for (const [n, i] of req.body.ids.entries()) await M.edit(db, req, s, t, i, { sort_order: n + 1 }, { quiet: true });
      await audit(db, req, { ...M.auditTo(s), action: 'update', entity: `master:${t.code}`, summary: `${t.name_en}: sequence changed`, newData: req.body.ids });
    });
    res.json({ ok: true });
  }));

  // ----- Export / Print / Template / Import -----
  const columns = (t) => [{ title: 'Name *', width: 28 }, { title: 'Name (Hindi)', width: 28 }, { title: 'Short Name', width: 14 }, { title: 'Code', width: 18 }, { title: 'Sequence', width: 10 },
    ...(t.parent_type ? [{ title: 'Parent *', width: 24 }] : []), ...(t.has_classes ? [{ title: 'Classes', width: 24 }] : []),
    ...simple(t).map((f) => ({ title: f.label_en, width: 18 })), { title: 'Applicable', width: 11 }, { title: 'Default', width: 9 }];
  async function rowsOf(s, t, f) {
    const items = await M.list(M.DB, s, t.code, f), classes = await M.byIds(M.DB, s, items.flatMap((i) => i.class_ids));
    return items.map((i) => [i.name_en, i.name_hi, i.short_name, i.code, i.sort_order, ...(t.parent_type ? [i.parent_name_en] : []),
      ...(t.has_classes ? [i.class_ids.map((c) => classes.get(c)?.name_en).join(', ')] : []),
      ...simple(t).map((x) => { const v = i.extra[x.key]; return typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v; }), i.is_active ? 'Yes' : 'No', i.is_default ? 'Yes' : '']);
  }
  const listQuery = query(filters.omit({ page: true, limit: true }));
  router.get(`${base}/:type/export`, guard('export'), listQuery, withType(async (req, res, s, t) => {
    const rows = await rowsOf(s, t, req.q);
    await audit({ query: q }, req, { ...M.auditTo(s), action: 'export', entity: `master:${t.code}`, summary: `${t.name_en}: ${rows.length} rows exported` });
    sendExcel(res, t.code, await toExcel([{ name: t.name_en, columns: columns(t), rows }]));
  }));
  router.get(`${base}/:type/template`, guard('import'), withType(async (req, res, s, t) => sendExcel(res, `${t.code}_template`, await toExcel([{ name: t.name_en, columns: columns(t), rows: [] }]))));
  router.get(`${base}/:type/print`, guard('print'), listQuery, withType(async (req, res, s, t) => {
    await sendTable(req, res, t.name_en, [{ title: 'S.N.' }, ...columns(t).map((c) => ({ title: c.title.replace(' *', '') }))], (await rowsOf(s, t, req.q)).map((r, n) => [n + 1, ...r]));
  }));

  /** Rows with a known Code (or same name + parent) are updated, others are added. All rows or none. */
  async function importRows(db, req, s, t, rows) {
    const done = { added: 0, updated: 0, unchanged: 0 }, errors = [], seen = new Map();
    const nameOf = async (type) => (await M.list(db, s, type)).flatMap((i) => [i.code, i.name_en, i.name_hi, i.short_name].filter(Boolean).map((k) => [String(k).toLowerCase(), i.id]));
    const unique = (pairs) => { const m = new Map(); for (const [k, v] of pairs) m.set(k, m.has(k) && m.get(k) !== v ? 'many' : v); return m; };
    const parents = t.parent_type ? unique(await nameOf(t.parent_type)) : null, classes = t.has_classes ? unique(await nameOf('class')) : null;
    const current = await M.list(db, s, t.code);
    const codes = new Map(current.map((i) => [i.code, i])), names = new Map(current.map((i) => [`${i.parent_id || 0}|${i.name_en.toLowerCase()}`, i]));
    for (const r of rows) {
      try {
        await db.query('SAVEPOINT r');
        const name = r.name; if (!name) throw E.bad('Name is required');
        if (name.length > 200) throw E.bad('Name is too long');
        const b = { name_en: name };
        if (r['name (hindi)']) b.name_hi = r['name (hindi)'];
        if (r['short name']) b.short_name = r['short name'];
        if (r.sequence) { if (!/^\d{1,6}$/.test(r.sequence)) throw E.bad('Sequence must be a number'); b.sort_order = Number(r.sequence); }
        if (t.parent_type) {
          if (!r.parent) throw E.bad('Parent is required');
          b.parent_id = parents.get(r.parent.toLowerCase());
          if (!b.parent_id) throw E.bad(`Parent "${r.parent}" not found`);
          if (b.parent_id === 'many') throw E.bad(`Parent "${r.parent}" matches more than one. Write its code.`);
        }
        if (r.classes) b.class_ids = r.classes.split(',').map((c) => c.trim()).filter(Boolean).map((c) => { const x = classes?.get(c.toLowerCase()); if (!Number.isInteger(x)) throw E.bad(`Class "${c}" not found`); return x; });
        const extra = {};
        for (const f of simple(t)) {
          const v = r[norm(f.label_en)]; if (!v) continue;
          if (f.type === 'number' && !/^-?\d+(\.\d+)?$/.test(v)) throw E.bad(`${f.label_en} must be a number`);
          extra[f.key] = f.type === 'number' ? Number(v) : f.type === 'boolean' ? yes(v) : v;
        }
        if (Object.keys(extra).length) b.extra = extra;
        if (r.applicable) b.is_active = yes(r.applicable);
        if (r.default && yes(r.default)) b.is_default = true;
        const code = r.code ? M.slug(r.code) : null, key = `${b.parent_id || 0}|${name.toLowerCase()}`;
        const first = seen.get(code || key); if (first) throw E.bad(`Same as row ${first}`); seen.set(code || key, r._row);
        const old = code ? codes.get(code) : names.get(key);
        if (old) {
          const diff = Object.fromEntries(Object.entries(b).filter(([k, v]) => (k === 'extra' ? Object.entries(v).some(([x, y]) => old.extra[x] !== y) : JSON.stringify(old[k]) !== JSON.stringify(v))));
          if (Object.keys(diff).length) { await M.edit(db, req, s, t, old.id, diff, { quiet: true }); done.updated++; } else done.unchanged++;
        } else { await M.add(db, req, s, t, { ...b, code: code || undefined }, { quiet: true }); done.added++; }
        await db.query('RELEASE SAVEPOINT r');
      } catch (e) {
        if (!e.status) throw e;
        await db.query('ROLLBACK TO SAVEPOINT r'); errors.push({ row: r._row, name: r.name || '', message: e.message });
      }
    }
    return { total: rows.length, ...done, errors };
  }
  // ?dry_run=true -> only check the file
  router.post(`${base}/:type/import`, guard('import'), upload(5), query(z.object({ dry_run: z.enum(['true', 'false']).default('false') })), withType(async (req, res, s, t) => {
    const { columns: head, rows } = await fromExcel(req.file.buffer);
    if (!head.includes('name')) throw E.bad('Column "Name" is missing. Download the template first.');
    if (req.q.dry_run === 'true') return res.json({ dry_run: true, ...(await dryRun((db) => importRows(db, req, s, t, rows))) });
    res.json(await tx(async (db) => {
      const r = await importRows(db, req, s, t, rows);
      if (r.errors.length) throw E.bad('Nothing was imported. Correct these rows and try again.', { errors: r.errors.slice(0, 200) });
      await audit(db, req, { ...M.auditTo(s), action: 'import', entity: `master:${t.code}`, summary: `${t.name_en}: ${r.added} added, ${r.updated} updated from Excel`, newData: r });
      return r;
    }));
  }));
  return router;
};

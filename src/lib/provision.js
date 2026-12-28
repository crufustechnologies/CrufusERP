const bcrypt = require('bcryptjs');
const { z } = require('zod');
const templates = require('./roleTemplates');
const { audit } = require('./audit');
const { E } = require('./errors');
const settings = require('./settings');
const { copyForm } = require('./formCopy');
const { assertOwnersRemain } = require('./access');

const PROTECTED_MODULES = ['system', 'school_profile', 'roles', 'users', 'settings', 'sessions', 'forms', 'duplicates']; // cannot be switched off

const opt = z.string().trim().max(300).optional().nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const schoolProfile = z.object({
  name: z.string().trim().min(2).max(200), name_hi: opt, school_type: z.enum(['school', 'college', 'coaching']).optional(),
  board: opt, udise_code: opt, affiliation_no: opt, address: opt, city: opt, district: opt, state: opt,
  pincode: z.string().regex(/^\d{6}$/).optional().nullable(), phone: opt, email: z.string().email().optional().nullable().or(z.literal('')),
  website: opt, principal_name: opt, established_on: date.optional().nullable(), logo_path: opt,
});
/** Body of "add institute" (CRUFUS and Group Admin) */
const newSchoolBody = z.object({
  organization_id: z.number().int().positive().optional(),
  school: schoolProfile.extend({ code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,20}$/, '2-20 letters/numbers') }),
  session: z.object({ name: z.string().trim().min(4).max(20), start_date: date, end_date: date })
    .refine((v) => v.end_date > v.start_date, { message: 'End date must be after start date', path: ['end_date'] }),
  admin: z.object({ username: z.string().trim().min(3).max(60), full_name: z.string().trim().min(2), mobile: opt, email: opt, password: z.string().min(8) }).optional(),
  copy_from: z.object({ school_id: z.number().int().positive(), roles: z.boolean().default(true), modules: z.boolean().default(true), settings: z.boolean().default(true), forms: z.boolean().default(true) }).optional(),
});

/** Expand a template into [{module, action, scope}] using the live catalogue */
function expandTemplate(t, catalogue) {
  const out = [];
  if (t.allExcept) {
    for (const p of catalogue) if (!t.allExcept.includes(`${p.module_code}.${p.action_code}`)) out.push({ id: p.id, scope: 'all' });
    return out;
  }
  for (const [mod, spec] of Object.entries(t.perms || {})) {
    const actions = spec === '*' ? null : Array.isArray(spec) ? spec : spec.a;
    const scope = spec && spec.scope ? spec.scope : 'all';
    const rows = catalogue.filter((p) => p.module_code === mod && (!actions || actions.includes(p.action_code)));
    if (actions) {
      const missing = actions.filter((a) => !rows.some((r) => r.action_code === a));
      if (missing.length) throw new Error(`Role template "${t.name}": ${mod}.${missing.join(',')} not in catalogue`);
    }
    for (const r of rows) out.push({ id: r.id, scope: r.supports_scope ? scope : 'all' });
  }
  return out;
}

/** New client (group). Also saves version 1 of its global settings. */
async function createOrganization(db, req, data) {
  const { rows: [o] } = await db.query(
    `INSERT INTO organization (name, name_hi, reg_no, address, phone, email, can_add_schools, max_schools)
     VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,false),$8) RETURNING *`,
    [data.name, data.name_hi, data.reg_no, data.address, data.phone, data.email || null, data.can_add_schools, data.max_schools ?? null]);
  await settings.saveVersion(db, req, { type: 'organization', id: o.id }, { kind: 'initial', note: 'Starting settings', rows: [] });
  await audit(db, req, { schoolId: null, organizationId: o.id, action: 'create', entity: 'organization', entityId: o.id, summary: `Client ${o.name} created`, newData: o });
  return o;
}

async function templateRoles(db, schoolId) {
  const { rows: catalogue } = await db.query('SELECT id, module_code, action_code, supports_scope FROM permission');
  let order = 0;
  for (const t of templates) {
    const { rows: [r] } = await db.query(
      `INSERT INTO role (school_id, name, name_hi, description, is_owner, sort_order, system_kind) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [schoolId, t.name, t.name_hi, t.description, !!t.is_owner, order++, t.kind || null]);
    if (t.is_owner) continue;
    const perms = expandTemplate(t, catalogue);
    if (perms.length) {
      await db.query(
        `INSERT INTO role_permission (role_id, permission_id, scope) SELECT $1, x.id, x.scope FROM unnest($2::bigint[], $3::text[]) AS x(id, scope)`,
        [r.id, perms.map((p) => p.id), perms.map((p) => p.scope)]);
    }
  }
}
async function copyRoles(db, from, to, userId) {
  await db.query(
    `INSERT INTO role (school_id, name, name_hi, description, is_owner, is_active, sort_order, created_by, system_kind)
     SELECT $2, name, name_hi, description, is_owner, is_active, sort_order, $3, system_kind FROM role WHERE school_id = $1`, [from, to, userId]);
  await db.query(
    `INSERT INTO role_permission (role_id, permission_id, scope)
     SELECT n.id, rp.permission_id, rp.scope FROM role o JOIN role n ON n.school_id = $2 AND lower(n.name) = lower(o.name)
     JOIN role_permission rp ON rp.role_id = o.id WHERE o.school_id = $1`, [from, to]);
}
/** Values used by the source school today; only its OWN values, global ones are inherited anyway */
async function copySettings(db, req, from, to) {
  const { rows: [{ d }] } = await db.query('SELECT setting_date($1)::text AS d', [from]);
  const rows = await settings.ownRows(db, { type: 'school', id: from });
  const keep = [...new Set(rows.map((r) => r.key))].map((k) => settings.at(rows, k, d)).filter((r) => r?.is_custom);
  for (const r of keep) await db.query('INSERT INTO school_setting (school_id, key, value, updated_by) VALUES ($1,$2,$3,$4)', [to, r.key, JSON.stringify(r.value), req.ctx.userId]);
  return keep.length;
}

/**
 * Create a new school: modules, roles, first session and (optional when the
 * client has a Group Admin) the first School Admin. With copy_from, roles /
 * modules / settings come from another school of the SAME client.
 * Users, students, fees and every other record are never copied.
 */
async function createSchool(db, req, { organization_id, school, session, admin, copy_from: copy }) {
  if (!organization_id) {
    if (copy) throw E.bad('Select the client (organization_id) to copy from one of its schools');
    organization_id = (await createOrganization(db, req, { name: school.name, name_hi: school.name_hi })).id;
  }
  // The lock makes the school limit safe when two people add at the same time
  const { rows: [org] } = await db.query('SELECT * FROM organization WHERE id = $1 FOR UPDATE', [organization_id]);
  if (!org) throw E.notFound('Client not found');
  if (!org.is_active) throw E.conflict('Client is switched off');
  if (!req.ctx.isPlatformAdmin && !org.can_add_schools) throw E.forbidden('Adding a new institute is not allowed for this group. Contact CRUFUS.');
  if (org.max_schools) {
    const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM school WHERE organization_id = $1 AND is_active', [org.id]);
    if (n >= org.max_schools) throw E.conflict(`School limit reached (${org.max_schools}). Contact CRUFUS.`, { max_schools: org.max_schools });
  }
  let source = null;
  if (copy) {
    ({ rows: [source] } = await db.query('SELECT id, code, name FROM school WHERE id = $1 AND organization_id = $2', [copy.school_id, org.id]));
    if (!source) throw E.notFound('School to copy from not found in this group');
  }

  const cols = Object.keys(schoolProfile.shape).filter((k) => school[k] !== undefined && school[k] !== null && school[k] !== '');
  const { rows: [s] } = await db.query(
    `INSERT INTO school (organization_id, code, ${cols.join(', ')}) VALUES ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING *`,
    [org.id, school.code.toUpperCase(), ...cols.map((k) => school[k])]);

  await db.query(
    `INSERT INTO school_module (school_id, module_code, is_enabled)
     SELECT $1, m.code, COALESCE(sm.is_enabled, true) FROM app_module m LEFT JOIN school_module sm ON sm.module_code = m.code AND sm.school_id = $2`,
    [s.id, copy?.modules ? source.id : null]);
  if (copy?.roles) await copyRoles(db, source.id, s.id, req.ctx.userId); else await templateRoles(db, s.id);
  const settingsCopied = copy?.settings ? await copySettings(db, req, source.id, s.id) : 0;
  await settings.saveVersion(db, req, { type: 'school', id: s.id }, settingsCopied
    ? { kind: 'copy', note: `Copied from ${source.name} (${source.code})` } : { kind: 'initial', note: 'Starting settings', rows: [] });

  const { rows: [sess] } = await db.query(
    `INSERT INTO academic_session (school_id, name, start_date, end_date, is_current) VALUES ($1,$2,$3,$4,true) RETURNING id`,
    [s.id, session.name, session.start_date, session.end_date]);

  const { rows: [owner] } = await db.query('SELECT id FROM role WHERE school_id = $1 AND is_owner', [s.id]);
  let adminId = null;
  if (admin) {
    const { rows: [u] } = await db.query(
      `INSERT INTO app_user (username, full_name, mobile, email, password_hash, user_type, must_change_password, created_by)
       VALUES ($1,$2,$3,$4,$5,'staff',true,$6) RETURNING id`,
      [admin.username, admin.full_name, admin.mobile || null, admin.email || null, await bcrypt.hash(admin.password, 11), req.ctx?.userId || null]);
    adminId = u.id;
    await db.query('INSERT INTO user_school (user_id, school_id, is_default) VALUES ($1,$2,true)', [u.id, s.id]);
    await db.query('INSERT INTO user_role (user_id, school_id, role_id) VALUES ($1,$2,$3)', [u.id, s.id, owner.id]);
  }
  await assertOwnersRemain(db, [s.id]); // no admin given and no Group Admin -> refuse

  const form = copy?.forms ? (await copyForm(db, req, org.id, 'admission', source.id, [s.id])).schools[0] : null;
  const copied = source && { from: source.code, roles: copy.roles, modules: copy.modules, settings: settingsCopied, form: form && { fields: form.fields, left_out: form.left_out } };
  await audit(db, req, { schoolId: s.id, organizationId: org.id, action: 'create', entity: 'school', entityId: s.id,
    summary: `School ${s.code} created${source ? `, copied from ${source.code}` : ''}`, newData: { school: s, admin_user: admin?.username || null, copied } });
  return { school: s, session_id: sess.id, admin_user_id: adminId, owner_role_id: owner.id, copied: copied || null };
}
module.exports = { createSchool, createOrganization, expandTemplate, newSchoolBody, schoolProfile, PROTECTED_MODULES };

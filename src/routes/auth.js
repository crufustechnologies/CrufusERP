const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');
const { q, tx } = require('../db');
const cfg = require('../config');
const { E, h } = require('../lib/errors');
const { body } = require('../middleware/validate');
const { requireAuth, groupOnly } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { sha256, signAccess, issueRefresh, revokeAllSessions } = require('../lib/tokens');
const { getSetting } = require('../lib/settings');

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, skipSuccessfulRequests: true, /* a whole school shares one internet address, so only wrong attempts count */ standardHeaders: true, legacyHeaders: false });

async function schoolsOf(userId, isPlatform) {
  const { rows } = await q(
    `SELECT s.id, s.code, s.name, s.organization_id, COALESCE(us.is_default, false) AS is_default
     FROM school s JOIN organization o ON o.id = s.organization_id
     LEFT JOIN user_school us ON us.school_id = s.id AND us.user_id = $1 AND us.is_active
     WHERE s.is_active AND o.is_active AND ($2 OR us.user_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM organization_admin oa WHERE oa.organization_id = s.organization_id AND oa.user_id = $1))
     ORDER BY COALESCE(us.is_default, false) DESC, s.name`, [userId, !!isPlatform]);
  return rows;
}

/** Clients this user is Group Admin of */
async function groupsOf(userId) {
  const { rows } = await q(
    `SELECT o.id, o.name, o.name_hi, o.can_add_schools, o.max_schools FROM organization_admin oa JOIN organization o ON o.id = oa.organization_id
     WHERE oa.user_id = $1 AND o.is_active ORDER BY o.name`, [userId]);
  return rows;
}

async function tokensFor(db, req, user, schoolId) {
  const hours = schoolId ? Number(await getSetting(schoolId, 'security.login_valid_hours', db)) || cfg.refreshHours : cfg.refreshHours;
  return {
    access_token: signAccess(user.id, schoolId),
    refresh_token: await issueRefresh(db, req, user.id, schoolId, hours),
    expires_in: cfg.accessMinutes * 60,
  };
}

// ---------- POST /api/auth/login ----------
router.post('/login', loginLimiter, body(z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
  school_code: z.string().trim().optional(),
})), h(async (req, res) => {
  const { username, password, school_code } = req.body;
  const { rows: [u] } = await q(
    `SELECT * FROM app_user WHERE lower(username) = lower($1) OR (mobile = $1 AND user_type IN ('staff','platform')) LIMIT 1`, [username]);

  let failSchool = null;
  const fail = async (msg, userId) => {
    await audit({ query: q }, req, { action: 'login_failed', entity: 'app_user', entityId: userId, userId: userId || null, schoolId: failSchool, summary: `${msg}: ${username}` });
    throw E.auth(msg === 'Locked' ? 'Too many wrong attempts. Try again later.' : 'Wrong username or password');
  };
  if (!u) return fail('Unknown user');
  const schools = await schoolsOf(u.id, u.is_platform_admin);
  failSchool = (schools.find((s) => s.is_default) || schools[0] || {}).id || null;
  if (u.status !== 'active') return fail('Blocked user', u.id);
  if (u.locked_until && new Date(u.locked_until) > new Date()) return fail('Locked', u.id);

  const groups = await groupsOf(u.id);
  const manager = u.is_platform_admin || groups.length > 0; // lands on All Institutes, not inside one school
  let school = null;
  if (school_code) {
    school = schools.find((s) => s.code.toLowerCase() === school_code.toLowerCase());
    if (!school) return fail('No access to school', u.id);
  } else {
    school = manager ? null : schools.find((s) => s.is_default) || schools[0] || null;
  }

  const maxFail = Number(school ? await getSetting(school.id, 'security.max_failed_logins') : cfg.maxFailedLogins) || cfg.maxFailedLogins;
  const lockMin = Number(school ? await getSetting(school.id, 'security.lock_minutes') : cfg.lockMinutes) || cfg.lockMinutes;

  if (!(await bcrypt.compare(password, u.password_hash))) {
    const n = u.failed_attempts + 1, lock = n >= maxFail;
    await q(`UPDATE app_user SET failed_attempts = $2, locked_until = CASE WHEN $3 THEN now() + make_interval(mins => $4) END WHERE id = $1`,
      [u.id, lock ? 0 : n, lock, lockMin]);
    return fail('Wrong password', u.id);
  }
  if (!manager && !schools.length) return fail('No active school', u.id);

  const out = await tx(async (db) => {
    await db.query('UPDATE app_user SET failed_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = $1', [u.id]);
    req.ctx = { userId: u.id, schoolId: school?.id };
    await audit(db, req, { action: 'login', entity: 'app_user', entityId: u.id, summary: `Login${school ? ' to ' + school.code : ''}` });
    return tokensFor(db, req, u, school?.id || null);
  });
  res.json({ ...out, must_change_password: u.must_change_password, landing: school ? 'school' : 'institutes', school, schools, groups });
}));

// ---------- POST /api/auth/refresh  (rotates the refresh token) ----------
router.post('/refresh', body(z.object({ refresh_token: z.string().min(20) })), h(async (req, res) => {
  const out = await tx(async (db) => {
    const { rows: [s] } = await db.query(
      `SELECT ls.*, u.status,
         ls.rotated_at > now() - interval '20 seconds' AND (u.tokens_valid_after IS NULL OR u.tokens_valid_after < ls.rotated_at) AS just_rotated
       FROM user_login_session ls JOIN app_user u ON u.id = ls.user_id
       WHERE ls.token_hash = $1 FOR UPDATE OF ls`, [sha256(req.body.refresh_token)]);
    if (!s) throw E.auth('Invalid session');
    if (s.revoked_at && !s.just_rotated) return { reusedBy: s.user_id, schoolId: s.school_id };
    if (new Date(s.expires_at) < new Date() || s.status !== 'active') throw E.auth('Session expired');
    await db.query('UPDATE user_login_session SET revoked_at = COALESCE(revoked_at, now()), rotated_at = COALESCE(rotated_at, now()) WHERE id = $1', [s.id]);
    return tokensFor(db, req, { id: s.user_id }, s.school_id);
  });
  if (out.reusedBy) {
    // An already-used token came back: possible theft. Log out every device of this user.
    await revokeAllSessions({ query: q }, out.reusedBy);
    await audit({ query: q }, req, { action: 'token_reuse', entity: 'app_user', entityId: out.reusedBy, userId: out.reusedBy, schoolId: out.schoolId,
      summary: 'Old login token used again - all devices logged out' });
    throw E.auth('Session was already used. Please login again.');
  }
  res.json(out);
}));

// ---------- POST /api/auth/logout ----------
router.post('/logout', requireAuth, h(async (req, res) => {
  const t = req.body?.refresh_token;
  if (t) await q('UPDATE user_login_session SET revoked_at = now() WHERE token_hash = $1 AND user_id = $2 AND revoked_at IS NULL', [sha256(t), req.ctx.userId]);
  if (req.body?.all_devices) await revokeAllSessions({ query: q }, req.ctx.userId);
  await audit({ query: q }, req, { action: 'logout', entity: 'app_user', entityId: req.ctx.userId });
  res.json({ ok: true });
}));

// ---------- POST /api/auth/switch-school ----------
router.post('/switch-school', requireAuth, body(z.object({ school_id: z.number().int().positive() })), h(async (req, res) => {
  const schools = await schoolsOf(req.ctx.userId, req.ctx.isPlatformAdmin);
  const school = schools.find((s) => Number(s.id) === req.body.school_id);
  if (!school) throw E.forbidden('No access to this school');
  const out = await tx(async (db) => {
    await audit(db, req, { schoolId: school.id, action: 'switch_school', entity: 'school', entityId: school.id });
    return tokensFor(db, req, { id: req.ctx.userId }, school.id);
  });
  res.json({ ...out, school });
}));

// ---------- POST /api/auth/leave-school  (back to All Institutes) ----------
router.post('/leave-school', requireAuth, groupOnly, h(async (req, res) => {
  const out = await tx(async (db) => {
    if (req.ctx.schoolId) await audit(db, req, { action: 'leave_school', entity: 'school', entityId: req.ctx.schoolId });
    return tokensFor(db, req, { id: req.ctx.userId }, null);
  });
  res.json({ ...out, landing: 'institutes', school: null });
}));

// ---------- GET /api/auth/me  (everything the UI needs to draw menus) ----------
router.get('/me', requireAuth, h(async (req, res) => {
  const { ctx } = req;
  let sessions = [], modules = [];
  if (ctx.schoolId) {
    sessions = (await q('SELECT id, name, start_date, end_date, is_current, status FROM academic_session WHERE school_id = $1 ORDER BY start_date DESC', [ctx.schoolId])).rows;
    modules = (await q(
      `SELECT m.code, m.module_no, m.parent_code, m.name_en, m.name_hi FROM app_module m
       LEFT JOIN school_module sm ON sm.school_id = $1 AND sm.module_code = m.code
       WHERE m.is_active AND COALESCE(sm.is_enabled, true) ORDER BY m.sort_order`, [ctx.schoolId])).rows;
  }
  const { rows: [student] } = await q(
    `SELECT st.id, st.student_code, st.name_en, st.name_hi, st.status_code, st.status_reason, st.status_on, r.message AS status_message FROM student st LEFT JOIN student_status_rule r ON r.school_id = st.school_id AND r.status_code = st.status_code WHERE st.user_id = $1 AND st.school_id = $2`, [ctx.userId, ctx.schoolId]);
  const { rows: roles } = ctx.schoolId ? await q(
    `SELECT r.id, r.name, r.name_hi, r.is_owner FROM user_role ur JOIN role r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.school_id = $2`,
    [ctx.userId, ctx.schoolId]) : { rows: [] };
  res.json({
    user: ctx.user, school: ctx.school || null, session: ctx.session || null, sessions, roles,
    is_owner: ctx.isOwner,
    student: student || null,                              // student login: status and reason to show on the page
    permissions: Object.fromEntries(ctx.perms),            // { "students.view": "all", ... }
    modules,
    schools: await schoolsOf(ctx.userId, ctx.isPlatformAdmin),
    groups: await groupsOf(ctx.userId),                    // not empty = Group Admin
    can_see_institutes: ctx.isPlatformAdmin || ctx.orgIds.length > 0,
  });
}));

// ---------- POST /api/auth/change-password ----------
router.post('/change-password', requireAuth, body(z.object({
  old_password: z.string().min(1),
  new_password: z.string().min(1),
})), h(async (req, res) => {
  const { old_password, new_password } = req.body;
  const minLen = Number(req.ctx.schoolId ? await getSetting(req.ctx.schoolId, 'security.password_min_length') : 8) || 8;
  if (new_password.length < minLen) throw E.bad(`Password must be at least ${minLen} characters`);
  if (!/[A-Za-z]/.test(new_password) || !/[0-9]/.test(new_password)) throw E.bad('Password must have letters and numbers');
  if (old_password === new_password) throw E.bad('New password must be different');
  const { rows: [u] } = await q('SELECT password_hash FROM app_user WHERE id = $1', [req.ctx.userId]);
  if (!(await bcrypt.compare(old_password, u.password_hash))) throw E.bad('Old password is wrong');
  await tx(async (db) => {
    await db.query(`UPDATE app_user SET password_hash = $2, must_change_password = false, password_changed_at = now() WHERE id = $1`,
      [req.ctx.userId, await bcrypt.hash(new_password, 11)]);
    await revokeAllSessions(db, req.ctx.userId);
    await audit(db, req, { action: 'password_change', entity: 'app_user', entityId: req.ctx.userId, summary: 'Changed own password' });
  });
  res.json({ ok: true, message: 'Password changed. Please login again.' });
}));

module.exports = router;

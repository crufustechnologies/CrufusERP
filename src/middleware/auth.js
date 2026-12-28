const { q } = require('../db');
const { E } = require('../lib/errors');
const { verifyAccess } = require('../lib/tokens');
const { loadEffective } = require('../lib/permissions');

/**
 * Checks the token, loads user + school + session + permissions into req.ctx.
 * User status and permissions are read fresh (cached by perm_version), so
 * blocking a user or changing a role works immediately, not at next login.
 */
async function requireAuth(req, res, next) {
  try {
    const hdr = req.get('authorization') || '';
    const token = hdr.startsWith('Bearer ') ? hdr.slice(7) : null;
    if (!token) throw E.auth();
    let p;
    try { p = verifyAccess(token); } catch { throw E.auth('Session expired, please login again'); }
    const userId = Number(p.sub), schoolId = p.sch ? Number(p.sch) : null;

    const { rows: [u] } = await q(
      `SELECT u.id, u.username, u.full_name, u.user_type, u.status, u.is_platform_admin, u.must_change_password, u.tokens_valid_after
       FROM app_user u WHERE u.id = $1`, [userId]);
    if (!u || u.status !== 'active') throw E.auth('Account is blocked or removed');
    if (u.tokens_valid_after && (p.ms ?? p.iat * 1000) < new Date(u.tokens_valid_after).getTime()) throw E.auth('Please login again');
    delete u.tokens_valid_after;

    req.ctx = { userId, user: u, schoolId, isPlatformAdmin: u.is_platform_admin, perms: new Map(), isOwner: false };
    // Clients (groups) this user is Group Admin of. Read fresh, so removing somebody works immediately.
    const { rows: orgs } = await q(
      `SELECT o.id FROM organization_admin oa JOIN organization o ON o.id = oa.organization_id WHERE oa.user_id = $1 AND o.is_active`, [userId]);
    req.ctx.orgIds = orgs.map((o) => o.id);

    if (schoolId) {
      const { rows: [s] } = await q(
        `SELECT s.id, s.code, s.name, s.organization_id, s.is_active AND o.is_active AS is_active, s.perm_version,
                EXISTS (SELECT 1 FROM user_school us WHERE us.user_id = $1 AND us.school_id = s.id AND us.is_active) AS member
         FROM school s JOIN organization o ON o.id = s.organization_id WHERE s.id = $2`, [userId, schoolId]);
      if (!s || !s.is_active) throw E.auth('School is not active');
      if (!s.member && !u.is_platform_admin && !req.ctx.orgIds.includes(s.organization_id)) throw E.auth('No access to this school');
      req.ctx.organizationId = s.organization_id;
      req.ctx.school = { id: s.id, code: s.code, name: s.name };

      // Session: header X-Session-Id, otherwise the current session
      const wanted = req.get('x-session-id');
      const { rows: [sess] } = await q(
        wanted
          ? 'SELECT id, name, status, is_current FROM academic_session WHERE school_id = $1 AND id = $2'
          : 'SELECT id, name, status, is_current FROM academic_session WHERE school_id = $1 AND is_current',
        wanted ? [schoolId, Number(wanted)] : [schoolId]);
      if (wanted && !sess) throw E.bad('Invalid session');
      req.ctx.session = sess || null;
      req.ctx.sessionId = sess ? sess.id : null;

      const eff = await loadEffective(userId, schoolId, s.perm_version, u.is_platform_admin);
      req.ctx.perms = eff.perms;
      req.ctx.isOwner = eff.isOwner;
    }

    // First login / password reset: only allow the routes needed to change it
    const allowed = ['/api/auth/me', '/api/auth/change-password', '/api/auth/logout'];
    if (u.must_change_password && !allowed.includes(req.originalUrl.split('?')[0])) {
      return next(Object.assign(E.forbidden('Please change your password first'), { code: 'PASSWORD_CHANGE_REQUIRED' }));
    }
    next();
  } catch (e) { next(e); }
}

/** can('roles','edit')  -> route guard. Puts the scope in req.scope */
const can = (module, action) => (req, res, next) => {
  const scope = req.ctx?.perms?.get(`${module}.${action}`);
  if (!req.ctx?.schoolId) return next(E.forbidden('Select a school first'));
  if (!scope) return next(E.forbidden('Permission denied', { need: `${module}.${action}` }));
  req.scope = scope;
  next();
};
/** any of several permissions */
const canAny = (...pairs) => (req, res, next) => {
  const hit = pairs.find(([m, a]) => req.ctx?.perms?.has(`${m}.${a}`));
  if (!hit) return next(E.forbidden('Permission denied', { need: pairs.map((p) => p.join('.')) }));
  next();
};
const platformOnly = (req, res, next) => (req.ctx?.isPlatformAdmin ? next() : next(E.forbidden('Platform admin only')));

/** Group Admin (any client) or CRUFUS */
const groupOnly = (req, res, next) => (req.ctx?.isPlatformAdmin || req.ctx?.orgIds?.length ? next() : next(E.forbidden('Group Admin only')));

/** For later modules: block writes when the selected session is locked */
const requireOpenSession = (req, res, next) => {
  if (req.method !== 'GET' && req.ctx?.session?.status === 'locked') return next(E.locked('This session is locked (read only)'));
  next();
};

module.exports = { requireAuth, can, canAny, platformOnly, groupOnly, requireOpenSession };

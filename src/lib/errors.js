class AppError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
}
const E = {
  bad:       (msg, d) => new AppError(400, 'BAD_REQUEST', msg, d),
  auth:      (msg = 'Login required')   => new AppError(401, 'UNAUTHORIZED', msg),
  forbidden: (msg = 'Permission denied', d) => new AppError(403, 'FORBIDDEN', msg, d),
  notFound:  (msg = 'Not found', d)     => new AppError(404, 'NOT_FOUND', msg, d),
  conflict:  (msg, d) => new AppError(409, 'CONFLICT', msg, d),
  locked:    (msg) => new AppError(423, 'LOCKED', msg),
};
/** Wrap async route handlers so thrown errors reach the error middleware */
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
module.exports = { AppError, E, h };

const { E } = require('../lib/errors');
/** body(schema) -> validates req.body with zod and replaces it with the parsed value */
const body = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body ?? {});
  if (!r.success) return next(E.bad('Invalid data', r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }))));
  req.body = r.data; next();
};
const query = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.query ?? {});
  if (!r.success) return next(E.bad('Invalid query', r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }))));
  req.q = r.data; next();
};
const idParam = (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return next(E.bad('Invalid id'));
  req.id = id; next();
};
module.exports = { body, query, idParam };

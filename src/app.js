const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cfg = require('./config');
const { AppError } = require('./lib/errors');
const { requireAuth } = require('./middleware/auth');

const { can } = require('./middleware/auth');
const schoolMasters = require('./routes/masters')({
  base: '/masters', guard: (action) => can('masters', action), scopeOf: require('./lib/masters').scopeOfReq,
  optionsGuard: (req, res, next) => (req.ctx?.schoolId ? next() : next(new AppError(403, 'FORBIDDEN', 'Select a school first'))),
});

const app = express();
app.set('trust proxy', 1);
// The panel uses only its own files: no inline scripts, nothing from other sites.
// upgrade-insecure-requests is off so that the panel also opens on http inside the school network.
app.use(helmet({ contentSecurityPolicy: { directives: { 'script-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"], 'font-src': ["'self'"], 'img-src': ["'self'", 'data:', 'blob:'], 'frame-src': ["'self'", 'blob:'], 'connect-src': ["'self'"], 'upgrade-insecure-requests': null } } }));
app.use(cors({ origin: cfg.corsOrigin.length ? cfg.corsOrigin : false, credentials: true }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.use('/api/auth', require('./routes/auth'));

// Everything below needs login
app.use('/api', requireAuth);
app.use('/api', require('./routes/institutes'));
app.use('/api', require('./routes/organizations'));
app.use('/api', require('./routes/school'));
app.use('/api', require('./routes/roles'));
app.use('/api', require('./routes/users'));
app.use('/api', require('./routes/settings'));
app.use('/api', require('./routes/activity'));
app.use('/api', require('./routes/records'));
app.use('/api', schoolMasters);
app.use('/api', require('./routes/forms'));
app.use('/api', require('./routes/enquiries'));
app.use('/api', require('./routes/students'));
app.use('/api', require('./routes/duplicates'));
app.use('/api', require('./routes/fees'));
app.use('/api', require('./routes/statusRules'));
app.use('/api', require('./routes/studentImport'));
app.use('/api', require('./routes/tc'));
app.use('/api', require('./routes/certificates'));
app.use('/api', require('./routes/promotions'));

app.use('/api', (req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } }));

// Admin panel (plain files, no build step)
app.use(express.static(path.join(__dirname, '..', 'public'), { setHeaders: (res, file) => res.setHeader('Cache-Control', file.endsWith('.woff2') ? 'public, max-age=31536000, immutable' : 'no-cache') }));
app.use((req, res) => res.status(404).type('text').send('Page not found'));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof AppError) return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Invalid JSON' } });
  if (err.code === '23505') return res.status(409).json({ error: { code: 'DUPLICATE', message: 'Already exists', details: err.detail } });
  if (err.code === '23503') return res.status(409).json({ error: { code: 'IN_USE', message: 'Linked record exists', details: err.detail } });
  if (err.code === '40P01' || err.code === '40001') return res.status(409).json({ error: { code: 'TRY_AGAIN', message: 'Somebody else was saving at the same time. Please try again.' } });
  console.error(err);
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong' } });
});
module.exports = app;

/** Excel read / write and file upload, used by every master, list and import */
const multer = require('multer');
const writeXlsx = require('write-excel-file/node').default || require('write-excel-file/node');
const readXlsx = require('read-excel-file/node').default || require('read-excel-file/node');
const { E } = require('./errors');

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** sheets: [{ name, columns: [{ title, width }], rows: [[...]] }]. Everything is written as text, so 000123 stays 000123. */
async function toExcel(sheets) {
  const data = sheets.map((s) => ({
    sheet: s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31),
    data: [s.columns.map((c) => ({ value: c.title, fontWeight: 'bold' })),
      ...s.rows.map((r) => r.map((v) => (v === null || v === undefined || v === '' ? null : typeof v === 'number' ? { value: v, type: Number } : { value: String(v), type: String })))],
    columns: s.columns.map((c) => ({ width: c.width || 20 })), stickyRowsCount: 1,
  }));
  return writeXlsx(data).toBuffer();
}
function sendExcel(res, name, buffer) {
  res.setHeader('Content-Type', XLSX);
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^A-Za-z0-9._-]/g, '_')}.xlsx"`);
  res.send(buffer);
}
const cell = (v) => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(0) : String(v);
  return String(v).trim();
};
/** First sheet -> [{ _row: 2, 'Column title': 'text' }]. Titles are matched without case, * and extra spaces. */
const norm = (s) => String(s).replace(/\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
async function fromExcel(buffer, { maxRows = 5000 } = {}) {
  let out;
  try { out = await readXlsx(buffer); } catch { throw E.bad('This is not a valid Excel (.xlsx) file'); }
  const rows = Array.isArray(out?.[0]?.data) ? out[0].data : out;
  if (!rows?.length) throw E.bad('The Excel file is empty');
  const head = rows[0].map((t) => norm(cell(t)));
  const twice = head.filter((t, i) => t && head.indexOf(t) !== i);
  if (twice.length) throw E.bad('Same column appears twice', { columns: [...new Set(twice)] });
  const list = rows.slice(1).map((r, i) => ({ _row: i + 2, ...Object.fromEntries(head.map((t, c) => [t, cell(r[c])]).filter(([t]) => t)) }))
    .filter((r) => Object.entries(r).some(([k, v]) => k !== '_row' && v !== ''));
  if (!list.length) throw E.bad('No data rows in the Excel file');
  if (list.length > maxRows) throw E.bad(`Too many rows. Import at most ${maxRows} at a time.`);
  return { columns: head.filter(Boolean), rows: list };
}
/** multipart/form-data, field name "file" */
const upload = (maxMb) => {
  const run = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxMb * 1024 * 1024, files: 1, fields: 20 } }).single('file');
  return (req, res, next) => run(req, res, (err) => {
    if (err) return next(E.bad(err.code === 'LIMIT_FILE_SIZE' ? `File is too big (max ${maxMb} MB)` : 'File could not be read'));
    if (!req.file) return next(E.bad('Attach the file in the field "file"'));
    next();
  });
};
module.exports = { toExcel, sendExcel, fromExcel, upload, norm };

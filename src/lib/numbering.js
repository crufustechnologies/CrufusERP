/** Automatic numbers. The school sets the format; {SEQ:4} = running number with at least 4 digits. */
const { E } = require('./errors');
const SERIES = {
  student_id:     { name_en: 'Student ID', name_hi: 'छात्र आईडी', format: '{SCHOOL}{YY}{SEQ:4}', reset_yearly: true },
  sr_no:          { name_en: 'SR Number', name_hi: 'एसआर नंबर', format: '{SEQ}', reset_yearly: false },
  admission_no:   { name_en: 'Admission Number', name_hi: 'प्रवेश नंबर', format: 'A{YY}-{SEQ:4}', reset_yearly: true },
  receipt_no:     { name_en: 'Fee Receipt Number', name_hi: 'रसीद नंबर', format: 'R{YY}-{SEQ:5}', reset_yearly: true },
  tc_no:          { name_en: 'TC Number', name_hi: 'टीसी नंबर', format: '{SEQ}', reset_yearly: false },
  enquiry_no:     { name_en: 'Enquiry Number', name_hi: 'पूछताछ नंबर', format: 'E{YY}-{SEQ:4}', reset_yearly: true },
  certificate_no: { name_en: 'Certificate Number', name_hi: 'प्रमाण पत्र नंबर', format: 'C{YY}-{SEQ:4}', reset_yearly: true },
};
const YEAR = /\{(YY|YYYY|SESSION)\}/;
function checkFormat(format, resetYearly) {
  if ((format.match(/\{SEQ(:\d)?\}/g) || []).length !== 1) throw E.bad('The format must have {SEQ} exactly once, e.g. {SEQ:4}');
  if (/[{}]/.test(format.replace(/\{(SCHOOL|YY|YYYY|SESSION|SEQ(:[1-9])?)\}/g, ''))) throw E.bad('Allowed: {SCHOOL} {YY} {YYYY} {SESSION} {SEQ} {SEQ:4}');
  if (!/^[A-Za-z0-9/_.\- ]*$/.test(format.replace(/\{[^}]*\}/g, ''))) throw E.bad('Only letters, numbers and - / _ . are allowed in the format');
  if (resetYearly && !YEAR.test(format)) throw E.bad('A number that restarts every session needs {YY}, {YYYY} or {SESSION} in it, otherwise numbers would repeat');
}
async function config(db, schoolId, code) {
  if (!SERIES[code]) throw E.notFound('Number series not found');
  const { rows: [r] } = await db.query('SELECT format, reset_yearly FROM number_series WHERE school_id = $1 AND code = $2', [schoolId, code]);
  return { ...SERIES[code], ...r, code };
}
const make = (c, school, session, n) => c.format.replace('{SCHOOL}', school.code).replace('{SESSION}', session.name).replace('{YYYY}', session.start_date.slice(0, 4)).replace('{YY}', session.start_date.slice(2, 4))
  .replace(/\{SEQ(?::(\d))?\}/, (_, w) => String(n).padStart(Number(w || 1), '0'));
const TAKEN = {
  admission_no: 'SELECT 1 FROM student WHERE school_id = $1 AND admission_no = $2', receipt_no: 'SELECT 1 FROM fee_receipt WHERE school_id = $1 AND receipt_no = $2',
  student_id: 'SELECT 1 FROM student WHERE school_id = $1 AND student_code = $2', sr_no: 'SELECT 1 FROM student WHERE school_id = $1 AND sr_no = $2 AND NOT is_deleted',
  tc_no: 'SELECT 1 FROM tc_record WHERE school_id = $1 AND tc_no = $2', enquiry_no: 'SELECT 1 FROM enquiry WHERE school_id = $1 AND enquiry_no = $2', certificate_no: 'SELECT 1 FROM certificate_issue WHERE school_id = $1 AND certificate_no = $2',
};
async function context(db, schoolId, sessionId) {
  const { rows: [school] } = await db.query('SELECT code FROM school WHERE id = $1', [schoolId]);
  const { rows: [session] } = await db.query('SELECT name, start_date FROM academic_session WHERE id = $1 AND school_id = $2', [sessionId, schoolId]);
  if (!session) throw E.bad('Create an academic session first');
  return { school, session };
}
/** Next number. Inside tx(): if the save fails, the number is not used up. Numbers already typed by hand / imported are skipped. */
async function nextNumber(db, schoolId, sessionId, code) {
  const c = await config(db, schoolId, code), { school, session } = await context(db, schoolId, sessionId);
  for (let i = 0; i < 100000; i++) {
    const { rows: [{ last_no }] } = await db.query(
      `INSERT INTO number_counter (school_id, code, period, last_no) VALUES ($1,$2,$3,1)
       ON CONFLICT (school_id, code, period) DO UPDATE SET last_no = number_counter.last_no + 1 RETURNING last_no`, [schoolId, code, c.reset_yearly ? session.name : '']);
    const no = make(c, school, session, last_no);
    if (!(await db.query(TAKEN[code], [schoolId, no])).rowCount) return no;
  }
  throw E.conflict('No free number found. Check the number format.');
}
/** Numbers typed by hand / imported: continue after the biggest one, do not fill old gaps */
async function noteUsed(db, schoolId, sessionId, code, numbers) {
  const c = await config(db, schoolId, code), { school, session } = await context(db, schoolId, sessionId);
  const [a, b] = c.format.replace(/\{SEQ(?::\d)?\}/, '\u0000').replace('{SCHOOL}', school.code).replace('{SESSION}', session.name).replace('{YYYY}', session.start_date.slice(0, 4)).replace('{YY}', session.start_date.slice(2, 4)).split('\u0000');
  const used = numbers.filter((n) => n && n.startsWith(a) && n.endsWith(b)).map((n) => n.slice(a.length, n.length - b.length)).filter((n) => /^\d{1,12}$/.test(n)).map(Number);
  if (used.length) await db.query(`INSERT INTO number_counter (school_id, code, period, last_no) VALUES ($1,$2,$3,$4)
    ON CONFLICT (school_id, code, period) DO UPDATE SET last_no = GREATEST(number_counter.last_no, EXCLUDED.last_no)`, [schoolId, code, c.reset_yearly ? session.name : '', Math.max(...used)]);
}
module.exports = { noteUsed, SERIES, checkFormat, config, context, make, nextNumber };

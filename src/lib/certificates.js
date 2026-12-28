/** Certificate / TC templates. The school writes the text; {placeholders} are filled from the student's record. */
const sanitize = require('sanitize-html');
const { E } = require('./errors');
const { esc, dmy } = require('./print');
const F = require('./forms');
const S = require('./students');
const M = require('./masters');

const line = (n, en, hi, key) => `<tr><td>${n}</td><td>${en} / ${hi}</td><td><b>{${key}}</b></td></tr>`;
const DEFAULTS = {
  tc: { name_en: 'Transfer Certificate', name_hi: 'स्थानांतरण प्रमाण पत्र', body_html: `<h2 style="text-align:center">TRANSFER CERTIFICATE / स्थानांतरण प्रमाण पत्र</h2>
<p>TC No.: <b>{certificate_no}</b> &nbsp; SR No.: <b>{sr_no}</b> &nbsp; UDISE: <b>{school_udise}</b> &nbsp; Date: <b>{issue_date}</b></p><table>
${[['Student\'s Name', 'विद्यार्थी का नाम', 'student_name'], ['Father\'s Name', 'पिता का नाम', 'father_name'], ['Mother\'s Name', 'माता का नाम', 'mother_name'], ['Date of Birth', 'जन्म तिथि', 'dob'], ['Date of Birth in words', 'जन्म तिथि शब्दों में', 'dob_words'],
  ['Religion / Category', 'धर्म / वर्ग', 'religion_category'], ['UDISE PEN No.', 'पेन नंबर', 'udise_pen'], ['Date of Admission', 'प्रवेश तिथि', 'admission_date'], ['Class at leaving', 'छोड़ते समय कक्षा', 'class_section'], ['Date of leaving', 'छोड़ने की तिथि', 'leaving_date'],
  ['Reason for leaving', 'छोड़ने का कारण', 'reason'], ['Conduct', 'आचरण', 'conduct'], ['Remarks', 'टिप्पणी', 'remarks']].map((r, n) => line(n + 1, ...r)).join('\n')}</table>
<table class="plain"><tr><td style="padding-top:60px">Prepared by</td><td style="padding-top:60px;text-align:center">Checked by</td><td style="padding-top:60px;text-align:right">Principal</td></tr></table>` },
  character: { name_en: 'Character Certificate', name_hi: 'चरित्र प्रमाण पत्र', body_html: `<h2 style="text-align:center">CHARACTER CERTIFICATE / चरित्र प्रमाण पत्र</h2><p>No.: <b>{certificate_no}</b> &nbsp; Date: <b>{issue_date}</b></p>
<p>This is to certify that <b>{student_name}</b>, child of <b>{father_name}</b> and <b>{mother_name}</b>, SR No. <b>{sr_no}</b>, has been a student of this school in <b>{class_section}</b>, session <b>{session}</b>. To the best of my knowledge the student bears a good moral character.</p><p style="text-align:right;padding-top:60px">Principal</p>` },
  study: { name_en: 'Study Certificate', name_hi: 'अध्ययन प्रमाण पत्र', body_html: `<h2 style="text-align:center">STUDY CERTIFICATE / अध्ययन प्रमाण पत्र</h2><p>No.: <b>{certificate_no}</b> &nbsp; Date: <b>{issue_date}</b></p>
<p>This is to certify that <b>{student_name}</b>, child of <b>{father_name}</b> and <b>{mother_name}</b>, date of birth <b>{dob}</b>, SR No. <b>{sr_no}</b>, is studying in <b>{class_section}</b> of this school in session <b>{session}</b>.</p><p style="text-align:right;padding-top:60px">Principal</p>` },
  dob: { name_en: 'Date of Birth Certificate', name_hi: 'जन्म तिथि प्रमाण पत्र', body_html: `<h2 style="text-align:center">DATE OF BIRTH CERTIFICATE / जन्म तिथि प्रमाण पत्र</h2><p>No.: <b>{certificate_no}</b> &nbsp; Date: <b>{issue_date}</b></p>
<p>According to the Scholar Register (SR No. <b>{sr_no}</b>) of this school, the date of birth of <b>{student_name}</b>, child of <b>{father_name}</b>, is <b>{dob}</b> ({dob_words}).</p><p style="text-align:right;padding-top:60px">Principal</p>` },
};
/** Only layout tags; no scripts, no links, no outside pictures */
const clean = (html) => sanitize(html, { allowedTags: ['h1', 'h2', 'h3', 'p', 'br', 'b', 'strong', 'i', 'em', 'u', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'div', 'span', 'ul', 'ol', 'li', 'hr'],
  allowedAttributes: { '*': ['style', 'class'], td: ['colspan', 'rowspan', 'style', 'class'], th: ['colspan', 'rowspan', 'style', 'class'] },
  allowedStyles: { '*': { 'text-align': [/^(left|right|center|justify)$/], 'font-size': [/^\d{2}px$/], 'font-weight': [/^(bold|normal|\d{3})$/], width: [/^\d{1,3}(%|px)$/], padding: [/^[\d px]+$/], 'padding-top': [/^\d{1,3}px$/], margin: [/^[\d px]+$/], 'margin-top': [/^\d{1,3}px$/], border: [/^[\w #]+$/] } } });

const ONE = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), TEN = '  twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const two = (n) => (n < 20 ? ONE[n] : TEN[Math.floor(n / 10)] + (n % 10 ? `-${ONE[n % 10]}` : ''));
const words = (n) => (n < 100 ? two(n) : n < 1000 ? `${ONE[Math.floor(n / 100)]} hundred${n % 100 ? ` ${two(n % 100)}` : ''}` : `${ONE[Math.floor(n / 1000)]} thousand${n % 1000 ? ` ${words(n % 1000)}` : ''}`);
const DAY = { 1: 'first', 2: 'second', 3: 'third', 5: 'fifth', 8: 'eighth', 9: 'ninth', 12: 'twelfth', 20: 'twentieth', 30: 'thirtieth' };
const ordinal = (n) => DAY[n] || (n < 20 ? `${ONE[n]}th` : `${TEN[Math.floor(n / 10)]}-${ordinal(n % 10)}`);
const MONTH = 'January February March April May June July August September October November December'.split(' ');
function dateWords(d) { if (!d) return ''; const [y, m, day] = d.split('-').map(Number), s = `${ordinal(day)} ${MONTH[m - 1]} ${words(y)}`; return s[0].toUpperCase() + s.slice(1); }

async function getTemplate(db, schoolId, code) {
  const { rows: [t] } = await db.query('SELECT code, name_en, name_hi, body_html, is_active FROM certificate_template WHERE school_id = $1 AND code = $2', [schoolId, code]);
  if (!t && !DEFAULTS[code]) throw E.notFound('Certificate not found');
  return t || { code, ...DEFAULTS[code], is_active: true };
}
/** Everything a certificate can print about one student */
async function placeholders(db, req, s, more = {}) {
  const sections = await F.loadForm(db, M.scopeOfReq(req), 'admission', { all: true }), v = S.valuesOf(s), e = s.enrollment || {};
  const { text, name } = await S.display(db, req, sections, v, e);
  const { rows: [sc] } = await db.query('SELECT name, name_hi, udise_code, affiliation_no, principal_name FROM school WHERE id = $1', [req.ctx.schoolId]);
  const c = name(e.class_id), sec = name(e.section_id);
  return { ...text, student_name: s.name_en, student_name_hi: s.name_hi || '', student_id: s.student_code, sr_no: s.sr_no || '', class: c, section: sec, class_section: [c, sec].filter(Boolean).join(' - '), roll_no: String(e.roll_no ?? ''), session: e.session_name || '', dob: dmy(s.dob), dob_words: dateWords(s.dob),
    religion_category: [text.religion, text.category].filter(Boolean).join(' / '), subjects: (e.subject_ids || []).map(name).join(', '), school_name: sc.name, school_name_hi: sc.name_hi || '', school_udise: sc.udise_code || '', affiliation_no: sc.affiliation_no || '', principal_name: sc.principal_name || '', ...more };
}
const unknown = (html, known) => [...new Set([...html.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]))].filter((k) => !Object.hasOwn(known, k));
const fill = (html, data) => clean(html).replace(/\{([A-Za-z0-9_]+)\}/g, (m, k) => (Object.hasOwn(data, k) ? esc(data[k]) : ''));
const EXTRA_KEYS = ['certificate_no', 'issue_date', 'leaving_date', 'reason', 'conduct', 'remarks'];
module.exports = { DEFAULTS, clean, dateWords, getTemplate, placeholders, unknown, fill, EXTRA_KEYS };

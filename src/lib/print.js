/** Simple print pages (HTML). The screen opens the page and calls print. Smallest text is 14 point, as the client asked. */
const esc = (v) => (v === null || v === undefined ? '' : String(v)).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dmy = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const { q } = require('../db');
const { getSetting } = require('./settings');

async function schoolHead(req) {
  if (!req.ctx.schoolId) return { name: '', address: '', footer: '' };
  const { rows: [s] } = await q('SELECT name, name_hi, address, city, district, state, pincode, phone, affiliation_no, udise_code FROM school WHERE id = $1', [req.ctx.schoolId]);
  return { ...s, address: [s.address, s.city, s.district, s.state, s.pincode].filter(Boolean).join(', '), footer: await getSetting(req.ctx.schoolId, 'print.footer_text', undefined, req.ctx.sessionId) || '' };
}
function page(head, title, body, { landscape = false } = {}) {
  return `<!DOCTYPE html><html lang="hi"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:A4 ${landscape ? 'landscape' : 'portrait'};margin:12mm}
body{font:14pt/1.35 "Noto Sans Devanagari","Nirmala UI",Mangal,Arial,sans-serif;color:#000;margin:0}
header{text-align:center;border-bottom:2px solid #000;margin-bottom:10px;padding-bottom:6px}h1{font-size:20pt;margin:0}h2{break-after:avoid;font-size:16pt;margin:10px 0 5px}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #000;padding:3px 5px;overflow-wrap:break-word;text-align:left;vertical-align:top}thead{display:table-header-group}tr{break-inside:avoid}
.plain td,.plain th{border:0}.sign{display:flex;justify-content:space-between;margin-top:60px}footer{margin-top:16px;text-align:center}
</style></head><body><header><h1>${esc(head.name)}</h1>${head.name_hi ? `<div style="font-size:16pt">${esc(head.name_hi)}</div>` : ''}<div>${esc(head.address)}</div></header>${body}${head.footer ? `<footer>${esc(head.footer)}</footer>` : ''}</body></html>`;
}
const table = (columns, rows) => `<table><thead><tr>${columns.map((c) => `<th>${esc(c.title)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
async function sendTable(req, res, title, columns, rows) {
  res.type('html').send(page(await schoolHead(req), title, `<h2>${esc(title)}</h2>${table(columns, rows)}`, { landscape: columns.length > 7 }));
}
const N1 = ' One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' '), N10 = '  Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ');
const below = (n) => (n < 20 ? N1[n] : `${N10[Math.floor(n / 10)]}${n % 10 ? ` ${N1[n % 10]}` : ''}`);
function inWords(n) { const out = []; for (const [v, w] of [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand'], [100, 'Hundred']]) { const k = Math.floor(n / v); if (k) out.push(`${k > 99 ? inWords(k) : below(k)} ${w}`); n %= v; } if (n) out.push(below(n)); return out.join(' '); }
/** 1250.5 -> Rupees One Thousand Two Hundred Fifty and Fifty Paise only */
function rupees(x) { const p = Math.round(x * 100), r = Math.floor(p / 100), q2 = p % 100; return `Rupees ${r ? inWords(r) : 'Zero'}${q2 ? ` and ${below(q2)} Paise` : ''} only`; }
module.exports = { rupees, esc, dmy, schoolHead, page, table, sendTable };

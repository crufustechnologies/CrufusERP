/** What a student can still open after suspension, TC ... */
import { api, get, el, L, can } from './core.js';
import { btn, head, note, box, check, toast } from './ui.js';
import { STATUS } from './students.js';

export async function statusRules() {
  const { rights, rules } = await get('/student-status-rules'), edit = can('settings.edit'), mods = [...new Map(rights.map((r) => [r.code.split('.')[0], L(r.module_en, r.module_hi)]))];
  return el('div', {}, head(L("Student's rights by status", 'स्थिति के अनुसार छात्र के अधिकार'), L('When a student is not active, everything on the student login closes. Tick what should stay open.', 'विद्यार्थी सक्रिय न रहे तो उसके लॉगिन पर सब बंद हो जाता है। जो खुला रखना है उस पर टिक करें।')), !rights.length && note('warn', L('The Student role has no permission yet.', 'छात्र रोल में अभी कोई अनुमति नहीं है।')),
    rules.map((r) => { const keep = new Set(r.keep.filter((k) => rights.some((x) => x.code === k))), msg = el('textarea', { maxlength: '500', disabled: !edit }, r.message || '');
      return el('details.sheet', { open: r.status_code === 'left' }, el('summary', {}, STATUS[r.status_code][1](), ' ', el('span.dim.small', { style: 'font-weight:400' }, keep.size ? L(`${keep.size} stay open`, `${keep.size} खुले रहेंगे`) : L('all closed', 'सब बंद'))), el('div.table', {}, el('table', {}, el('tbody', {}, mods.map(([m, name]) => el('tr', {}, el('td', {}, el('b', {}, name)), el('td', {}, el('div.checks', {}, rights.filter((x) => x.code.startsWith(`${m}.`)).map((x) => check(L(x.name_en, x.name_hi), keep.has(x.code), (v) => { if (v) keep.add(x.code); else keep.delete(x.code); }, { disabled: !edit }))))))))),
        el('div', { style: 'margin-top:.8rem' }, box(L('Message on the student\'s page', 'विद्यार्थी के पेज पर संदेश'), msg, { help: L('The reason of the status is shown by itself. Write other instructions here.', 'स्थिति का कारण अपने-आप दिखता है। बाकी निर्देश यहाँ लिखें।') })), edit && el('div.bar', { style: 'margin-top:.8rem' }, btn(L('Save', 'सेव करें'), async () => { await api('PUT', `/student-status-rules/${r.status_code}`, { keep: [...keep], message: msg.value.trim() || null }); toast(L('Saved. It works at once.', 'सेव हुआ। तुरंत लागू है।')); }, 'main'))); }));
}

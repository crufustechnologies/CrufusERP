/** Which document, how small and how big, required or not */
import { api, get, el, L, nm, can, options, forget } from './core.js';
import { btn, head, note, link, select, table, toast, ic } from './ui.js';
import { reload } from './app.js';

/** 1536 KB <-> 1.5 MB */
function sizeInput(kb, disabled, label) {
  const mb = kb >= 1024, n = el('input', { type: 'number', min: '0', step: 'any', style: 'width:92px', disabled, 'aria-label': label, value: kb ? String(mb ? Math.round((kb / 1024) * 100) / 100 : kb) : '' }), u = select([{ id: 'KB', label: 'KB' }, { id: 'MB', label: 'MB' }], mb ? 'MB' : 'KB', { disabled, style: 'width:76px', 'aria-label': `${label} KB / MB` }, null);
  return { node: el('div.bar', { style: 'gap:.3rem;flex-wrap:nowrap' }, n, u), get: () => (n.value === '' ? 0 : Math.round(Number(n.value) * (u.value === 'MB' ? 1024 : 1))) };
}
export async function documentRules() {
  const [{ rows }, cls] = await Promise.all([get('/masters/document_type/items?limit=300&status=active'), options('class')]), edit = can('masters.edit'), all = rows.map((d) => ({ d, min: sizeInput(d.extra.min_kb, !edit, `${nm(d)}: ${L('smallest', 'न्यूनतम')}`), max: sizeInput(d.extra.max_kb ?? 500, !edit, `${nm(d)}: ${L('biggest', 'अधिकतम')}`), req: el('input', { type: 'checkbox', checked: !!d.extra.required, disabled: !edit, 'aria-label': `${nm(d)}: ${L('required', 'ज़रूरी')}` }) }));
  const save = async () => { let n = 0; for (const x of all) { const now = { min_kb: x.min.get(), max_kb: x.max.get(), required: x.req.checked }, old = { min_kb: x.d.extra.min_kb || 0, max_kb: x.d.extra.max_kb ?? 500, required: !!x.d.extra.required }; if (JSON.stringify(now) === JSON.stringify(old)) continue; try { await api('PUT', `/masters/document_type/items/${x.d.id}`, { extra: now }); } catch (e) { e.message = `${nm(x.d)}: ${e.message}`; throw e; } x.d.extra = { ...x.d.extra, ...now }; n++; } forget(); toast(n ? L('Saved', 'सेव हो गया') : L('Nothing has changed', 'कुछ नहीं बदला')); if (n) await reload(); };
  return el('div', {}, head(L('Document rules', 'दस्तावेज़ के नियम'), L('Which papers a student must give, and how big each file may be.', 'विद्यार्थी को कौन से कागज़ देने हैं और हर फ़ाइल कितनी बड़ी हो सकती है।'), can('masters.view') && link(ic('plus', L('Add or remove documents', 'दस्तावेज़ जोड़ें या हटाएँ')), '#/masters/document_type')),
    note('', L('A photo or PDF bigger than the maximum is made smaller for you. A file below the smallest size is refused, because it is usually too blurred to read. Nobody can send more than 20 MB.', 'अधिकतम से बड़ी फ़ोटो या PDF अपने-आप छोटी हो जाती है। न्यूनतम से छोटी फ़ाइल नहीं ली जाती, क्योंकि वह अक्सर पढ़ी नहीं जाती। अधिकतम 20 MB तक की फ़ाइल भेज सकते हैं।')),
    el('section.sheet', {}, table([{ t: L('Document', 'दस्तावेज़'), v: (x) => el('b', {}, nm(x.d)) }, { t: L('Smallest file', 'सबसे छोटी फ़ाइल'), v: (x) => x.min.node }, { t: L('Biggest file', 'सबसे बड़ी फ़ाइल'), v: (x) => x.max.node }, { t: L('Needed before the SR No.', 'SR नंबर से पहले ज़रूरी'), v: (x) => x.req }, { t: L('Classes', 'कक्षाएँ'), v: (x) => (x.d.class_ids.length ? cls.filter((c) => x.d.class_ids.includes(c.id)).map(nm).join(', ') : L('All', 'सभी')) }], all)), edit && el('div.sticky.bar', {}, btn(ic('save', L('Save rules', 'नियम सेव करें')), save, 'main')));
}

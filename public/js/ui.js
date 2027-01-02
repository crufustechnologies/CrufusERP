/** Pieces used by every screen */
import { el, L, $, text, ApiError, nm, dmy } from './core.js';

export function toast(msg, bad) {
  let t = $('#toast'); if (!t) { t = el('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  const n = el('div', { class: bad ? 'bad' : '' }, msg); t.replaceChildren(); ($('dialog[open]:last-of-type') || document.body).append(t); t.append(n); setTimeout(() => n.remove(), bad ? 8000 : 3500);
}
export const fail = (e) => { if (!(e instanceof ApiError)) console.error(e); toast(e.message, true); };
/** Button that cannot be pressed twice while it works */
export function btn(label, onclick, cls = '', props = {}) {
  const b = el('button.btn', { type: 'button', class: cls, ...props, onclick: async (ev) => { if (b.disabled) return; b.disabled = true; try { await onclick(ev); } catch (e) { fail(e); } finally { b.disabled = false; } } }, label);
  return b;
}
export const link = (label, href, cls = '') => el('a.btn', { href, class: cls }, label);
export const head = (title, sub, ...actions) => el('div.head', {}, el('div', {}, el('h1', {}, title), sub && el('p', {}, sub)), el('div.bar', {}, actions));
export const note = (kind, ...c) => el('div.note', { class: kind }, c);
export const stamp = (label, kind = '', big) => el('span.stamp', { class: `${kind} ${big ? 'big' : ''}` }, label);

export function modal(title, body, { wide, foot = [], view } = {}) {
  const d = el('dialog', { class: wide ? 'wide' : '' }), close = () => { d.close(); };
  d.append(el('div.in', {}, el('h2', {}, title), body, el('div.bar.end.foot', {}, foot, el('button.btn', { type: 'button', onclick: close }, foot.length && !view ? L('Cancel', 'रद्द करें') : L('Close', 'बंद करें')))));
  d.addEventListener('close', () => { const t = $('#toast'); if (t && d.contains(t)) document.body.append(t); d.remove(); }); document.body.append(d); d.showModal();
  return { d, close };
}
export function ask(title, body, yes, onYes, { danger, input, required = true } = {}) {
  const i = input && el('textarea', {}), box = el('div', {}, body && el('p', {}, body), input && el('label.f', {}, el('span', {}, input), i));
  const m = modal(title, box, { foot: [btn(yes, async () => { if (input && required && !i.value.trim()) { i.focus(); return toast(`${input}: ${L('write something', 'लिखना ज़रूरी है')}`, true); } await onYes(i?.value.trim()); m.close(); }, danger ? 'danger' : 'main')] });
  return m;
}
/** columns: [{ t: title, v: row => value/Node, r: right }] */
export function table(cols, rows, { empty = L('Nothing here yet.', 'अभी कुछ नहीं है।'), off } = {}) {
  if (!rows.length) return el('p.dim', {}, empty);
  return el('div.table', {}, el('table', {}, el('thead', {}, el('tr', {}, cols.map((c) => el('th', { scope: 'col', class: c.r ? 'r' : '' }, c.t)))),
    el('tbody', {}, rows.map((r, n) => el('tr', { class: off?.(r) ? 'off' : '' }, cols.map((c) => { const v = c.v(r, n); return el('td', { class: c.r ? 'r num' : '', 'data-label': typeof c.t === 'string' ? c.t : '' }, v ?? ''); }))))));
}
export function pager(r, go) {
  const last = Math.max(1, Math.ceil(r.total / r.limit)), from = r.total ? (r.page - 1) * r.limit + 1 : 0;
  return el('div.pager', {}, el('span.dim.num', {}, `${from}–${Math.min(r.total, r.page * r.limit)} / ${r.total}`), last > 1 && [btn(L('Previous', 'पिछला'), () => go(r.page - 1), 'small', { disabled: r.page <= 1 }), btn(L('Next', 'अगला'), () => go(r.page + 1), 'small', { disabled: r.page >= last })]);
}
/** Always DD/MM/YYYY, whatever language the browser has. .iso = YYYY-MM-DD, null when empty */
export function dateInput(iso, onset, props = {}) {
  const i = el('input', { type: 'text', inputmode: 'numeric', maxlength: '10', placeholder: 'DD/MM/YYYY', autocomplete: 'off', value: dmy(iso), ...props });
  const val = () => { const t = i.value.trim(), m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); return !t ? null : m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : t; };
  Object.defineProperty(i, 'iso', { get: val });
  i.addEventListener('input', (e) => { if (e.inputType?.startsWith('insert') && /^\d{2}$|^\d{2}\/\d{2}$/.test(i.value)) i.value += '/'; onset?.(val()); });
  return i;
}
export const opt = (list, value, first = L('Select', 'चुनें')) => [first !== null && el('option', { value: '' }, first), list.map((o) => el('option', { value: String(o.id ?? o.value), selected: String(o.id ?? o.value) === String(value ?? '') }, o.label ?? nm(o)))];
export const select = (list, value, props = {}, first) => el('select', props, opt(list, value, first));
export const box = (label, input, { required, help, cls = '' } = {}) => el('label.f', { class: cls }, el('span', {}, label, required && el('b.req', { 'aria-hidden': 'true' }, ' *')), input, help && el('small.help', {}, help));
export const check = (label, checked, onchange, props = {}) => { const i = el('input', { type: 'checkbox', checked: !!checked, ...props, onchange: (e) => onchange?.(e.target.checked, e) }); const n = el('label.check', {}, i, label); n.input = i; return n; };

/**
 * Small form. fields: [{ k, label, type, req, options, help, cls }]
 * type: text (default) number date mobile textarea select check checks password
 * read() -> values; blank -> null. showErrors(e) puts the server's messages beside the fields.
 */
export function form(fields, v = {}) {
  const at = {}, node = el('div.grid', {});
  if (fields.some(f => f.req)) node.append(el('small.wide.dim', {}, L('Fill in every field marked *.', '* वाले सभी खाने भरें।')));
  for (const f of fields) {
    let i;
    if (f.type === 'check') { const c = check(f.label, v[f.k] ?? f.def, null); at[f.k] = { f, get: () => c.input.checked, node: c }; node.append(el('div.f', { class: f.cls || '' }, el('span', {}, '\u00a0'), c)); continue; }
    if (f.type === 'checks') { const have = new Set(v[f.k] || []), cs = f.options.map((o) => ({ o, c: check(nm(o) || o.label, have.has(o.id)) })); const w = el('div.f', { class: f.cls || 'wide' }, el('span', {}, f.label), el('div.checks', {}, cs.map((x) => x.c)), f.help && el('small.help', {}, f.help)); at[f.k] = { f, get: () => cs.filter((x) => x.c.input.checked).map((x) => x.o.id), node: w }; node.append(w); continue; }
    if (f.type === 'select') i = select(f.options, v[f.k] ?? f.def, {}, f.first); else if (f.type === 'textarea') i = el('textarea', {}, v[f.k] ?? ''); else if (f.type === 'date') i = dateInput(v[f.k] ?? f.def);
    else i = el('input', { type: { number: 'number', password: 'password' }[f.type] || 'text', step: f.type === 'number' ? 'any' : null, inputmode: f.type === 'mobile' ? 'numeric' : null, maxlength: f.type === 'mobile' ? '10' : null, autocomplete: f.type === 'password' ? 'new-password' : 'off', value: String(v[f.k] ?? f.def ?? '') });
    if (f.disabled) i.disabled = true;
    const w = box(f.label, i, { required: f.req, help: f.help, cls: f.cls }); at[f.k] = { f, i, node: w, get: () => { if (f.type === 'date') return i.iso; const x = i.value.trim(); if (x === '') return null; return f.type === 'number' || f.num ? Number(x) : x; } }; node.append(w);
  }
  const mark = (k, msg) => { const w = at[k]?.node; if (!w) return false; w.classList.add('bad'); w.append(el('small.msg', {}, msg)); return true; };
  return { node, at, input: (k) => at[k].i,
    read() { node.querySelectorAll('.msg').forEach((n) => n.remove()); node.querySelectorAll('.bad').forEach((n) => n.classList.remove('bad')); const out = {}; let first = null; for (const [k, a] of Object.entries(at)) { out[k] = a.get(); if (a.f.req && (out[k] === null || out[k]?.length === 0)) { mark(k, L('Required', 'ज़रूरी है')); first ??= a.i; } } if (first) { first.focus(); throw new ApiError(0, { message: L('Fill the marked boxes', 'लाल निशान वाले खाने भरें') }); } return out; },
    showErrors(e) { if (Array.isArray(e.details)) for (const d of e.details) mark(String(d.field).split('.').pop(), d.message); throw e; } };
}
/** Form in a dialog. save(values) does the work; closes when it is done. */
export function formModal(title, fields, values, saveLabel, save, { intro, wide } = {}) {
  const f = form(fields, values), m = modal(title, el('div', {}, intro && el('p.dim', {}, intro), f.node), { wide, foot: [btn(saveLabel, async () => { const v = f.read(); try { await save(v); } catch (e) { f.showErrors(e); } m.close(); }, 'main')] });
  f.node.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); m.d.querySelector('.foot .main').click(); } });
  return { ...m, form: f };
}
/** Only what changed; for PUT */
export const changed = (now, old) => Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(old[k] ?? null)));

export async function printView(path, title, method = 'GET', body) {
  const html = await text(method, path, body), f = el('iframe', { title, sandbox: 'allow-same-origin allow-modals' }); f.srcdoc = html;
  modal(title, f, { wide: true, view: true, foot: [btn(L('Print', 'प्रिंट करें'), () => { f.contentWindow.focus(); f.contentWindow.print(); }, 'main')] });
}
/** Login name + one-time password. It is not stored anywhere else, so it must be noted now. */
export function secret(title, list) {
  modal(title, el('div', {}, note('warn', L('Write it down or copy it now. It will not be shown again. The user has to change it at the first login.', 'इसे अभी लिख लें या कॉपी करें। यह दोबारा नहीं दिखेगा। पहली बार लॉगिन पर इसे बदलना होगा।')),
    table([{ t: L('Name', 'नाम'), v: (r) => r.name }, { t: L('Username', 'यूज़रनेम'), v: (r) => el('b', {}, r.username) }, { t: L('Password', 'पासवर्ड'), v: (r) => el('b', {}, r.password) }], list)),
  { view: true, foot: [btn(L('Copy', 'कॉपी करें'), async () => { await navigator.clipboard.writeText(list.map((r) => `${r.name}\t${r.username}\t${r.password}`).join('\n')); toast(L('Copied', 'कॉपी हो गया')); }, 'main')] });
}
export function tabs(list) {
  const body = el('div.sheet', {}), bar = el('div.tabs', { role: 'tablist' }), show = async (n) => { [...bar.children].forEach((b, i) => b.setAttribute('aria-selected', String(i === n))); body.replaceChildren(el('p.dim', {}, L('Loading', 'खुल रहा है'))); try { const c = await list[n].show(() => show(n)); if (bar.children[n].getAttribute('aria-selected') === 'true') body.replaceChildren(c); } catch (e) { body.replaceChildren(note('bad', e.message)); if (!(e instanceof ApiError)) console.error(e); } };
  list.forEach((t, n) => bar.append(el('button', { type: 'button', role: 'tab', onclick: () => show(n) }, t.t))); show(0); return el('div', {}, bar, body);
}
export const debounce = (fn, ms = 350) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

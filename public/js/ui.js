/** Pieces used by every screen */
import { el, L, $, text, ApiError, nm, dmy } from './core.js';
import { icon, ic } from './icons.js';
import { meaning } from './terms.js';
export { icon, ic };

// ---------- messages ----------
export function toast(msg, bad) {
  let t = $('#toast'); if (!t) { t = el('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  const n = el('div', { class: bad ? 'bad' : '' }, icon(bad ? 'triangle-alert' : 'circle-check'), el('span', {}, msg), el('button.btn.icon', { type: 'button', 'aria-label': L('Close message', 'संदेश बंद करें'), onclick: () => n.remove() }, icon('x', 16)));
  t.replaceChildren(); (Array.from(document.querySelectorAll('dialog[open]')).at(-1) || document.body).append(t); t.append(n); setTimeout(() => n.remove(), bad ? 8000 : 4000);
}
export const fail = (e) => { if (!(e instanceof ApiError)) console.error(e); toast(e.message, true); };
const NOTE = { warn: 'triangle-alert', bad: 'circle-x', good: 'circle-check', ok: 'circle-check' };
export const note = (kind, ...c) => el('div.note', { class: kind, role: kind === 'bad' ? 'alert' : null }, icon(NOTE[kind] || 'info'), el('div', {}, c));
const STAMP = { ok: 'circle-check', wait: 'clock', no: 'circle-x' };
/** Status. The colour always comes with an icon and a word. kind: ok | wait | no | '' */
export const stamp = (label, kind = '', big) => el('span.stamp', { class: `${kind} ${big ? 'big' : ''}` }, icon(STAMP[kind] || 'circle'), label);
/** Nothing to show: says why, and what to do next */
export const empty = (title, body, action, iconName = 'inbox') => el('div.empty', {}, icon(iconName, 28), el('b', {}, title), body && el('p', {}, body), action && el('div.bar', {}, action));
/** Grey shapes while a page loads */
export const skeleton = () => { const bar = (w, h) => el('i', { style: `width:${w};height:${h}px` }); return el('div.skel', { role: 'status', 'aria-label': L('Loading', 'खुल रहा है') }, bar('min(280px,60%)', 30), bar('min(420px,80%)', 16), el('div.sheet', {}, bar('100%', 40), Array.from({ length: 6 }, (_, n) => bar(`${96 - n * 7}%`, 18)))); };

// ---------- buttons and links ----------
/** Button that cannot be pressed twice while it works. label: text or ic('printer', text) */
export function btn(label, onclick, cls = '', props = {}) {
  const b = el('button.btn', { type: 'button', class: cls, ...props, onclick: async (ev) => {
    if (b.disabled) return; b.disabled = true; document.querySelectorAll('#toast > .bad').forEach((n) => n.remove()); // an old error must not stay beside a success
    const slow = setTimeout(() => { b.classList.add('busy'); b.setAttribute('aria-busy', 'true'); }, 250);
    try { await onclick(ev); } catch (e) { fail(e); } finally { clearTimeout(slow); b.classList.remove('busy'); b.removeAttribute('aria-busy'); b.disabled = false; }
  } }, label);
  return b;
}
export const link = (label, href, cls = '') => el('a.btn', { href, class: cls }, label);
/** Button with only an icon: the name is read out and shown as a tooltip */
export const iconBtn = (name, label, onclick, cls = '', props = {}) => btn(icon(name), onclick, `icon ${cls}`, { 'aria-label': label, 'data-tip': label, ...props });
export const head = (title, sub, ...actions) => el('div.head', {}, el('div', {}, el('h1', {}, title), sub && el('p', {}, sub)), el('div.bar', {}, actions));

let menuNo = 0;
/** Less used actions behind one button. items: [{ icon, label, onclick | href, danger }], null = left out, '-' = line */
export function menu(label, items, cls = '', props = {}) {
  items = items.flat().filter(Boolean); if (!items.some((i) => i.label)) return null;
  const pop = el('div.menu', { popover: 'auto', id: `menu${++menuNo}`, role: 'menu' }), parts = () => [...pop.querySelectorAll('[role=menuitem]')];
  pop.append(...items.map((i) => (i === '-' ? el('hr') : i instanceof Node ? i : el(i.href ? 'a' : 'button', { type: i.href ? null : 'button', href: i.href, role: 'menuitem', class: i.danger ? 'danger' : '', onclick: async () => { pop.hidePopover(); try { await i.onclick?.(); } catch (e) { fail(e); } } }, icon(i.icon || 'circle'), i.label))));
  const b = el('button.btn', { type: 'button', class: cls, 'aria-haspopup': 'menu', 'aria-expanded': 'false', popovertarget: pop.id, ...props }, label);
  pop.addEventListener('toggle', (e) => { const open = e.newState === 'open'; b.setAttribute('aria-expanded', String(open)); if (!open) return; const r = b.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight; pop.style.left = `${Math.max(8, r.left + w < innerWidth - 8 ? r.left : r.right - w)}px`; pop.style.top = `${r.bottom + 6 + h > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`; parts()[0]?.focus(); });
  pop.addEventListener('keydown', (e) => { const l = parts(), n = l.indexOf(document.activeElement), to = { ArrowDown: l[(n + 1) % l.length], ArrowUp: l.at(n - 1), Home: l[0], End: l.at(-1) }[e.key]; if (to) { e.preventDefault(); to.focus(); } if (e.key === 'Tab') pop.hidePopover(); });
  return el('span', { style: 'display:inline-flex;min-width:0' }, b, pop);
}

// ---------- tooltips: [data-tip] everywhere, [data-rail-tip] only in the narrow menu ----------
let bubble;
const tipOf = (n) => n && (n.dataset.tip || (n.closest('.rail') && innerWidth > 900 ? n.dataset.railTip : null));
function showTip(n) {
  const t = tipOf(n); if (!t) return hideTip(); bubble ??= el('div.tooltip', { popover: 'manual', role: 'tooltip' }); if (!bubble.isConnected) document.body.append(bubble);
  if (bubble.matches(':popover-open')) bubble.hidePopover(); bubble.textContent = t; bubble.showPopover();
  const r = n.getBoundingClientRect(), w = bubble.offsetWidth, h = bubble.offsetHeight, side = !n.dataset.tip;
  bubble.style.left = `${side ? r.right + 8 : Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))}px`; bubble.style.top = `${side ? r.top + r.height / 2 - h / 2 : r.top - h - 8 > 4 ? r.top - h - 8 : r.bottom + 8}px`;
}
const hideTip = () => { if (bubble?.matches(':popover-open')) bubble.hidePopover(); };
const tipNode = (e) => e.target.closest?.('[data-tip],[data-rail-tip]');
document.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') { const n = tipNode(e); if (n) showTip(n); else hideTip(); } });
document.addEventListener('focusin', (e) => { const n = tipNode(e); if (n && n.matches(':focus-visible')) showTip(n); });
document.addEventListener('focusout', hideTip); document.addEventListener('scroll', hideTip, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
document.addEventListener('click', (e) => { const n = e.target.closest?.('.tip'); if (n) { e.preventDefault(); showTip(n); } else hideTip(); });
/** The "?" beside a word */
export const tip = (words) => el('button.tip', { type: 'button', 'data-tip': words, 'aria-label': `${L('Meaning', 'मतलब')}: ${words}` }, icon('circle-help', 15));
/** A label; with its explanation when it is a word from terms.js */
export const term = (label) => { const m = meaning(label); return m ? [label, tip(m)] : label; };

// ---------- dialogs ----------
export function modal(title, body, { wide, foot = [], view } = {}) {
  const close = () => { d.close(); }, id = `dlg${++menuNo}`, d = el('dialog', { class: wide ? 'wide' : '', 'aria-labelledby': id });
  d.append(el('div.in', {}, el('div.dialog-head', {}, el('h2', { id }, title), el('button.btn.icon', { type: 'button', 'aria-label': L('Close', 'बंद करें'), onclick: close }, icon('x'))), el('div.dialog-body', {}, body),
    el('div.bar.end.foot', {}, el('button.btn', { type: 'button', onclick: close }, foot.length && !view ? L('Cancel', 'रद्द करें') : L('Close', 'बंद करें')), foot)));
  d.addEventListener('close', () => { const t = $('#toast'); if (t && d.contains(t)) document.body.append(t); d.remove(); }); document.body.append(d); d.showModal();
  const first = d.querySelector('.dialog-body :is(input,select,textarea):not(:disabled)'); if (first) first.focus();
  return { d, close };
}
/** "Are you sure?" The button repeats the action, so nobody has to guess what "Yes" means. */
export function ask(title, body, yes, onYes, { danger, input, required = true } = {}) {
  const i = input && el('textarea', {}), b = el('div', {}, body && el('p', {}, body), input && box(input, i, { required })), f = b.querySelector('.f');
  const m = modal(title, b, { foot: [btn(yes, async () => { if (input && required && !i.value.trim()) { fieldError(f, L('Please write something here.', 'यहाँ कुछ लिखना ज़रूरी है।')); return i.focus(); } await onYes(i?.value.trim()); m.close(); }, danger ? 'danger' : 'main')] });
  i?.addEventListener('input', () => clearError(f));
  return m;
}

// ---------- tables ----------
/**
 * columns: [{ t: title, v: row => value/Node, r: right }]. On a phone every row becomes a card with the titles beside the values.
 * empty: text, or a node made with empty()
 */
export function table(cols, rows, { empty: none = L('Nothing here yet.', 'अभी कुछ नहीं है।'), off, stack = true } = {}) {
  if (!rows.length) return none instanceof Node ? none : empty(none);
  return el('div.table', { class: stack ? 'stack' : '' }, el('table', {}, el('thead', {}, el('tr', {}, cols.map((c) => el('th', { scope: 'col', class: c.r ? 'r' : '' }, c.t ? term(c.t) : el('span.sr-only', {}, L('Actions', 'काम')))))),
    el('tbody', {}, rows.map((r, n) => el('tr', { class: off?.(r) ? 'off' : '' }, cols.map((c) => { const v = c.v(r, n); return el('td', { class: c.r ? 'r num' : '', 'data-label': c.label ?? (typeof c.t === 'string' ? c.t : '') }, v ?? ''); }))))));
}
export function pager(r, go) {
  if (!r.total) return ''; const last = Math.max(1, Math.ceil(r.total / r.limit)), from = (r.page - 1) * r.limit + 1, to = Math.min(r.total, r.page * r.limit);
  return el('nav.pager', { 'aria-label': L('Pages', 'पेज') }, el('span.dim.num', {}, L(`Showing ${from}–${to} of ${r.total}`, `${r.total} में से ${from}–${to}`)), last > 1 && el('div.bar', {}, btn(ic('chevron-left', L('Previous', 'पिछला')), () => go(r.page - 1), 'small', { disabled: r.page <= 1 }), btn([L('Next', 'अगला'), icon('chevron-right')], () => go(r.page + 1), 'small', { disabled: r.page >= last })));
}
export const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
/** Round letters + name, with a quiet second line */
export const person = (name, second, href) => el('div.person', {}, el('span.avatar', { 'aria-hidden': 'true' }, initials(name)), el('div', {}, href ? el('a', { href }, name) : el('b', {}, name), second && el('small', {}, second)));
/** One important number. href makes it open the list behind it. */
export const stat = (label, value, small, href) => el(href ? 'a.stat' : 'div.stat', { href }, el('span', {}, label), el('b.num', {}, value), small && el('small', {}, small));
/** rows: [[label, value]] */
export const facts = (rows) => el('div.dl', {}, rows.filter(Boolean).map(([k, v]) => el('div', {}, el('span', {}, term(k)), el('b', {}, v ?? '–'))));

// ---------- fields ----------
/** Always DD/MM/YYYY, whatever language the browser has. .iso = YYYY-MM-DD, null when empty */
export function dateInput(iso, onset, props = {}) {
  const i = el('input', { type: 'text', inputmode: 'numeric', maxlength: '10', placeholder: 'DD/MM/YYYY', autocomplete: 'off', value: dmy(iso), ...props });
  const val = () => { const t = i.value.trim(), m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); return !t ? null : m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : t; };
  Object.defineProperty(i, 'iso', { get: val });
  i.addEventListener('input', (e) => { if (e.inputType?.startsWith('insert') && /^\d{2}$|^\d{2}\/\d{2}$/.test(i.value)) i.value += '/'; onset?.(val()); });
  return i;
}
/** Password with a button to see what was typed. Returns { node, input } */
export function passwordInput(props = {}) {
  const input = el('input', { type: 'password', ...props }), b = el('button.btn.icon', { type: 'button', 'aria-label': L('Show password', 'पासवर्ड दिखाएँ'), 'aria-pressed': 'false', onclick: () => { const on = input.type === 'password'; input.type = on ? 'text' : 'password'; b.setAttribute('aria-pressed', String(on)); b.replaceChildren(icon(on ? 'eye-off' : 'eye')); } }, icon('eye'));
  return { input, node: el('span.pw', {}, input, b) };
}
export const opt = (list, value, first = L('Select', 'चुनें')) => [first !== null && el('option', { value: '' }, first), list.map((o) => el('option', { value: String(o.id ?? o.value), selected: String(o.id ?? o.value) === String(value ?? '') }, o.label ?? nm(o)))];
export const select = (list, value, props = {}, first) => el('select', props, opt(list, value, first));
export const star = () => el('b.req', { 'aria-hidden': 'true' }, ' *');
export const box = (label, input, { required, optional, help, cls = '' } = {}) => {
  const words = term(label), field = input?.matches?.('input,select,textarea') ? input : input?.querySelector?.('input,select,textarea');
  if (field) { if (Array.isArray(words) && !field.hasAttribute('aria-label')) field.setAttribute('aria-label', label); if (required) field.setAttribute('aria-required', 'true'); }
  return el('label.f', { class: cls }, el('span', {}, words, required && star(), optional && el('span.optional', {}, ` ${L('(optional)', '(वैकल्पिक)')}`)), input, help && el('small.help', {}, help));
};
export const check = (label, checked, onchange, props = {}) => { const i = el('input', { type: 'checkbox', checked: !!checked, ...props, onchange: (e) => onchange?.(e.target.checked, e) }); const n = el('label.check', {}, i, label); n.input = i; return n; };

let msgNo = 0;
/** Message under a field. f = the .f around it */
export function fieldError(f, msg) {
  clearError(f); f.classList.add('bad'); const m = el('small.msg', { id: `msg${++msgNo}` }, icon('triangle-alert', 15), el('span', {}, plainError(msg))); f.append(m);
  const i = f.querySelector('input,select,textarea'); if (i) { i.setAttribute('aria-invalid', 'true'); i.setAttribute('aria-describedby', m.id); } return true;
}
export function clearError(f) { f.classList.remove('bad'); f.querySelectorAll('.msg').forEach((n) => n.remove()); const i = f.querySelector('[aria-invalid]'); if (i) { i.removeAttribute('aria-invalid'); i.removeAttribute('aria-describedby'); } }
/** Short technical answers of the server in everyday words; everything else stays as it is */
export function plainError(m) {
  const t = String(m ?? ''); if (/^required$|expected .*received (undefined|null)|^Too small: expected string to have >=1 /i.test(t)) return L('Please fill this in.', 'इसे भरना ज़रूरी है।');
  const few = t.match(/^Too small: expected string to have >=(\d+)/), many = t.match(/^Too big: expected string to have <=(\d+)/);
  if (few) return L(`Write at least ${few[1]} letters or numbers.`, `कम से कम ${few[1]} अक्षर या अंक लिखें।`); if (many) return L(`Write at most ${many[1]} letters or numbers.`, `अधिकतम ${many[1]} अक्षर या अंक लिखें।`);
  if (/^Invalid email/i.test(t)) return L('Write a full email address, like name@example.com.', 'पूरा ईमेल पता लिखें, जैसे name@example.com।'); if (/^Invalid (input|string|option)/i.test(t)) return L('This value does not look right. Please check it.', 'यह जानकारी सही नहीं लग रही। कृपया जाँचें।');
  return t;
}
/** Quick check when somebody leaves a field. null = fine */
export function quickCheck(kind, value) {
  const t = String(value ?? '').trim(); if (!t) return null;
  const digits = { mobile: 10, aadhaar: 12, pincode: 6 }[kind];
  if (digits && !(new RegExp(`^\\d{${digits}}$`)).test(t)) return L(`This needs ${digits} digits. You have typed ${t.replace(/\D/g, '').length}.`, `इसमें ${digits} अंक चाहिए। अभी ${t.replace(/\D/g, '').length} लिखे हैं।`);
  if (kind === 'email' && !/^\S+@\S+\.\S+$/.test(t)) return plainError('Invalid email');
  if (kind === 'date' && (() => { const d = new Date(`${t}T00:00:00Z`); return !/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t; })()) return L('Write the date as day/month/year, like 05/04/2026.', 'तारीख दिन/माह/वर्ष में लिखें, जैसे 05/04/2026।');
  return null;
}

/**
 * Small form. fields: [{ k, label, type, req, options, help, cls }]
 * type: text (default) number date mobile textarea select check checks password
 * read() -> values; blank -> null. showErrors(e) puts the server's messages beside the fields.
 */
export function form(fields, v = {}) {
  const at = {}, node = el('div.grid', {}), some = fields.some((f) => f.req);
  if (some) node.append(el('small.wide.dim', {}, star(), ' ', L('means it must be filled. Everything else is optional.', 'वाले खाने भरना ज़रूरी है। बाकी वैकल्पिक हैं।')));
  for (const f of fields) {
    let i, shown;
    if (f.type === 'check') { const c = check(f.label, v[f.k] ?? f.def, null, { disabled: !!f.disabled }); at[f.k] = { f, get: () => c.input.checked, node: c }; node.append(el('div.f', { class: f.cls || '' }, el('span', { 'aria-hidden': 'true' }, '\u00a0'), c, f.help && el('small.help', {}, f.help))); continue; }
    if (f.type === 'checks') { const have = new Set(v[f.k] || []), cs = f.options.map((o) => ({ o, c: check(nm(o) || o.label, have.has(o.id)) })); const w = el('div.f', { class: f.cls || 'wide', role: 'group', 'aria-label': f.label }, el('span', {}, f.label, f.req && star()), el('div.checks', {}, cs.map((x) => x.c)), f.help && el('small.help', {}, f.help)); at[f.k] = { f, get: () => cs.filter((x) => x.c.input.checked).map((x) => x.o.id), node: w }; w.addEventListener('change', () => clearError(w)); node.append(w); continue; }
    if (f.type === 'select') i = select(f.options, v[f.k] ?? f.def, {}, f.first); else if (f.type === 'textarea') i = el('textarea', {}, v[f.k] ?? ''); else if (f.type === 'date') i = dateInput(v[f.k] ?? f.def);
    else if (f.type === 'password') { const p = passwordInput({ autocomplete: f.k === 'old_password' ? 'current-password' : 'new-password' }); i = p.input; shown = p.node; }
    else i = el('input', { type: f.type === 'number' ? 'number' : 'text', step: f.type === 'number' ? 'any' : null, inputmode: f.type === 'mobile' ? 'numeric' : null, maxlength: f.type === 'mobile' ? '10' : null, placeholder: f.placeholder || (f.type === 'mobile' ? L('10 digits', '10 अंक') : null), autocomplete: 'off', value: String(v[f.k] ?? f.def ?? '') });
    if (f.disabled) i.disabled = true;
    const w = box(f.label, shown || i, { required: f.req, help: f.help, cls: f.cls }), a = { f, i, node: w, get: () => { if (f.type === 'date') return i.iso; const x = f.type === 'password' ? i.value : i.value.trim(); if (x === '') return null; return f.type === 'number' || f.num ? Number(x) : x; } }; at[f.k] = a; node.append(w);
    i.addEventListener('input', () => clearError(w)); i.addEventListener('change', () => { const m = quickCheck(f.type || (f.k === 'email' ? 'email' : ''), a.get()); if (m) fieldError(w, m); });
  }
  const mark = (k, msg) => { const w = at[k]?.node; return w ? fieldError(w, msg) : false; };
  return { node, at, input: (k) => at[k].i,
    read() { const out = {}; let first = null; for (const [k, a] of Object.entries(at)) { if (a.node.classList) clearError(a.node); out[k] = a.get(); const m = a.f.req && (out[k] === null || out[k]?.length === 0) ? L('Please fill this in.', 'इसे भरना ज़रूरी है।') : a.i && quickCheck(a.f.type, out[k]); if (m) { mark(k, m); first ??= a.i || a.node.querySelector('input'); } } if (first) { first.focus(); throw new ApiError(0, { message: L('Please correct the marked fields.', 'निशान वाले खाने सुधारें।') }); } return out; },
    showErrors(e) { if (Array.isArray(e.details)) for (const d of e.details) mark(String(d.field).split('.').pop(), d.message); throw e; } };
}
/** Form in a dialog. save(values) does the work; closes when it is done. */
export function formModal(title, fields, values, saveLabel, save, { intro, wide } = {}) {
  const f = form(fields, values), m = modal(title, el('div', {}, intro && el('p', { style: 'color:var(--text-2)' }, intro), f.node), { wide, foot: [btn(saveLabel, async () => { const v = f.read(); try { await save(v); } catch (e) { f.showErrors(e); } m.close(); }, 'main')] });
  f.node.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); m.d.querySelector('.foot .main').click(); } });
  return { ...m, form: f };
}
/** Only what changed; for PUT */
export const changed = (now, old) => Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(old[k] ?? null)));

export async function printView(path, title, method = 'GET', body) {
  const html = await text(method, path, body), f = el('iframe', { title, sandbox: 'allow-same-origin allow-modals' }); f.srcdoc = html;
  modal(title, f, { wide: true, view: true, foot: [btn(ic('printer', L('Print', 'प्रिंट करें')), () => { f.contentWindow.focus(); f.contentWindow.print(); }, 'main')] });
}
/** Login name + one-time password. It is not stored anywhere else, so it must be noted now. */
export function secret(title, list) {
  modal(title, el('div', {}, note('warn', L('Write this down or copy it now. It will not be shown again. The person chooses a new password at the first login.', 'इसे अभी लिख लें या कॉपी करें। यह दोबारा नहीं दिखेगा। पहली बार लॉगिन पर व्यक्ति नया पासवर्ड चुनेगा।')),
    table([{ t: L('Name', 'नाम'), v: (r) => r.name }, { t: L('Username', 'यूज़रनेम'), v: (r) => el('b', {}, r.username) }, { t: L('Password', 'पासवर्ड'), v: (r) => el('b', {}, r.password) }], list)),
  { view: true, foot: [btn(ic('copy', L('Copy', 'कॉपी करें')), async () => { await navigator.clipboard.writeText(list.map((r) => `${r.name}\t${r.username}\t${r.password}`).join('\n')); toast(L('Copied', 'कॉपी हो गया')); }, 'main')] });
}
export function tabs(list) {
  const body = el('div.sheet', { role: 'tabpanel' }), bar = el('div.tabs', { role: 'tablist' }), show = async (n) => { [...bar.children].forEach((b, i) => { b.setAttribute('aria-selected', String(i === n)); b.tabIndex = i === n ? 0 : -1; }); body.replaceChildren(skeleton()); try { const c = await list[n].show(() => show(n)); if (bar.children[n].getAttribute('aria-selected') === 'true') body.replaceChildren(c); } catch (e) { body.replaceChildren(note('bad', e.message)); if (!(e instanceof ApiError)) console.error(e); } };
  list.forEach((t, n) => bar.append(el('button', { type: 'button', role: 'tab', onclick: () => show(n), onkeydown: (e) => { const to = { ArrowRight: n + 1, ArrowLeft: n - 1 }[e.key], b = bar.children[(to + list.length) % list.length]; if (to !== undefined) { b.focus(); b.click(); } } }, t.t))); show(0); return el('div', {}, bar, body);
}
export const debounce = (fn, ms = 350) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

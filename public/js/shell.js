/** The frame around every screen: menu, top bar, breadcrumbs, search, language and light / dark */
import { state, el, L, nm, lang, logout, currentSchool } from './core.js';
import { btn, icon, ic, iconBtn, select, menu, fail, initials } from './ui.js';
import { openSearch } from './help.js';

const keep = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } } };

// ---------- light / dark, language ----------
const dark = () => document.documentElement.dataset.theme === 'dark';
export function startTheme() { const saved = keep.get('crufus.theme'); document.documentElement.dataset.theme = (saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light'; }
const flipTheme = () => { document.documentElement.dataset.theme = dark() ? 'light' : 'dark'; keep.set('crufus.theme', document.documentElement.dataset.theme); };
const themeLabel = () => (dark() ? ic('sun', L('Light colours', 'हल्के रंग')) : ic('moon', L('Dark colours', 'गहरे रंग')));
export const themeButton = () => { const b = btn(themeLabel(), () => { flipTheme(); b.replaceChildren(...themeLabel()); }, 'small plain'); return b; };
const otherLang = () => (lang.now === 'hi' ? 'English' : 'हिंदी'), flipLang = () => lang.set(lang.now === 'hi' ? 'en' : 'hi');
export const langButton = () => btn(ic('languages', el('span', { lang: lang.now === 'hi' ? 'en' : 'hi' }, otherLang())), flipLang, 'small plain lang');

/**
 * routes: rows of the menu this person may see; groups: { key: () => title }; describe(row) -> one line.
 * Returns { node, main, mark(path, crumbs) }
 */
let stopOld = null;
export function frame({ routes, groups, describe, brand, credit, openSchool, backToAll, changeYear }) {
  stopOld?.abort(); const life = stopOld = new AbortController(), on = (t, f) => document.addEventListener(t, f, { signal: life.signal });
  const m = state.me, inSchool = !!m.school, name = inSchool ? L(m.school.name, m.school.name_hi) : L('All schools', 'सभी स्कूल'), search = () => openSearch(routes, describe);
  const closed = new Set(JSON.parse(keep.get('crufus.menu') || 'null') || ['setup', 'staff']);
  const sections = Object.keys(groups).map((g) => {
    const rows = routes.filter((r) => r[1] === g); if (!rows.length) return null; const title = groups[g]();
    const list = el('div.nav-list', { id: `nav-${g}`, hidden: !!title && closed.has(g) && routes.length > 8 }, rows.map((r) => el('a', { href: `#/${r[0]}`, 'data-p': r[0], 'data-rail-tip': r[2](), onclick: () => shut() }, icon(r[5]), el('span', {}, r[2]()))));
    const h = title && el('button.nav-head', { type: 'button', 'aria-expanded': String(!list.hidden), 'aria-controls': list.id, onclick: () => { list.hidden = !list.hidden; h.setAttribute('aria-expanded', String(!list.hidden)); if (list.hidden) closed.add(g); else closed.delete(g); keep.set('crufus.menu', JSON.stringify([...closed])); } }, el('span', {}, title), icon('chevron-down', 15));
    return el('div.nav-group', {}, h, list);
  });
  const node = el('div.frame', { class: keep.get('crufus.rail') === '1' ? 'rail' : '' }), railLabel = () => (node.classList.contains('rail') ? L('Widen menu', 'मेनू चौड़ा करें') : L('Narrow menu', 'मेनू छोटा करें'));
  const rail = el('button.btn.small.rail-btn', { type: 'button', 'aria-label': railLabel(), 'data-rail-tip': railLabel(), onclick: () => { const r = node.classList.toggle('rail'); keep.set('crufus.rail', r ? '1' : '0'); rail.setAttribute('aria-label', railLabel()); rail.dataset.railTip = railLabel(); } }, icon('panel-left'), el('span', {}, L('Narrow menu', 'मेनू छोटा करें')));
  const side = el('aside.side', { id: 'side' },
    el('div.brand', {}, el('span.mark', { 'aria-hidden': 'true' }, inSchool ? m.school.code.slice(0, 3) : initials(brand)), el('div.grow', {}, el('b', {}, name), el('small', {}, inSchool ? `${L('Code', 'कोड')} ${m.school.code}` : brand)), iconBtn('x', L('Close menu', 'मेनू बंद करें'), () => shut(), 'close-nav')),
    el('div.side-tools', {}, el('button.find-btn', { type: 'button', 'data-rail-tip': L('Search', 'खोजें'), 'aria-label': L('Search pages and students', 'पेज और विद्यार्थी खोजें'), onclick: () => { shut(); search(); } }, icon('search'), el('span', {}, L('Search', 'खोजें')), el('kbd', {}, 'Ctrl K')),
      inSchool && m.can_see_institutes && el('button.find-btn', { type: 'button', style: 'background:none', 'data-rail-tip': L('Back to all schools', 'सभी स्कूलों पर वापस'), onclick: () => backToAll().catch(fail) }, icon('arrow-left'), el('span', {}, L('Back to all schools', 'सभी स्कूलों पर वापस')))),
    el('nav', { 'aria-label': L('Main menu', 'मुख्य मेनू') }, sections), el('div.side-foot', {}, rail));
  const menuBtn = el('button.btn.icon.menu-btn', { type: 'button', 'aria-label': L('Open menu', 'मेनू खोलें'), 'aria-controls': 'side', 'aria-expanded': 'false', onclick: () => { side.classList.add('open'); menuBtn.setAttribute('aria-expanded', 'true'); side.querySelector('.close-nav').focus(); } }, icon('menu', 20));
  function shut() { if (!side.classList.contains('open')) return; side.classList.remove('open'); menuBtn.setAttribute('aria-expanded', 'false'); }
  const crumbs = el('ol');
  const top = el('header.top', {}, menuBtn, el('nav.crumbs', { 'aria-label': L('You are here', 'आप यहाँ हैं') }, crumbs),
    inSchool && !m.can_see_institutes && m.schools.length > 1 && select(m.schools.map((s) => ({ id: s.id, label: s.name })), m.school.id, { 'aria-label': L('School', 'स्कूल'), onchange: (e) => openSchool(Number(e.target.value)).catch(fail) }, null),
    inSchool && m.sessions.length > 0 && el('label.year', {}, el('span', {}, L('Academic year', 'शैक्षणिक सत्र')), select(m.sessions.map((s) => ({ id: s.id, label: `${s.name}${s.is_current && innerWidth > 680 ? L(' (current)', ' (चालू)') : ''}${s.status === 'locked' ? L(' (locked)', ' (बंद)') : ''}` })), state.sessionId, { 'aria-label': L('Academic year', 'शैक्षणिक सत्र'), onchange: (e) => changeYear(Number(e.target.value)) }, null)),
    langButton(),
    menu([el('span.avatar', { 'aria-hidden': 'true' }, initials(m.user.full_name)), el('span.who', {}, m.user.full_name), icon('chevron-down', 15)], [
      el('div.menu-info', {}, el('b', {}, m.user.full_name), el('small', {}, m.roles.map(nm).join(', ') || m.user.username)), '-', { icon: 'key-round', label: L('Change password', 'पासवर्ड बदलें'), href: '#/password' }, { icon: 'languages', label: otherLang(), onclick: flipLang }, { icon: 'moon', label: L('Light / dark colours', 'हल्के / गहरे रंग'), onclick: flipTheme }, '-', { icon: 'log-out', label: L('Log out', 'लॉग आउट'), onclick: logout }], 'user-btn', { 'aria-label': L('My account', 'मेरा खाता') }));
  const main = el('main.page', { id: 'main', tabindex: '-1' });
  on('click', (e) => { if (!side.contains(e.target) && !menuBtn.contains(e.target)) shut(); });
  on('keydown', (e) => { if (e.key === 'Escape') shut(); if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && currentSchool() === (m.school?.id ?? null) && !document.querySelector('dialog[open]')) { e.preventDefault(); search(); } });
  node.append(side, el('div.work', {}, top, inSchool && m.session?.status === 'locked' && el('div.strip', { role: 'status' }, icon('lock'), L('This academic year is locked. You can look at everything but not change it.', 'यह सत्र बंद है। सब देख सकते हैं, बदल नहीं सकते।')), main, credit()));
  return { node: [el('a.skip', { href: '#main', onclick: (e) => { e.preventDefault(); main.focus(); } }, L('Skip to the page', 'सीधे पेज पर जाएँ')), node], main, search,
    /** trail: [[label, href | null]] */
    mark(path, trail) {
      side.querySelectorAll('nav a').forEach((a) => { const yes = a.dataset.p === path; a.classList.toggle('on', yes); if (yes) { a.setAttribute('aria-current', 'page'); const l = a.parentElement; if (l.hidden) { l.hidden = false; l.previousElementSibling?.setAttribute('aria-expanded', 'true'); } a.scrollIntoView({ block: 'nearest' }); } else a.removeAttribute('aria-current'); });
      crumbs.replaceChildren(...trail.map(([label, href, kind], n) => el('li', { class: kind || (href && n === trail.findLastIndex((t) => t[1]) ? 'back' : '') }, (n > 0 || trail.length > 1) && icon('chevron-right', 14), href ? el('a', { href }, label) : el('span', { 'aria-current': n === trail.length - 1 ? 'page' : null }, label))));
    } };
}

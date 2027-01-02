import { guide, taskSearch } from './help.js';
import { srTc } from './srTc.js';
/** Start, login, menu and routes of the panel */
import { state, api, get, el, L, nm, can, lang, loggedIn, setAuth, currentSchool, logout, dmy, ApiError, enterSchool } from './core.js';
import { btn, form, note, head, link, stamp, select, toast, fail } from './ui.js';
import * as inst from './institutes.js';
import * as sys from './system.js';
import * as people from './people.js';
import { settingsPage } from './settings.js';
import { mastersPage, masterItems } from './masters.js';
import { formBuilder } from './formBuilder.js';
import * as st from './students.js';
import { admission } from './admission.js';
import { enquiries, enquiry } from './enquiries.js';
import { importPage } from './studentImport.js';
import { duplicates } from './duplicates.js';
import { admissionFees, receipts } from './fees.js';
import { statusRules } from './statusRules.js';
import { documentRules } from './documentRules.js';

const app = document.getElementById('app'); document.documentElement.lang = lang.now;
const langBtn = () => btn(lang.now === 'hi' ? 'English' : 'हिंदी', () => lang.set(lang.now === 'hi' ? 'en' : 'hi'), 'small plain');

// path, menu group, label, who may see it, screen
const group = () => state.me.can_see_institutes, cru = () => state.me.user.is_platform_admin;
import { records, allowed } from './records.js'
const ROUTES = [
  ['registers', 'books', () => L('Registers & distribution','रजिस्टर और वितरण'), () => allowed('registers.view'), () => records()],
  ['reports', 'books', () => L('Register reports','रजिस्टर रिपोर्ट'), () => allowed('registers.view'), () => records(true)],
  ['institutes', 'g', () => L('All institutes', 'सभी संस्थान'), group, inst.institutes],
  ['admins', 'g', () => L('Manage admins', 'एडमिन प्रबंधन'), group, inst.manageAdmins],
  ['clients', 'g', () => (cru() ? L('Clients', 'क्लाइंट') : L('My group', 'मेरा समूह')), group, inst.clients],
  ['clients/:id/settings', '', null, group, (id) => settingsPage(Number(id))],
  ['clients/:id/masters', '', null, group, (id) => mastersPage(Number(id))],
  ['clients/:id/masters/:type', '', null, group, (id, type) => masterItems(type, Number(id))],
  ['clients/:id/activity', '', null, group, (id) => inst.groupActivity(id)],
  ['home', 'start', () => L('Home', 'होम'), () => true, home],
  ['enquiries', 'start', () => L('Enquiries', 'पूछताछ'), () => can('students.view'), enquiries],
  ['enquiries/:id', '', null, () => can('students.view'), enquiry],
  ['quick', 'start', () => L('Quick admission', 'त्वरित प्रवेश'), () => can('students.add'), () => admission(null, { quick: true })],
  ['admission', 'start', () => L('Full admission form', 'पूरा प्रवेश फ़ॉर्म'), () => can('students.add'), () => admission()],
  ['admission/:id', '', null, () => can('students.edit'), (id) => admission(id)],
  ['students', 's1', () => L('Find & verify students', 'विद्यार्थी खोजें और जाँचें'), () => can('students.view'), st.list],
  ['students/:id', '', null, () => can('students.view'), st.detail],
  ['duplicates', 's1', () => L('Check duplicate admissions', 'दोबारा दर्ज प्रवेश जाँचें'), () => can('duplicates.approve') || can('duplicates.view') || can('students.add'), duplicates],
  ['sr-tc', 's1', () => L('Student register & TC', 'छात्र रजिस्टर और TC'), () => can('sr_tc.view'), srTc],
  ['receipts', 's1', () => L('Fee receipts', 'शुल्क रसीदें'), () => state.me.permissions['fees.view'] === 'all' && !state.me.student, receipts],
  ['import', 's1', () => L('Add students from Excel', 'Excel से छात्र जोड़ें'), () => can('bulk_import.import'), importPage],
  ['masters', 's2', () => L('School lists', 'स्कूल की सूचियाँ'), () => can('masters.view'), () => mastersPage()],
  ['masters/:type', '', null, () => can('masters.view'), (t) => masterItems(t)],
  ['forms', 's2', () => L('Admission form setup', 'प्रवेश फ़ॉर्म बनाएँ'), () => can('forms.view'), formBuilder],
  ['documents', 's2', () => L('Document rules', 'दस्तावेज़ के नियम'), () => can('masters.view'), documentRules],
  ['admission-fees', 's2', () => L('Admission fee', 'प्रवेश शुल्क'), () => can('fees.edit'), admissionFees],
  ['student-rights', 's2', () => L('Student login access', 'छात्र लॉगिन के अधिकार'), () => can('settings.view'), statusRules],
  ['numbers', 's2', () => L('Automatic numbering', 'अपने आप नंबर देना'), () => can('settings.view'), sys.numbers],
  ['users', 's3', () => L('Staff logins', 'कर्मचारी लॉगिन'), () => can('users.view'), people.users],
  ['users/:id', '', null, () => can('users.view'), people.user],
  ['roles', 's3', () => L('Staff permissions', 'कर्मचारियों के अधिकार'), () => can('roles.view'), people.roles],
  ['roles/:id', '', null, () => can('roles.view'), people.role],
  ['activity', 's3', () => L('Who changed what', 'किसने क्या बदला'), () => can('activity_log.view'), sys.activity],
  ['school', 's4', () => L('School profile', 'स्कूल प्रोफ़ाइल'), () => can('school_profile.view'), sys.school],
  ['sessions', 's4', () => L('Academic years', 'शैक्षणिक सत्र'), () => can('sessions.view'), sys.sessions],
  ['settings', 's4', () => L('School rules', 'स्कूल के नियम'), () => can('settings.view'), () => settingsPage()],
  ['password', '', null, () => true, () => passwordPage(false)],
];
const GROUPS = {
  books: () => L('Registers & reports','रजिस्टर और रिपोर्ट'),
  g: () => L('Institutes', 'संस्थान'),
  start: () => L('New admissions', 'नए प्रवेश'),
  s1: () => L('Student records & fees', 'छात्र रिकॉर्ड और शुल्क'),
  s2: () => L('Forms, fees & lists', 'फ़ॉर्म, शुल्क और सूचियाँ'),
  s3: () => L('Logins & permissions', 'लॉगिन और अधिकार'),
  s4: () => L('School & academic years', 'स्कूल और सत्र')
};

function descriptions() {
  return {
    registers: L('Record diary, marksheet and TC collection or build a register','डायरी, अंकपत्र और टीसी वितरण दर्ज करें या रजिस्टर बनाएँ'),
    reports: L('Count entries and check recipients by date','तारीख से गिनती और प्राप्तकर्ता देखें'),
    'sr-tc': L('Find an SR number, issue a transfer certificate or print a copy', 'SR नंबर खोजें, स्थानांतरण प्रमाण पत्र जारी करें या प्रिंट करें'),
     enquiries: L('Write down who asked, follow up', 'किसने पूछा, लिखें और फ़ॉलो-अप करें'), quick: L('Enter basic details now and finish the form later', 'अभी थोड़ी जानकारी भरें और फ़ॉर्म बाद में पूरा करें'), duplicates: L('Same Aadhaar or student: allow or refuse', 'वही आधार या विद्यार्थी: अनुमति दें या मना करें'), receipts: L("Day's collection, print, cancel", 'दिन की वसूली, प्रिंट, रद्द'), 'student-rights': L('After TC, suspension, passing out', 'TC, निलंबन या उत्तीर्ण होने के बाद'), documents: L('Smallest and biggest size', 'न्यूनतम और अधिकतम साइज़'), 'admission-fees': L('Amount for each class', 'हर कक्षा की राशि'), admission: L('Start here when all documents are ready', 'सभी कागज़ तैयार हैं तो यहाँ से शुरू करें'), students: L('Search, verify, print', 'खोजें, सत्यापित करें, प्रिंट करें'), import: L('From Excel, with SR and old dues', 'Excel से, SR और पुराने बकाया सहित'),
    masters: L('Class, section, subject and all lists', 'कक्षा, सेक्शन, विषय और सभी सूचियाँ'), forms: L('Add, hide or require fields', 'फ़ील्ड जोड़ें, छुपाएँ या ज़रूरी करें'), numbers: L('SR, TC and Student ID', 'SR, TC और छात्र आईडी'), users: L('Create logins, block, reset password', 'लॉगिन बनाएँ, ब्लॉक, पासवर्ड रीसेट'), roles: L('Who may do what', 'कौन क्या कर सकता है'), activity: L('Who changed what and when', 'किसने, क्या, कब बदला'), school: L('Name, address, modules on/off', 'नाम, पता, मॉड्यूल चालू/बंद'), sessions: L('Academic years', 'शैक्षणिक सत्र'), settings: L('Preview, publish, restore', 'पहले देखें, लागू करें, वापस लाएँ') };
}

function home() {
  const m = state.me, about = descriptions();
  const ready = ROUTES.filter(r => r[1] && r[1] !== 'g' && r[0] !== 'home' && r[3]());
  const wait = el('div');
  if (can('students.view') && state.sessionId) Promise.all([get('/students?status=pending&limit=1'), get('/students?status=incomplete&limit=1')]).then(([p, i]) => { if (i.total) wait.append(note('', L(`${i.total} quick admissions still need the full form. `, `${i.total} त्वरित प्रवेश में पूरा फ़ॉर्म बाकी है। `), el('a', { href: '#/students?status=incomplete' }, L('Fill them', 'भरें')))); const r = { total: p.total - i.total }; if (r.total > 0) wait.append(note('warn', L(`${r.total} admissions are waiting for verification. `, `${r.total} प्रवेश सत्यापन के इंतज़ार में हैं। `), el('a', { href: '#/students?status=pending' }, L('See them', 'देखें')))); }).catch(() => {});
  if (can('duplicates.approve')) get('/duplicate-requests?status=pending&limit=1').then((r) => { if (r.total) wait.append(note('warn', L(`${r.total} duplicate forms wait for your permission. `, `${r.total} डुप्लीकेट फ़ॉर्म आपकी अनुमति के इंतज़ार में हैं। `), el('a', { href: '#/duplicates' }, L('See them', 'देखें')))); }).catch(() => {});
  if (m.student) return el('div', {}, head(m.student.name_en, m.student.student_code), note(m.student.status_code === 'active' ? 'good' : 'bad', m.student.status_code === 'active' ? L('Your admission is active.', 'आपका प्रवेश सक्रिय है।') : `${L('Your record is closed', 'आपका रिकॉर्ड बंद है')}: ${m.student.status_reason || m.student.status_code}`), m.student.status_message && note('', m.student.status_message));
  return el('div', {}, head(L(`Welcome, ${m.user.full_name}`, `नमस्ते, ${m.user.full_name}`), m.roles.map(nm).join(', ')), wait,
    !m.session && note('bad', L('No session is current. Add a session first. ', 'कोई सत्र चालू नहीं है। पहले सत्र जोड़ें। '), can('sessions.view') && el('a', { href: '#/sessions' }, L('Open sessions', 'सत्र खोलें'))),
    ready.length ? dashboard(ready, about) : note('', L('No screen is open for your role yet. Ask the School Admin.', 'आपके रोल के लिए अभी कोई स्क्रीन नहीं खुली है। स्कूल एडमिन से कहें।')));
}

function dashboard(ready, about) {
  const cards = el('div.task-list');
  const search = taskSearch(ready, r => about[r[0]], matches => {
    cards.replaceChildren();
    for (const group of Object.keys(GROUPS)) {
      const list = matches.filter(r => r[1] === group);
      if (!list.length) continue;
      cards.append(el('section.task-group', {}, el('h2', {}, GROUPS[group]()),
        el('div.links', {}, list.map(r => el('a', {href:'#/'+r[0]},
          r[2](), el('small', {}, about[r[0]]))))));
    }
  });
  return el('div', {}, el('div.task-start', {}, el('h2', {}, L('What would you like to do?', 'आप क्या करना चाहते हैं?')), search), cards);
}

// ---------- login ----------
const BRAND = 'KC Group';
const credit = () => el('footer.credit', {}, 'Powered by CRUFUS');
const cover = () => el('div.cover', {}, el('div.label', {}, el('b', {}, BRAND), el('span', {}, L('School ERP', 'स्कूल ईआरपी')), el('p', {}, L('Students', 'विद्यार्थी')), el('p', {}, L('Staff', 'कर्मचारी')), el('p', {}, L('Records', 'अभिलेख'))));
function appearance() {
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'btn small appearance';
  function renderTheme(dark) {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    toggle.textContent = dark ? L('Light', 'लाइट') : L('Dark', 'डार्क');
  }
  let initial = matchMedia('(prefers-color-scheme: dark)').matches;
  try {
    const saved = localStorage.getItem('crufus.theme');
    if (saved) initial = saved === 'dark';
  } catch {}
  renderTheme(initial);
  toggle.onclick = () => {
    renderTheme(document.documentElement.dataset.theme !== 'dark');
    try { localStorage.setItem('crufus.theme', document.documentElement.dataset.theme); } catch {}
  };
  return toggle;
}
function loginPage() {
  const user = el('input', { id: 'u', name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none' }), pw = el('input', { id: 'p', name: 'password', type: 'password', autocomplete: 'current-password', required: true }), msg = el('div', { role: 'alert' }), go = el('button.btn.main', { type: 'submit' }, L('Login', 'लॉगिन करें'));
  const f = el('form', { onsubmit: async (e) => { e.preventDefault(); go.disabled = true; msg.replaceChildren(); try { const r = await api('POST', '/auth/login', { username: user.value.trim(), password: pw.value }); setAuth(r, r.school?.id); location.hash = r.landing === 'institutes' ? '#/institutes' : '#/home'; await boot(); } catch (x) { msg.replaceChildren(note('bad', x.message)); go.disabled = false; pw.select(); } } },
    el('div.bar', {}, el('h1.grow', {}, L('Login', 'लॉगिन')), langBtn()), el('p.dim', {}, L('Use the login details given by your school.', 'स्कूल से मिला यूज़रनेम और पासवर्ड भरें।')), el('p.dim', {}, L('Use the login details given by your school.', 'स्कूल से मिली लॉगिन जानकारी भरें।')), msg, el('label.f', {}, el('span', {}, L('Username or mobile number', 'यूज़रनेम या मोबाइल नंबर')), user), el('label.f', {}, el('span', {}, L('Password', 'पासवर्ड')), pw), go, el('p.dim.small', {}, L('Forgot the password? Your School Admin can give a new one.', 'पासवर्ड भूल गए? स्कूल एडमिन नया पासवर्ड दे सकते हैं।')));
  app.replaceChildren(el('main.login', {}, cover(), el('div.right', {}, appearance(), f, credit()))); user.focus();
}
function passwordPage(first) {
  const f = form([{ k: 'old_password', label: L('Present password', 'मौजूदा पासवर्ड'), type: 'password', req: true, cls: 'wide' }, { k: 'new_password', label: L('New password', 'नया पासवर्ड'), type: 'password', req: true, cls: 'wide', help: L('Letters and numbers, at least 8', 'अक्षर और अंक, कम से कम 8') }, { k: 'again', label: L('New password again', 'नया पासवर्ड दोबारा'), type: 'password', req: true, cls: 'wide' }]);
  const save = btn(L('Change password', 'पासवर्ड बदलें'), async () => { const v = f.read(); if (v.new_password !== v.again) throw new ApiError(0, { message: L('The two new passwords are different', 'दोनों नए पासवर्ड अलग हैं') }); try { await api('POST', '/auth/change-password', { old_password: v.old_password, new_password: v.new_password }); } catch (e) { f.showErrors(e); }
    const r = await api('POST', '/auth/login', { username: state.me.user.username, password: v.new_password }); setAuth(r, r.school?.id); location.hash = r.landing === 'institutes' ? '#/institutes' : '#/home'; await boot(); toast(L('Password changed', 'पासवर्ड बदल गया')); }, 'main');
  if (!first) return el('div', { style: 'max-width:460px' }, head(L('Change password', 'पासवर्ड बदलें')), el('section.sheet', {}, f.node, el('div.bar', { style: 'margin-top:1rem' }, save)));
  app.replaceChildren(el('main.login', {}, cover(), el('div.right', {}, el('form', { onsubmit: (e) => { e.preventDefault(); save.click(); } }, el('h1', {}, L('Make your own password', 'अपना पासवर्ड बनाएँ')), el('p.dim', {}, L('The first password was given by the school. Only you should know the new one.', 'पहला पासवर्ड स्कूल ने दिया था। नया पासवर्ड सिर्फ़ आपको पता होना चाहिए।')), f.node, save, btn(L('Log out', 'लॉग आउट'), logout, 'plain')), credit())));
}

// ---------- frame ----------
export async function openSchool(id) { const r = await api('POST', '/auth/switch-school', { school_id: id }); setAuth(r, id); enterSchool(); location.hash = '#/home'; await boot(); }
async function backToAll() { const r = await api('POST', '/auth/leave-school'); setAuth(r, null); enterSchool(); location.hash = '#/institutes'; await boot(); }
let main;
function frame() {
  const m = state.me, inSchool = !!m.school, side = el('aside.side', {}), shown = ROUTES.filter((r) => r[1] && r[2] && (inSchool ? r[1] !== 'g' : r[1] === 'g') && r[3]());
  const nav = el('nav', { 'aria-label': L('Main menu', 'मुख्य मेनू') });
  const descriptionsByPath = descriptions();
  const menuSearch = taskSearch(shown, r => descriptionsByPath[r[0]], (matches, searching) => {
    nav.replaceChildren();
    const active = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
    for (const g of new Set(matches.map(r => r[1]))) {
      const list = matches.filter(r => r[1] === g);
      let section = nav
      if (GROUPS[g]() && !list.some(r => r[0] === 'home')) {
        section = el('details', {open: searching || matches.length < 8 || list.some(r=>r[0]===active)},el('summary', {}, GROUPS[g]()))
        nav.append(section)
      }
      for (const r of list) {
        const on = active === r[0];
        section.append(el('a', { href:'#/'+r[0], 'data-p':r[0], class:on ? 'on' : '',
          'aria-current':on ? 'page' : null, onclick:()=>side.classList.remove('open') }, r[2]()));
        if (r[0] === 'home' && list.length > 1) nav.append(el('h3', {}, GROUPS[g]()));
      }
    }
  });
  side.append(el('div.name', {}, inSchool ? m.school.name : L('All institutes', 'सभी संस्थान'), el('small', {}, inSchool ? m.school.code : BRAND)), shown.length > 1 && menuSearch, nav);
  side.addEventListener('keydown', (e) => { if (e.key === 'Escape') side.classList.remove('open'); });
  const top = el('div.top', {}, appearance(), btn(L('Menu', 'मेनू'), () => { side.classList.toggle('open'); side.querySelector('input, a')?.focus(); }, 'small menu-btn'), inSchool && m.can_see_institutes && btn(L('Back to all institutes', 'सभी संस्थान पर वापस'), backToAll, 'small'),
    inSchool && !m.can_see_institutes && m.schools.length > 1 && select(m.schools.map((s) => ({ id: s.id, label: s.name })), m.school.id, { 'aria-label': L('School', 'स्कूल'), onchange: (e) => openSchool(Number(e.target.value)).catch(fail) }, null),
    inSchool && m.sessions.length > 0 && el('label.bar', { style: 'gap:.4rem' }, L('Session', 'सत्र'), select(m.sessions.map((s) => ({ id: s.id, label: `${s.name}${s.is_current ? L(' (current)', ' (चालू)') : ''}${s.status === 'locked' ? L(' – locked', ' – बंद') : ''}` })), state.sessionId, { onchange: (e) => { state.sessionId = Number(e.target.value); boot().catch(fail); } }, null)),
    el('span.grow', {}), langBtn(), el('a', { href: '#/password' }, m.user.full_name), btn(L('Log out', 'लॉग आउट'), logout, 'small signout'));
  main = el('main.page', { id: 'main', tabindex: '-1', style: 'outline:0' });
  document.addEventListener('click', (e) => { if (side.classList.contains('open') && !side.contains(e.target) && !e.target.closest('.menu-btn')) side.classList.remove('open'); });
  app.replaceChildren(el('div.frame', {}, side, el('div.work', {}, top, inSchool && m.session?.status === 'locked' && el('div.note.warn', { style: 'margin:0;border-width:0 0 1px' }, L('This session is locked. You can look, not change.', 'यह सत्र बंद है। देख सकते हैं, बदल नहीं सकते।')), main, credit())));
}
let turn = 0;
async function route() {
  if (!main || !state.me) return;
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?'), parts = path.split('/').filter(Boolean).map(decodeURIComponent), inSchool = !!state.me.school, mine = ++turn;
  const hit = ROUTES.find((r) => { const p = r[0].split('/'); return p.length === parts.length && p.every((x, i) => x[0] === ':' || x === parts[i]); }), groupPage = hit && ['institutes', 'admins', 'clients'].includes(hit[0].split('/')[0]);
  if (!hit || (hit[0] !== 'password' && (groupPage ? inSchool : !inSchool))) { location.replace(inSchool ? '#/home' : '#/institutes'); if (!inSchool && !group()) main.replaceChildren(note('bad', L('No school is open for your login.', 'आपके लॉगिन पर कोई स्कूल नहीं खुला है।'))); return; }
  document.querySelectorAll('.side a').forEach((a) => { const on = a.dataset.p === parts[0]; a.classList.toggle('on', on); if (on && a.closest('details')) a.closest('details').open = true; if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (!hit[3]()) { main.replaceChildren(note('bad', L('You do not have permission for this screen.', 'इस स्क्रीन की अनुमति आपके पास नहीं है।'))); return; }
  main.replaceChildren(el('p.loading', {}, L('Loading', 'खुल रहा है')));
  try { const page = await hit[4](...parts.filter((_, i) => hit[0].split('/')[i][0] === ':'), Object.fromEntries(new URLSearchParams(query || ''))); if (mine !== turn) return;
    main.replaceChildren(page);
    const help = guide(hit[0]);
    if (help) {
      const heading = main.querySelector('.head');
      if (heading && heading.parentElement === page) heading.after(help);
      else main.prepend(help);
    }
    document.title = `${main.querySelector('h1')?.textContent || ''} | ${BRAND}`; window.scrollTo(0, 0); }
  catch (e) { if (mine !== turn) return; if (!(e instanceof ApiError)) console.error(e); main.replaceChildren(note('bad', e.message), btn(L('Try again', 'दोबारा कोशिश करें'), route)); }
}
export const reload = route;
async function boot() {
  if (!loggedIn()) return loginPage();
  if (!currentSchool()) state.sessionId = null;
  let me = await get('/auth/me');
  if (state.sessionId && !me.sessions.some((s) => s.id === state.sessionId)) { state.sessionId = null; me = await get('/auth/me'); }
  state.me = me; state.sessionId ??= me.session?.id ?? null;
  if (me.user.must_change_password) return passwordPage(true);
  if (!me.school && !me.can_see_institutes && me.schools.length) return openSchool(me.schools[0].id);
  frame(); await route();
}
export const refreshMe = boot;
window.addEventListener('hashchange', () => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); route(); });
boot().catch((e) => { console.error(e); app.replaceChildren(el('main.page', {}, note('bad', e.message), btn(L('Try again', 'दोबारा कोशिश करें'), () => location.reload()), ' ', btn(L('Log out', 'लॉग आउट'), logout))); });

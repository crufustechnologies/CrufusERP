/** Start, pages and routes of the panel */
import { state, api, get, el, L, can, lang, loggedIn, setAuth, currentSchool, logout, ApiError, enterSchool } from './core.js';
import { btn, note, fail, skeleton, empty, ic } from './ui.js';
import { guide } from './help.js';
import { frame, startTheme } from './shell.js';
import { loginPage, passwordPage } from './login.js';
import { home } from './home.js';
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
import { records, allowed } from './records.js';
import { srTc } from './srTc.js';

const app = document.getElementById('app'); document.documentElement.lang = lang.now; startTheme();
export const BRAND = 'KC Group';
export const credit = () => el('footer.credit', {}, 'Powered by CRUFUS');
const group = () => state.me.can_see_institutes, cru = () => state.me.user.is_platform_admin;

// path, menu group, label, who may see it, screen, icon, one line about it
const ROUTES = [
  ['home', 'start', () => L('Home', 'होम'), () => true, () => home(ROUTES, GROUPS), 'house', () => L('What needs attention today', 'आज क्या ध्यान देना है')],
  ['enquiries', 'adm', () => L('Enquiries', 'पूछताछ'), () => allowed('students.view'), enquiries, 'phone-call', () => L('Write down who asked about admission and call them back', 'प्रवेश के बारे में किसने पूछा, लिखें और फिर बात करें')],
  ['enquiries/:id', '', null, () => allowed('students.view'), enquiry],
  ['quick', 'adm', () => L('Quick admission', 'त्वरित प्रवेश'), () => can('students.add'), () => admission(null, { quick: true }), 'zap', () => L('Save a few details now and finish the form later', 'अभी थोड़ी जानकारी सेव करें, बाकी फ़ॉर्म बाद में')],
  ['admission', 'adm', () => L('Full admission form', 'पूरा प्रवेश फ़ॉर्म'), () => can('students.add'), () => admission(), 'clipboard-list', () => L('Fill everything in one go when the papers are ready', 'कागज़ तैयार हों तो पूरा फ़ॉर्म एक साथ भरें')],
  ['admission/:id', '', null, () => can('students.edit'), (id) => admission(id)],
  ['import', 'adm', () => L('Add students from Excel', 'Excel से छात्र जोड़ें'), () => can('bulk_import.import'), importPage, 'file-spreadsheet', () => L('Bring in many old students at once', 'पुराने विद्यार्थी एक साथ लाएँ')],
  ['students', 'stu', () => L('All students', 'सभी विद्यार्थी'), () => can('students.view'), st.list, 'users', () => L('Find, check, verify and print students', 'विद्यार्थी खोजें, जाँचें, सत्यापित और प्रिंट करें')],
  ['students/:id', '', null, () => can('students.view'), st.detail],
  ['duplicates', 'stu', () => L('Duplicate checks', 'डुप्लीकेट की जाँच'), () => can('duplicates.approve') || can('duplicates.view') || can('students.add'), duplicates, 'copy-check', () => L('Forms that look like a student already here', 'ऐसे फ़ॉर्म जो पहले से मौजूद विद्यार्थी जैसे हैं')],
  ['sr-tc', 'stu', () => L('Student register & TC', 'छात्र रजिस्टर और TC'), () => can('sr_tc.view'), srTc, 'book-user', () => L('Find a register number, give a transfer certificate', 'रजिस्टर नंबर खोजें, स्थानांतरण प्रमाण पत्र दें')],
  ['receipts', 'fee', () => L('Fee receipts', 'शुल्क रसीदें'), () => state.me.permissions['fees.view'] === 'all' && !state.me.student, receipts, 'receipt-indian-rupee', () => L("See the day's collection, print or cancel a receipt", 'दिन की वसूली देखें, रसीद प्रिंट या रद्द करें')],
  ['admission-fees', 'fee', () => L('Admission fee amounts', 'प्रवेश शुल्क की राशि'), () => can('fees.edit'), admissionFees, 'indian-rupee', () => L('Set the admission fee of each class', 'हर कक्षा का प्रवेश शुल्क तय करें')],
  ['registers', 'books', () => L('Registers', 'रजिस्टर'), () => allowed('registers.view'), () => records(), 'notebook-pen', () => L('Note who collected a diary, marksheet or TC', 'डायरी, अंकपत्र या TC किसने लिया, लिखें')],
  ['reports', 'books', () => L('Register reports', 'रजिस्टर रिपोर्ट'), () => allowed('registers.view'), () => records(true), 'chart-column', () => L('Count register entries between two dates', 'दो तारीखों के बीच की प्रविष्टियाँ गिनें')],
  ['school', 'setup', () => L('School profile', 'स्कूल प्रोफ़ाइल'), () => can('school_profile.view'), sys.school, 'school', () => L('Name and address on prints, features on or off', 'प्रिंट पर नाम और पता, सुविधाएँ चालू या बंद')],
  ['sessions', 'setup', () => L('Academic years', 'शैक्षणिक सत्र'), () => can('sessions.view'), sys.sessions, 'calendar-days', () => L('Start a new year or lock an old one', 'नया सत्र शुरू करें या पुराना बंद करें')],
  ['masters', 'setup', () => L('School lists', 'स्कूल की सूचियाँ'), () => can('masters.view'), () => mastersPage(), 'list-checks', () => L('Classes, sections, subjects and other choices in forms', 'कक्षा, सेक्शन, विषय और फ़ॉर्म के बाकी विकल्प')],
  ['masters/:type', '', null, () => can('masters.view'), (t) => masterItems(t)],
  ['forms', 'setup', () => L('Admission form setup', 'प्रवेश फ़ॉर्म बनाएँ'), () => can('forms.view'), formBuilder, 'form-input', () => L('Choose what the admission form asks', 'तय करें कि प्रवेश फ़ॉर्म में क्या पूछा जाए')],
  ['documents', 'setup', () => L('Document rules', 'दस्तावेज़ के नियम'), () => can('masters.view'), documentRules, 'file-check', () => L('Which papers are needed and how big the files may be', 'कौन से कागज़ ज़रूरी हैं और फ़ाइल कितनी बड़ी हो')],
  ['numbers', 'setup', () => L('Automatic numbering', 'अपने आप नंबर देना'), () => can('settings.view'), sys.numbers, 'hash', () => L('How SR, TC and receipt numbers look', 'SR, TC और रसीद नंबर कैसे दिखें')],
  ['settings', 'setup', () => L('School rules', 'स्कूल के नियम'), () => can('settings.view'), () => settingsPage(), 'sliders-horizontal', () => L('Language, login safety and admission rules', 'भाषा, लॉगिन सुरक्षा और प्रवेश के नियम')],
  ['users', 'staff', () => L('Staff logins', 'कर्मचारी लॉगिन'), () => can('users.view'), people.users, 'user-cog', () => L('Add a person, block a login, give a new password', 'व्यक्ति जोड़ें, लॉगिन ब्लॉक करें, नया पासवर्ड दें')],
  ['users/:id', '', null, () => can('users.view'), people.user],
  ['roles', 'staff', () => L('Roles & permissions', 'रोल और अधिकार'), () => can('roles.view'), people.roles, 'shield-check', () => L('Decide what each kind of staff may do', 'तय करें कि कौन क्या कर सकता है')],
  ['roles/:id', '', null, () => can('roles.view'), people.role],
  ['student-rights', 'staff', () => L('Student login access', 'छात्र लॉगिन के अधिकार'), () => can('settings.view'), statusRules, 'graduation-cap', () => L('What a student can still open after leaving', 'स्कूल छोड़ने के बाद छात्र क्या खोल सके')],
  ['activity', 'staff', () => L('Who changed what', 'किसने क्या बदला'), () => can('activity_log.view'), sys.activity, 'history', () => L('Every change with name and time', 'हर बदलाव, नाम और समय के साथ')],
  ['institutes', 'g', () => L('All schools', 'सभी स्कूल'), group, inst.institutes, 'building-2', () => L('See every school and open one', 'हर स्कूल देखें और खोलें')],
  ['admins', 'g', () => L('School Admins', 'स्कूल एडमिन'), group, inst.manageAdmins, 'user-plus', () => L('Put one person in charge of several schools', 'एक व्यक्ति को कई स्कूलों का ज़िम्मा दें')],
  ['clients', 'g', () => (cru() ? L('Clients', 'क्लाइंट') : L('My group', 'मेरा समूह')), group, inst.clients, 'network', () => L('Group details, shared rules and lists', 'समूह का विवरण, साझा नियम और सूचियाँ')],
  ['clients/:id/settings', '', null, group, (id) => settingsPage(Number(id))],
  ['clients/:id/masters', '', null, group, (id) => mastersPage(Number(id))],
  ['clients/:id/masters/:type', '', null, group, (id, type) => masterItems(type, Number(id))],
  ['clients/:id/activity', '', null, group, (id) => inst.groupActivity(id)],
  ['password', '', null, () => true, () => passwordPage(false)],
];
const GROUPS = {
  start: () => null, g: () => null,
  adm: () => L('Admissions', 'प्रवेश'), stu: () => L('Students', 'विद्यार्थी'), fee: () => L('Fees', 'शुल्क'), books: () => L('Registers', 'रजिस्टर'),
  setup: () => L('School setup', 'स्कूल की तैयारी'), staff: () => L('Logins & access', 'लॉगिन और अधिकार'),
};
/** A page without its own place in the menu belongs to this one */
const PARENT = { admission: 'students' };
const describe = (r) => r[6]?.() || '';

// ---------- opening a school, the frame ----------
export async function openSchool(id) { const r = await api('POST', '/auth/switch-school', { school_id: id }); setAuth(r, id); enterSchool(); location.hash = '#/home'; await boot(); }
async function backToAll() { const r = await api('POST', '/auth/leave-school'); setAuth(r, null); enterSchool(); location.hash = '#/institutes'; await boot(); }
let shell, main;
function drawFrame() {
  const inSchool = !!state.me.school, routes = ROUTES.filter((r) => r[1] && (inSchool ? r[1] !== 'g' : r[1] === 'g') && r[3]());
  shell = frame({ routes, groups: GROUPS, describe, brand: BRAND, credit, openSchool, backToAll, changeYear: (id) => { state.sessionId = id; boot().catch(fail); } });
  main = shell.main; shown = null; app.replaceChildren(...shell.node);
}
export const openFinder = () => shell.search();

// ---------- routes ----------
/** Home > group > page > record */
function trail(hit, parts, title) {
  const inSchool = !!state.me.school, path = hit[0], root = inSchool ? [L('Home', 'होम'), '#/home'] : [L('All schools', 'सभी स्कूल'), '#/institutes']; if (path === 'home' || path === 'institutes') return [[root[0], null]];
  const up = PARENT[parts[0]] && parts.length > 1 ? PARENT[parts[0]] : parts[0], row = ROUTES.find((r) => r[0] === up), out = [root], g = row && GROUPS[row[1]]?.(); if (g) out.push([g, null, 'crumb-group']);
  if (path === up) { out.push([row[2]?.() || title, null]); return out; }
  out.push([row[2](), `#/${up}`]); if (path === 'clients/:id/masters/:type') out.push([L('Shared lists', 'साझा सूचियाँ'), `#/clients/${parts[1]}/masters`]);
  if (path === 'admission/:id') out.push([L('Student', 'विद्यार्थी'), `#/students/${parts[1]}`]); out.push([title, null]); return out;
}
let turn = 0, shown = null;
/** Also used after saving: then the page stays where it is instead of jumping to the top */
async function route() {
  if (!main || !state.me) return;
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?'), parts = path.split('/').filter(Boolean).map(decodeURIComponent), inSchool = !!state.me.school, mine = ++turn;
  const hit = ROUTES.find((r) => { const p = r[0].split('/'); return p.length === parts.length && p.every((x, i) => x[0] === ':' || x === parts[i]); }), groupPage = hit && ['institutes', 'admins', 'clients'].includes(hit[0].split('/')[0]);
  if (!hit || (hit[0] !== 'password' && (groupPage ? inSchool : !inSchool))) { location.replace(inSchool ? '#/home' : '#/institutes'); if (!inSchool && !group()) main.replaceChildren(note('bad', L('No school is open for your login. Ask your School Admin.', 'आपके लॉगिन पर कोई स्कूल नहीं खुला है। स्कूल एडमिन से कहें।'))); return; }
  const here = PARENT[parts[0]] && parts.length > 1 ? PARENT[parts[0]] : parts[0], show = (title) => shell.mark(here, trail(hit, parts, title));
  if (!hit[3]()) { show(''); main.replaceChildren(empty(L('This page is not open for your login', 'यह पेज आपके लॉगिन के लिए नहीं खुला है'), L('Your role does not include it. If you need it for your work, ask the School Admin.', 'आपके रोल में यह शामिल नहीं है। काम के लिए चाहिए तो स्कूल एडमिन से कहें।'), el('a.btn.main', { href: '#/home' }, L('Go to Home', 'होम पर जाएँ')), 'lock')); return; }
  const again = shown === location.hash, at = window.scrollY; main.setAttribute('aria-busy', 'true'); if (!again) { shown = null; show('…'); main.replaceChildren(skeleton()); }
  try {
    const page = await hit[4](...parts.filter((_, i) => hit[0].split('/')[i][0] === ':'), Object.fromEntries(new URLSearchParams(query || ''))); if (mine !== turn) return;
    main.replaceChildren(page); const help = guide(hit[0]), heading = main.querySelector('.head'); if (help) { if (heading && heading.parentElement === page) heading.after(help); else main.prepend(help); }
    const title = main.querySelector('h1')?.textContent || ''; show(title); document.title = `${title} | ${BRAND}`; shown = location.hash; window.scrollTo(0, again ? at : 0);
  } catch (e) {
    if (mine !== turn) return; if (!(e instanceof ApiError)) console.error(e); shown = null;
    main.replaceChildren(empty(L('This page could not be opened', 'यह पेज नहीं खुल सका'), e instanceof ApiError ? e.message : L('Something went wrong on this page. Try again. If it keeps happening, tell your School Admin.', 'इस पेज पर कुछ गड़बड़ हुई। फिर कोशिश करें। बार-बार हो तो स्कूल एडमिन को बताएँ।'), [btn(ic('rotate-ccw', L('Try again', 'दोबारा कोशिश करें')), route, 'main'), parts.length > 1 && el('a.btn', { href: `#/${here}` }, L('Go back', 'वापस जाएँ'))], 'triangle-alert'));
  } finally { if (mine === turn) main.removeAttribute('aria-busy'); }
}
export const reload = route;
export async function boot() {
  if (!loggedIn()) return loginPage();
  if (!currentSchool()) state.sessionId = null;
  let me = await get('/auth/me');
  if (state.sessionId && !me.sessions.some((s) => s.id === state.sessionId)) { state.sessionId = null; me = await get('/auth/me'); }
  state.me = me; state.sessionId ??= me.session?.id ?? null;
  if (me.user.must_change_password) return passwordPage(true);
  if (!me.school && !me.can_see_institutes && me.schools.length) return openSchool(me.schools[0].id);
  drawFrame(); await route();
}
export const refreshMe = boot;
window.addEventListener('hashchange', () => { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); route(); });
boot().catch((e) => { console.error(e); app.replaceChildren(el('main.page', {}, empty(L('The software could not start', 'सॉफ़्टवेयर शुरू नहीं हो सका'), e.message, [btn(ic('rotate-ccw', L('Try again', 'दोबारा कोशिश करें')), () => location.reload(), 'main'), btn(L('Log out', 'लॉग आउट'), logout)], 'triangle-alert'))); });

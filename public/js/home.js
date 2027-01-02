/** Home: what needs attention, what to do next, the numbers of today. Everything comes from the same lists the pages use. */
import { state, get, el, L, nm, can, when, qs, options } from './core.js';
import { head, note, icon, stat, empty, skeleton } from './ui.js';
import { openFinder } from './app.js';
import { rs } from './fees.js';
import { columns, rows } from './charts.js';

const day = (back = 0) => new Date(Date.now() + 5.5 * 3600e3 - back * 864e5).toISOString().slice(0, 10);
const all = (p) => state.me.permissions[p] === 'all', quiet = (p) => p.catch(() => null);

function studentHome(s) {
  const fine = s.status_code === 'active';
  return el('div', {}, head(L(s.name_en, s.name_hi), `${L('Student ID', 'छात्र आईडी')}: ${s.student_code}`), note(fine ? 'good' : 'bad', fine ? L('Your admission is active.', 'आपका प्रवेश सक्रिय है।') : `${L('Your record is closed', 'आपका रिकॉर्ड बंद है')}: ${s.status_reason || s.status_code}`), s.status_message && note('', s.status_message));
}
/** Cancelled receipts are not counted */
const receiptsIn = (r) => { const n = (r?.by_mode || []).reduce((a, m) => a + m.receipts, 0); return n === 1 ? L('1 receipt', '1 रसीद') : L(`${n} receipts`, `${n} रसीदें`); };
const greeting = () => { const h = Number(new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(11, 13)); return h < 12 ? L('Good morning', 'सुप्रभात') : h < 17 ? L('Good afternoon', 'नमस्ते') : L('Good evening', 'शुभ संध्या'); };
const action = (name, title, small, href, onclick) => el(href ? 'a.action' : 'button.action', { href, type: href ? null : 'button', onclick }, icon(name), el('div', {}, el('b', {}, title), el('small', {}, small)));
const panel = (title, side, body) => el('section.sheet', {}, el('div.chart-head', {}, el('h2', {}, title), side), body);

export function home(routes, groups) {
  const m = state.me; if (m.student) return studentHome(m.student);
  const ready = routes.filter((r) => r[1] && r[1] !== 'g' && r[0] !== 'home' && r[3]()), mine = (p) => ready.some((r) => r[0] === p), year = !!state.sessionId, seeStudents = can('students.view') && year, seeFees = mine('receipts') && year;
  const today = new Intl.DateTimeFormat(L('en-IN', 'hi-IN'), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date());
  const todo = el('div'), stats = el('div'), charts = el('div'), recent = el('div');
  const actions = [
    mine('quick') && action('user-plus', L('New admission', 'नया प्रवेश'), L('A few details now, the rest later', 'अभी थोड़ी जानकारी, बाकी बाद में'), '#/quick'),
    can('students.view') && action('search', L('Find a student', 'विद्यार्थी खोजें'), L('By name, ID, SR No. or mobile', 'नाम, आईडी, SR नंबर या मोबाइल से'), null, openFinder),
    mine('enquiries') && all('students.view') && action('phone-call', L('Enquiries', 'पूछताछ'), L('Write one down or call back', 'नई लिखें या फिर बात करें'), '#/enquiries'),
    mine('receipts') && action('receipt-indian-rupee', L('Fee receipts', 'शुल्क रसीदें'), L("Today's collection", 'आज की वसूली'), '#/receipts'),
    mine('sr-tc') && action('book-user', L('Give a TC', 'TC दें'), L('Student register & certificates', 'छात्र रजिस्टर और प्रमाण पत्र'), '#/sr-tc'),
  ].filter(Boolean).slice(0, 4);

  async function fill() {
    const one = (q) => quiet(get(`/students${qs({ limit: 1, ...q })}`)), money = (from, to) => quiet(get(`/receipts${qs({ from, to, limit: 1 })}`));
    const [now, fresh, waiting, part, dup, due, enq, paid] = await Promise.all([
      seeStudents && one({ status: 'current' }), seeStudents && one({ status: 'current', is_new: 'true' }), seeStudents && one({ status: 'pending' }), seeStudents && one({ status: 'incomplete' }),
      can('duplicates.approve') && quiet(get('/duplicate-requests?status=pending&limit=1')), seeStudents && all('students.view') && quiet(get('/enquiries?due=true&limit=1')), seeStudents && all('students.view') && quiet(get('/enquiries?limit=1')), seeFees && money(day(), day())]);

    // ----- needs attention -----
    const verify = waiting && part ? waiting.total - part.total : 0, list = [
      verify > 0 && [verify, L('Admissions to check and verify', 'प्रवेश जाँचने और सत्यापित करने हैं'), can('students.approve') ? L('Compare each form with the papers. Then the SR No. is given.', 'फ़ॉर्म को कागज़ों से मिलाएँ। इसके बाद SR नंबर मिलता है।') : L('Waiting for somebody who may verify.', 'सत्यापन करने वाले के इंतज़ार में।'), '#/students?status=pending'],
      part?.total > 0 && [part.total, L('Quick admissions with an unfinished form', 'त्वरित प्रवेश, फ़ॉर्म अधूरा'), L('Fill in the remaining details before they can be verified.', 'सत्यापन से पहले बाकी जानकारी भरें।'), '#/students?status=incomplete'],
      dup?.total > 0 && [dup.total, L('Possible duplicates waiting for your answer', 'संभावित डुप्लीकेट, आपके जवाब के इंतज़ार में'), L('Look at both records, then allow or refuse.', 'दोनों रिकॉर्ड देखें, फिर अनुमति दें या मना करें।'), '#/duplicates'],
      due?.total > 0 && [due.total, L('Families to call back today', 'परिवारों से आज फिर बात करनी है'), L('They asked about admission.', 'इन्होंने प्रवेश के बारे में पूछा था।'), '#/enquiries?due=true']].filter(Boolean);
    todo.replaceChildren(...(seeStudents || dup ? [panel(L('Needs your attention', 'इन पर ध्यान दें'), null, list.length ? el('ul.todo', {}, list.map(([n, t, s, href]) => el('li', {}, el('a', { href }, el('span.count', {}, n), el('div', {}, el('b', {}, t), el('small', {}, s)), icon('chevron-right'))))) : el('p.calm', {}, icon('circle-check'), L('All caught up. Nothing is waiting for you.', 'सब पूरा है। आपके लिए कुछ बाकी नहीं है।')))] : []));

    // ----- numbers -----
    const tiles = [now && stat(L('Studying now', 'अभी पढ़ रहे'), now.counts.all.total, L(`${now.counts.boys.total} boys, ${now.counts.girls.total} girls`, `${now.counts.boys.total} बालक, ${now.counts.girls.total} बालिकाएँ`), '#/students'), fresh && stat(L('New this year', 'इस साल नए'), fresh.total, L('Joined in this academic year', 'इसी सत्र में प्रवेश'), '#/students?is_new=true'),
      enq && stat(L('Enquiries this year', 'इस साल पूछताछ'), enq.total, due ? L(`${due.total} to call back`, `${due.total} से फिर बात करनी है`) : null, '#/enquiries'), paid && stat(L('Collected today', 'आज जमा'), rs(paid.collected), receiptsIn(paid), '#/receipts')].filter(Boolean);
    stats.replaceChildren(tiles.length ? el('div.stats', {}, tiles) : '');
    if (now && !now.total) { charts.replaceChildren(el('section.sheet', {}, !all('students.view') ? empty(L('No students to show yet', 'अभी दिखाने के लिए कोई विद्यार्थी नहीं'), L('You see the students of your own classes here. Ask the School Admin to give you your classes.', 'यहाँ आपकी कक्षाओं के विद्यार्थी दिखते हैं। स्कूल एडमिन से अपनी कक्षाएँ जुड़वाएँ।'), null, 'users') : empty(L('No students in this academic year yet', 'इस सत्र में अभी कोई विद्यार्थी नहीं'), L('Add the first student, or bring in your old list from Excel.', 'पहला विद्यार्थी जोड़ें, या पुरानी सूची Excel से लाएँ।'), mine('quick') && [el('a.btn.main', { href: '#/quick' }, L('Add a student', 'विद्यार्थी जोड़ें')), mine('import') && el('a.btn', { href: '#/import' }, L('Bring from Excel', 'Excel से लाएँ'))], 'users'))); }
    else {
      // ----- charts: last 7 days of fees, students in each class -----
      const days = Array.from({ length: 7 }, (_, n) => day(6 - n)), [week, cls] = await Promise.all([seeFees ? Promise.all(days.map((d) => money(d, d))) : null, now ? quiet(options('class')) : null]);
      const size = cls ? await Promise.all(cls.map((c) => one({ status: 'current', class_id: c.id }))) : null, short = new Intl.DateTimeFormat(L('en-IN', 'hi-IN'), { weekday: 'short', timeZone: 'UTC' }), sum = week?.reduce((a, r) => a + (r?.collected || 0), 0);
      charts.replaceChildren(el('div.two', {},
        week && panel(L('Fees collected, last 7 days', 'पिछले 7 दिन में जमा शुल्क'), el('span.num', {}, `${L('Total', 'कुल')} ${rs(sum)}`), sum ? columns(days.map((d, n) => ({ label: n === 6 ? L('Today', 'आज') : `${short.format(new Date(d))}\n${Number(d.slice(8))}`, value: week[n]?.collected || 0, text: rs(week[n]?.collected || 0), more: receiptsIn(week[n]) })), L('Fees collected on each of the last 7 days', 'पिछले 7 दिनों में रोज़ जमा शुल्क')) : empty(L('No fees taken in the last 7 days', 'पिछले 7 दिन में कोई शुल्क नहीं लिया'), L('Receipts will appear here as soon as they are made.', 'रसीद बनते ही यहाँ दिखेगी।'), null, 'receipt-indian-rupee')),
        size && panel(L('Students in each class', 'हर कक्षा में विद्यार्थी'), el('span', {}, L('Select a class to open its list', 'सूची देखने के लिए कक्षा चुनें')), rows(cls.map((c, n) => ({ label: nm(c), value: size[n]?.total || 0, href: `#/students?class_id=${c.id}` })).filter((c) => c.value), L('Number of students in each class', 'हर कक्षा में विद्यार्थियों की संख्या')))));
    }
    // ----- who did what -----
    const log = can('activity_log.view') && await quiet(get('/activity?limit=6'));
    if (log?.rows?.length) recent.replaceChildren(panel(L('Latest changes', 'हाल के बदलाव'), el('a', { href: '#/activity' }, L('See all', 'सभी देखें')), el('ul.feed', {}, log.rows.map((l) => el('li', {}, el('div', {}, l.summary || `${l.action} ${l.entity || ''}`, el('small', {}, `${l.full_name || L('System', 'सिस्टम')}, ${when(l.created_at)}`)))))));
  }
  if (ready.length && year) { todo.replaceChildren(skeleton()); fill().catch((e) => todo.replaceChildren(note('bad', e.message))); }
  return el('div.home', {}, head(`${greeting()}, ${m.user.full_name.split(' ')[0]}`, `${today}${m.roles.length ? `${L('. Your role', '। आपका रोल')}: ${m.roles.map(nm).join(', ')}` : ''}`),
    !m.session && note('warn', L('Start here: add the academic year, for example 2026-27. Everything else is saved inside a year. ', 'यहाँ से शुरू करें: शैक्षणिक सत्र जोड़ें, जैसे 2026-27। बाकी सब सत्र के अंदर सेव होता है। '), can('sessions.view') && el('a', { href: '#/sessions' }, L('Add academic year', 'सत्र जोड़ें'))),
    !ready.length && empty(L('Nothing is open for your role yet', 'आपके रोल के लिए अभी कुछ नहीं खुला है'), L('Ask the School Admin to give your role the permissions you need.', 'स्कूल एडमिन से अपने रोल को ज़रूरी अनुमति दिलवाएँ।'), null, 'lock'),
    actions.length > 0 && el('nav.quick-actions', { 'aria-label': L('Quick actions', 'तुरंत करें') }, actions), todo, stats, charts, recent,
    ready.length > 0 && el('details.sheet.all-tasks', { open: !seeStudents }, el('summary', {}, L('Everything you can do here', 'यहाँ आप क्या-क्या कर सकते हैं')), Object.keys(groups).filter((g) => groups[g]()).map((g) => { const l = ready.filter((r) => r[1] === g); return l.length ? [el('h3', {}, groups[g]()), el('div.links', {}, l.map((r) => el('a.with-icon', { href: `#/${r[0]}` }, icon(r[5]), el('div', {}, r[2](), el('small', {}, r[6]())))))] : ''; })));
}

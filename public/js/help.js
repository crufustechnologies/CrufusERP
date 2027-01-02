import { state, el, L, get, can, qs } from './core.js';
import { icon, debounce } from './ui.js';

// Each entry describes the first action and what follows it.
const steps = {
  registers: ['Choose Diary, Marksheet or TC. Search by student ID or issued TC number, select the match and enter who collected it. For other records, create a register with your own columns.', 'डायरी, अंकपत्र या टीसी चुनें। छात्र आईडी या टीसी नंबर खोजें, सही नाम चुनें और प्राप्तकर्ता लिखें। अन्य रिकॉर्ड के लिए अपने कॉलम बनाएँ।'],
  reports: ['Select a register and set either or both dates. Clear the dates to review the full academic year.', 'रजिस्टर और तारीख चुनें। पूरे सत्र के लिए तारीख हटाएँ।'],
  institutes: ['Find the school by name or code. Open it to work with its students and staff.', 'नाम या कोड से स्कूल खोजें। विद्यार्थियों और कर्मचारियों का काम करने के लिए स्कूल खोलें।'],
  admins: ['Choose the institute, then check who manages it before assigning an administrator.', 'संस्थान चुनें। नया एडमिन बनाने से पहले मौजूदा एडमिन देखें।'],
  clients: ['Choose a group to manage its schools. Check the group name before changing shared rules.', 'समूह चुनें और उसके स्कूल देखें। साझा नियम बदलने से पहले समूह का नाम जाँचें।'],
  enquiries: ['Record the family’s phone number and preferred class. Set a date to call back. Open the enquiry again when the family is ready to apply.', 'परिवार का फ़ोन नंबर और कक्षा लिखें। दोबारा बात करने की तारीख चुनें। प्रवेश के समय वही पूछताछ खोलें।'],
  'enquiries/:id': ['Check the phone number and the last conversation. Record the next call or start the admission when the family confirms.', 'फ़ोन नंबर और पिछली बातचीत देखें। अगली कॉल लिखें या परिवार की सहमति पर प्रवेश शुरू करें।'],
  quick: ['Use this when you only have basic details. Save the admission, then complete the remaining fields in Students before verification.', 'अभी थोड़ी जानकारी है तो यहाँ प्रवेश दर्ज करें। सत्यापन से पहले विद्यार्थी सूची में जाकर बाकी फ़ॉर्म भरें।'],
  admission: ['Choose the class first. Fill in the required details and attach the documents. After saving, open Students to check the admission.', 'पहले कक्षा चुनें। ज़रूरी जानकारी और दस्तावेज़ भरकर सहेजें। फिर विद्यार्थी सूची में प्रवेश जाँचें।'],
  'admission/:id': ['Compare the form with the documents. Fill missing details, save, then return to the student record for verification.', 'कागज़ों से फ़ॉर्म मिलाएँ। बाकी जानकारी भरकर सहेजें और सत्यापन के लिए विद्यार्थी का रिकॉर्ड खोलें।'],
  students: ['Search by name or number and open the student’s name. To finish an admission, filter by pending status and check the full form before verification.', 'नाम या नंबर खोजें और विद्यार्थी के नाम पर दबाएँ। प्रवेश पूरा करने के लिए बाकी सत्यापन चुनें और पूरा फ़ॉर्म जाँचें।'],
  'students/:id': ['Check the name, parents, class and documents. Verification assigns the school register number (SR). You can find it here after verification.', 'नाम, माता-पिता, कक्षा और दस्तावेज़ जाँचें। सत्यापन के बाद इसी पेज पर स्कूल रजिस्टर नंबर (SR) मिलेगा।'],
  duplicates: ['Compare the existing record with the new application. Check the student’s identity before approving a second record.', 'पुराना रिकॉर्ड और नया आवेदन मिलाएँ। दूसरी प्रविष्टि की अनुमति देने से पहले पहचान जाँचें।'],
  'sr-tc': ['Find a verified student by name or SR number. To give a Transfer Certificate (TC), choose Give TC. Open "TCs given" to print it or correct a mistake by cancelling it.', 'सत्यापित छात्र का नाम या SR नंबर खोजें। स्थानांतरण प्रमाण पत्र के लिए TC दें चुनें। प्रिंट या गलती सुधारने के लिए "दिए गए TC" खोलें।'],
  receipts: ['Choose the collection dates. Match the student, amount and receipt number before printing or cancelling a payment receipt.', 'वसूली की तारीखें चुनें। प्रिंट या रद्द करने से पहले विद्यार्थी, राशि और रसीद नंबर मिलाएँ।'],
  import: ['Download the sample Excel file. Enter one student per row, upload the file and fix the reported errors before importing.', 'Excel का नमूना डाउनलोड करें। हर पंक्ति में एक छात्र भरें। फ़ाइल अपलोड करें और बताई गई गलतियाँ सुधारकर आयात करें।'],
  masters: ['Search for a list such as Class or Section. Open it and add the choices staff should see in forms.', 'कक्षा या सेक्शन जैसी सूची खोजें। उसे खोलकर वे विकल्प जोड़ें जो फ़ॉर्म में दिखने चाहिए।'],
  'masters/:type': ['Search for the entry first. Edit it if it exists, or add a new option and check its spelling in both languages.', 'पहले नाम खोजें। मिल जाए तो उसे सुधारें। नया विकल्प जोड़ते समय दोनों भाषाओं में नाम जाँचें।'],
  forms: ['Choose the form and class. Select a field to change its label or make it required. Preview the form before staff use it.', 'फ़ॉर्म और कक्षा चुनें। किसी खाने का नाम बदलें या उसे अनिवार्य बनाएँ। इस्तेमाल से पहले फ़ॉर्म का पूर्वावलोकन देखें।'],
  documents: ['Choose a document and check the allowed file sizes. Save the limits staff should use when uploading it.', 'दस्तावेज़ चुनें और फ़ाइल के आकार की सीमा देखें। अपलोड के लिए सही सीमा सहेजें।'],
  'admission-fees': ['Choose a class, enter the amount for each fee and check the total before saving.', 'कक्षा चुनें, हर शुल्क की राशि भरें और कुल राशि जाँचकर सहेजें।'],
  'student-rights': ['Choose a student status such as suspended. Select which pages the student can still open and save the rule.', 'विद्यार्थी की स्थिति जैसे निलंबित चुनें। तय करें कि छात्र कौन से पेज खोल सकेगा और नियम सहेजें।'],
  numbers: ['Select the number you want to set. Compare the next example with the last number in your school register before saving.', 'जिस नंबर का क्रम तय करना है उसे चुनें। सहेजने से पहले अगला नंबर अपने रजिस्टर के आखिरी नंबर से मिलाएँ।'],
  users: ['Search for the staff member before creating a login. Open their name to change access or reset a password.', 'लॉगिन बनाने से पहले कर्मचारी का नाम खोजें। अनुमति या पासवर्ड बदलने के लिए नाम खोलें।'],
  'users/:id': ['Check the person’s name and school before changing their role, password or login access.', 'भूमिका, पासवर्ड या लॉगिन बदलने से पहले नाम और स्कूल जाँचें।'],
  roles: ['Open a job role to see what its members can do. Choose the role that fits the staff member’s work.', 'भूमिका खोलकर उसके अधिकार देखें। कर्मचारी के काम के अनुसार भूमिका चुनें।'],
  'roles/:id': ['Choose what members can view or change. Check who uses this role before saving changes for everyone.', 'देखने और बदलाव करने के अधिकार चुनें। सहेजने से पहले देखें कि यह भूमिका किन लोगों को मिली है।'],
  activity: ['Choose the dates and find the person or action. Open the entry to check what changed.', 'तारीखें चुनें और व्यक्ति या काम खोजें। बदलाव देखने के लिए प्रविष्टि खोलें।'],
  school: ['Check the school name and address against official records. Review which features your school uses before saving.', 'स्कूल का नाम और पता कागज़ों से मिलाएँ। सहेजने से पहले चालू सुविधाएँ जाँचें।'],
  sessions: ['Find the academic year by its dates. Add a new year only if it is missing. Use the academic year box at the top of the page to switch years.', 'तारीखों से सत्र खोजें। सत्र मौजूद न हो तो जोड़ें। दूसरे सत्र में काम करने के लिए ऊपर से सत्र चुनें।'],
  settings: ['Choose the rule you need to change. Press "Review changes" to see what will happen. Press "Apply changes" when it is right.', 'नियम बदलें। "बदलाव देखें" दबाकर जाँचें कि क्या होगा। सही हो तो "बदलाव लागू करें" दबाएँ।'],
  password: ['Enter your new password twice. Save it and use it the next time you sign in.', 'नया पासवर्ड दो बार भरकर सहेजें। अगली बार इसी से लॉगिन करें।']
};

/** "How do I use this page?": closed until asked for, then it stays open on every page */
export function guide(path) {
  const key = path.replace(/^clients\/:id\//, ''); if (!steps[key]) return null;
  const open = (() => { try { return localStorage.getItem('erpTips') === 'open'; } catch { return false; } })();
  return el('details.guide', { open, ontoggle: (e) => { try { localStorage.setItem('erpTips', e.currentTarget.open ? 'open' : 'closed'); } catch { /* private window */ } } },
    el('summary', {}, icon('lightbulb'), L('How do I use this page?', 'इस पेज पर क्या करें?')),
    el('ol', {}, L(...steps[key]).split(/(?<=[.।?])\s+/).filter(Boolean).map((t) => el('li', {}, t))));
}

/** Other words people use for a page */
const aliases = {
  masters: 'masters master मास्टर class section subject dropdown options', sessions: 'session year सत्र', users: 'users username password login teacher यूज़र पासवर्ड', roles: 'roles access रोल अनुमति rights',
  'sr-tc': 'scholar register school leaving certificate tc transfer टीसी एसआर', activity: 'audit history log लॉग activity', quick: 'short form new student छोटा फ़ॉर्म', admission: 'new student add student नया छात्र', import: 'excel upload old students एक्सेल',
  receipts: 'payment money collection पैसा', settings: 'rules settings नियम', numbers: 'sr number format series', students: 'verify pending सत्यापन',
};
const wordsOf = (t) => t.toLowerCase().trim().split(/\s+/).filter(Boolean);
/** Search box for everything: pages by name or purpose, and students. Opened with the button or Ctrl + K. */
export function openSearch(routes, describe) {
  if (document.querySelector('dialog.palette')) return;
  const entries = routes.map((r) => [r, [r[2](), r[0], aliases[r[0]], describe(r)].join(' ').toLowerCase()]), mayStudents = !!state.me.school && can('students.view') && !!state.sessionId;
  const label = mayStudents ? L('Search a page or a student', 'पेज या विद्यार्थी खोजें') : L('Search a page', 'पेज खोजें'), pages = el('div'), people = el('div', { 'aria-live': 'polite' }), none = el('p.dim', { style: 'padding:1rem;margin:0', hidden: true }, L('Nothing found. Try another word.', 'कुछ नहीं मिला। दूसरा शब्द लिखें।'));
  const d = el('dialog.palette', { 'aria-label': label }), links = () => [...d.querySelectorAll('.results a')], mark = (n) => { const l = links(); l.forEach((a) => a.classList.remove('on')); const a = l[(n + l.length) % l.length]; a?.classList.add('on'); a?.scrollIntoView({ block: 'nearest' }); };
  const row = (href, name, small, pic) => el('a', { href, onclick: () => d.close() }, icon(pic), el('div', {}, name, small && el('small', {}, small)));
  const settle = () => { mark(0); none.hidden = links().length > 0; };
  let turn = 0; const find = debounce(async (t) => { const mine = ++turn; if (!mayStudents || t.length < 2) return people.replaceChildren(), settle(); const r = await get(`/students${qs({ q: t, limit: 6, status: 'all' })}`).catch(() => null); if (mine !== turn || !r) return; people.replaceChildren(...(r.rows.length ? [el('h3', {}, L('Students', 'विद्यार्थी')), ...r.rows.map((s) => row(`#/students/${s.id}`, s.name_en, [[s.class, s.section].filter(Boolean).join(' '), s.father_name && `${L('Father', 'पिता')}: ${s.father_name}`].filter(Boolean).join(', '), 'user'))] : [])); settle(); }, 200);
  const draw = (t) => { const w = wordsOf(t), hit = entries.filter(([, x]) => w.every((y) => x.includes(y))).sort(([a], [b]) => (w.length ? Number(b[2]().toLowerCase().includes(w[0])) - Number(a[2]().toLowerCase().includes(w[0])) : 0)); pages.replaceChildren(...(hit.length ? [el('h3', {}, L('Pages', 'पेज')), ...hit.map(([r]) => row(`#/${r[0]}`, r[2](), describe(r), r[5]))] : [])); settle(); };
  const input = el('input', { type: 'search', placeholder: label, 'aria-label': label, autocomplete: 'off', oninput: () => { draw(input.value); find(input.value.trim()); } });
  d.addEventListener('keydown', (e) => { const l = links(), n = l.findIndex((a) => a.classList.contains('on')); if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); mark(n + (e.key === 'ArrowDown' ? 1 : -1)); } if (e.key === 'Enter' && e.target === input) { e.preventDefault(); l[n]?.click(); } });
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); d.addEventListener('close', () => d.remove());
  d.append(el('div.in', {}, input, el('div.results', {}, people, pages, none), el('div.palette-foot', {}, el('span', {}, el('kbd', {}, '↑'), ' ', el('kbd', {}, '↓'), ' ', L('to move', 'चुनने के लिए')), el('span', {}, el('kbd', {}, 'Enter'), ' ', L('to open', 'खोलने के लिए')), el('span', {}, el('kbd', {}, 'Esc'), ' ', L('to close', 'बंद करने के लिए')))));
  document.body.append(d); d.showModal(); draw(''); input.focus();
}

import { el, L } from './core.js';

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
  'sr-tc': ['Find a verified student by name or SR number. To give a Transfer Certificate (TC), choose Issue TC. Open TC history to print it or correct a mistake by cancelling it.', 'सत्यापित छात्र का नाम या SR नंबर खोजें। स्थानांतरण प्रमाण पत्र के लिए TC जारी करें चुनें। प्रिंट या गलती सुधारने के लिए TC विवरण खोलें।'],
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
  sessions: ['Find the academic year by its dates. Add a new year only if it is missing. Use the year selector at the top to switch years.', 'तारीखों से सत्र खोजें। सत्र मौजूद न हो तो जोड़ें। दूसरे सत्र में काम करने के लिए ऊपर से सत्र चुनें।'],
  settings: ['Choose the rule you need to change. Check the preview and publish when you want the change to take effect.', 'नियम चुनें और बदलाव का पूर्वावलोकन देखें। बदलाव लागू करने के लिए प्रकाशित करें।'],
  password: ['Enter your new password twice. Save it and use it the next time you sign in.', 'नया पासवर्ड दो बार भरकर सहेजें। अगली बार इसी से लॉगिन करें।']
};

export function guide(path) {
  const key = path.replace(/^clients\/:id\//, '');
  if (!steps[key]) return null;
  return el('details.task-guide', {open:localStorage.getItem('erpTips') !== 'closed', ontoggle:e=>localStorage.setItem('erpTips',e.currentTarget.open?'open':'closed')},
    el('summary', {}, L('How do I use this page?', 'इस पेज पर क्या करें?')),
    el('p', {}, L(...steps[key])));
}

export function taskSearch(routes, describe, draw) {
  const label = L('Find a task', 'काम खोजें');
  const input = el('input', { type:'search', placeholder:label, 'aria-label':label });
  const empty = el('p.task-empty', {hidden:true, role:'status'}, L('No match. Try another word or clear the search.', 'कोई काम नहीं मिला। दूसरा शब्द लिखें या खोज हटाएँ।'));
  const aliases = {
    masters: 'masters master मास्टर',
    sessions: 'session year सत्र',
    users: 'users username password login यूज़र पासवर्ड',
    roles: 'roles access रोल अनुमति',
    'sr-tc': 'scholar register school leaving certificate tc transfer टीसी एसआर',
    activity: 'audit history log लॉग',
    quick: 'short form छोटा फ़ॉर्म',
    import: 'excel upload एक्सेल'
  };
  const entries = routes.map(r => [r, [r[0], aliases[r[0]], r[2](), describe(r), ...(steps[r[0]] || [])].join(' ').toLowerCase()]);
  function filter() {
    const words = input.value.toLowerCase().trim().split(/\s+/);
    const matches = entries.filter(([,text]) => words.every(word => text.includes(word))).map(([r])=>r);
    draw(matches, !!input.value.trim());
    empty.hidden = matches.length > 0;
  }
  input.oninput = filter;
  input.onkeydown = e => {
    if (e.key === 'Escape' && input.value) {
      e.preventDefault();
      input.value = '';
      filter();
    }
  };
  filter();
  return el('div.task-search', {}, input, empty);
}

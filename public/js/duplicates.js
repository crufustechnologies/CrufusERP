/** Duplicate data: ask for permission, and the page where it is given or refused */
import { state, api, get, el, L, nm, can, dmy, when, qs } from './core.js';
import { btn, head, note, stamp, table, pager, select, box, modal, ask, toast } from './ui.js';

const FL = () => ({ name_en: L('Name', 'नाम'), father_name: L("Father's name", 'पिता का नाम'), mother_name: L("Mother's name", 'माता का नाम'), dob: L('Date of birth', 'जन्म तिथि'), mobile: L('Mobile', 'मोबाइल'), aadhaar: L('Aadhaar', 'आधार'), udise_pen: 'PEN', apaar: 'APAAR' });
const why = (d) => (d.field === 'name_en' ? L('Same name, father and date of birth / mobile', 'नाम, पिता और जन्म तिथि / मोबाइल एक जैसे') : d.field === 'mobile' && d.label.startsWith('Same') ? L('Same mobile and name', 'मोबाइल और नाम एक जैसे') : L(`Same ${d.label}`, `${d.label} एक जैसा`));
const found = (list, kind) => el('ul', {}, list.map((d) => el('li', {}, `${why(d)}: `, el(can('students.view') ? 'a' : 'b', !can('students.view') ? {} : { href: `#/${kind === 'enquiry' ? 'enquiries' : 'students'}/${d.student.id}`, target: '_blank' }, `${d.student.name_en}${d.student.father_name ? `, ${L('father', 'पिता')} ${d.student.father_name}` : ''}, ${d.student.admission_no || d.student.student_code}`))));

/**
 * Runs save(extra). If the server says "duplicate", shows whose data it is and either saves with a reason
 * (own permission) or sends the filled form for permission. Returns the saved record, or null when it was sent / left.
 */
export async function guarded(kind, payload, save, { student_id, onSent } = {}) {
  try { return await save({}); } catch (e) {
    if (e.code !== 'DUPLICATE_DATA') throw e;
    const { duplicates, can_approve: may } = e.details, reason = el('textarea', { maxlength: '500' });
    return new Promise((done) => {
      let out = null;
      const m = modal(L('This data is already here', 'यह डेटा पहले से है'), el('div', {}, note('bad', found(duplicates, kind)), el('p', {}, may ? L('If this is really another student, write the reason and save.', 'अगर यह सच में दूसरा विद्यार्थी है तो कारण लिखकर सेव करें।') : L('You can send the filled form for permission. It is saved only when permission is given.', 'भरा हुआ फ़ॉर्म अनुमति के लिए भेज सकते हैं। अनुमति मिलने पर ही सेव होगा।')), payload.fee && !may && note('warn', L('Do not take the fee now. Take it after permission.', 'शुल्क अभी न लें। अनुमति मिलने के बाद लें।')), box(L('Reason', 'कारण'), reason, { required: true })), { foot: [btn(may ? L('Allow and save', 'अनुमति देकर सेव करें') : L('Send for permission', 'अनुमति के लिए भेजें'), async () => {
        const t = reason.value.trim(); if (t.length < 3) { reason.focus(); toast(L('Write the reason', 'कारण लिखें'), true); return; }
        if (may) out = await save({ duplicate_reason: t }); else {
          const request = await api('POST', '/duplicate-requests', { kind, student_id, payload, reason: t });
          if (request.existing) {
            m.close();
            modal(L('Already pending', 'अनुमति बाकी है'), el('div', {}, el('p', {}, '#' + request.id + ' · ' + request.requested_name + ' · ' + when(request.requested_at)), el('a', { href: '#/duplicates', onclick: () => document.querySelector('dialog[open]')?.close() }, L('View requests', 'अनुरोध देखें'))));
            return;
          }
          toast(L('Sent for permission', 'अनुमति के लिए भेजा गया')); onSent?.(); }
        m.close();
      }, 'main')] });
      m.d.addEventListener('close', () => done(out));
    });
  }
}

const ST = { pending: ['wait', () => L('Waiting', 'इंतज़ार में')], approved: ['ok', () => L('Allowed', 'अनुमति दी')], rejected: ['no', () => L('Refused', 'मना किया')] }, KIND = { admission: () => L('Admission', 'प्रवेश'), student_edit: () => L('Correction', 'सुधार'), enquiry: () => L('Enquiry', 'पूछताछ') };
export async function duplicates() {
  const f = { status: '', page: 1 }, out = el('div'), may = can('duplicates.approve');
  const load = async (page = 1) => {
    f.page = page; const r = await get(`/duplicate-requests${qs(f)}`), show = (x) => (x.kind === 'enquiry' ? `#/enquiries/${x.result_id}` : `#/students/${x.result_id}`);
    out.replaceChildren(...(r.rows.length ? r.rows.map((x) => el('section.sheet', {}, el('div.bar', {}, el('h2.grow', {}, '#' + x.id + ' · ', x.title, ' ', el('span.dim.small', { style: 'font-weight:400' }, KIND[x.kind]())), stamp(ST[x.status][1](), ST[x.status][0])), found(x.matches, x.kind),
      x.filled && el('div.dl', {}, Object.entries(x.filled).map(([k, v]) => el('div', {}, el('span', {}, FL()[k]), el('b', {}, k === 'dob' ? dmy(v) : v)))), el('p', { style: 'margin-top:.6rem' }, el('b', {}, `${L('Reason', 'कारण')}: `), x.reason, el('span.dim', {}, ` – ${x.requested_name}, ${when(x.requested_at)}`)), x.decided_at && el('p', {}, el('b', {}, `${ST[x.status][1]()}: `), x.decision_note || '', el('span.dim', {}, ` – ${x.decided_name}, ${when(x.decided_at)}`)),
      el('div.bar', {}, x.status === 'pending' && may && [btn(L('Allow, save the form', 'अनुमति दें, फ़ॉर्म सेव करें'), () => ask(x.title, L('The form is saved at once, exactly as it was filled.', 'फ़ॉर्म जैसा भरा गया था वैसा ही तुरंत सेव होगा।'), L('Allow', 'अनुमति दें'), async (note0) => { const d = await api('POST', `/duplicate-requests/${x.id}/approve`, note0 ? { note: note0 } : {}); toast(d.admission_no ? `${L('Saved. Admission No.', 'सेव हुआ। प्रवेश नंबर')} ${d.admission_no}` : L('Saved', 'सेव हुआ')); await load(f.page); }, { input: L('Note (optional)', 'टिप्पणी (वैकल्पिक)'), required: false }), 'main'), btn(L('Refuse', 'मना करें'), () => ask(x.title, L('The form is not saved.', 'फ़ॉर्म सेव नहीं होगा।'), L('Refuse', 'मना करें'), async (t) => { await api('POST', `/duplicate-requests/${x.id}/reject`, { note: t }); await load(f.page); }, { danger: true, input: L('Reason', 'कारण') }), 'danger')], x.status === 'approved' && x.result_id && el('a', { href: show(x) }, L('Open the record', 'रिकॉर्ड खोलें'))))) : [note('', L('Nothing is waiting here.', 'यहाँ कुछ इंतज़ार में नहीं है।'))]), pager(r, load));
  };
  await load(); return el('div', {}, head(L('Duplicate data', 'डुप्लीकेट डेटा'), may ? L('Look at both records, then allow or refuse.', 'दोनों रिकॉर्ड देखें, फिर अनुमति दें या मना करें।') : L('Forms you sent for permission.', 'आपके अनुमति के लिए भेजे फ़ॉर्म।')), el('div', { style: 'max-width:240px;margin-bottom:1rem' }, box(L('Status', 'स्थिति'), select(Object.entries(ST).map(([id, s]) => ({ id, label: s[1]() })), '', { onchange: (e) => { f.status = e.target.value; load(); } }, L('All', 'सभी')))), out);
}

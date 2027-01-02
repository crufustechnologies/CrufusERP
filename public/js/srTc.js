import { api, get, can, options, download, qs, dmy, el, L } from './core.js';
import { head, note, tabs, table, pager, btn, ask, formModal, stamp, printView, toast, ic, empty as none, person } from './ui.js';
import { STATUS } from './students.js';

const issueLabel = () => L('Give TC', 'TC दें');
const cancelLabel = () => L('Cancel TC', 'TC रद्द करें');

async function issue(s, refresh) {
  const [reasons, conduct] = await Promise.all([options('tc_reason'), options('conduct')]);
  formModal(L(`Give a TC to ${s.name_en} (SR ${s.sr_no})`, `${s.name_en} को TC दें (SR ${s.sr_no})`), [
    { k:'reason_id', label:L('Reason for leaving','छोड़ने का कारण'), type:'select', options:reasons, num:true, req:true },
    { k:'conduct_id', label:L('Conduct','आचरण'), type:'select', options:conduct, num:true },
    { k:'leaving_date', label:L('Leaving date','छोड़ने की तारीख'), type:'date', help:L('Leave empty to use the date of the TC','खाली रखने पर जारी करने की तारीख') },
    { k:'issue_date', label:L('Date of the TC','TC की तारीख'), type:'date', help:L('Leave empty for today','खाली रखने पर आज') },
    { k:'remarks', label:L('Remarks','टिप्पणी'), type:'textarea', cls:'wide' }
  ], {}, issueLabel(), async values => {
    const data = Object.fromEntries(Object.entries(values).filter(([,v]) => v != null && v !== ''));
    const t = await api('POST','/tc',{ ...data, student_id:s.student_id });
    toast(L('TC given. Open "TCs given" to print','TC जारी हुआ। प्रिंट के लिए "दिए गए TC" खोलें') + ' (' + t.tc_no + ')');
    await refresh();
  }, { intro:L('The student is marked as left at once, and the student login closes. You can cancel a TC later if it was a mistake.', 'TC देते ही विद्यार्थी "छोड़ दिया" हो जाएगा और उसका लॉगिन बंद हो जाएगा। गलती हो तो TC बाद में रद्द कर सकते हैं।') });
}

function cancel(t, refresh) {
  ask(L(`Cancel TC ${t.tc_no}?`, `TC ${t.tc_no} रद्द करें?`), `${t.name_en}, SR ${t.sr_no}. ` + L('This restores the previous student status. This TC will stay in the history and can no longer be printed.', 'विद्यार्थी की पिछली स्थिति वापस आ जाएगी। यह TC विवरण में रहेगा और दोबारा प्रिंट नहीं होगा।'), cancelLabel(), async reason => {
    await api('POST','/tc/' + t.id + '/cancel',{reason});
    toast(L('TC cancelled','TC रद्द हुआ'));
    await refresh();
  }, { danger:true, input:L('Cancellation reason (at least 3 characters)','रद्द करने का कारण (कम से कम 3 अक्षर)') });
}

async function records(history, openHistory, initial = '') {
  const search = el('input',{'aria-label':L('Search','खोजें'), type:'search', placeholder:L('SR No., student ID, name, father or TC No.','SR नंबर, छात्र आईडी, नाम, पिता या TC नंबर') });
  const results = el('div');
  search.value = initial;
  let term = initial, turn = 0;
  const columns = [
    { t:L('SR No.','SR नंबर'), v:r=>el('b',{},r.sr_no) },
    { t:L('Student','विद्यार्थी'), v:r=>person(r.name_en,r.student_code,can('students.view') ? '#/students/'+r.student_id : null) },
    { t:L('Family & dates','परिवार और तारीखें'), v:r=>el('details',{},
      el('summary',{},r.father_name || L('View details','विवरण देखें')),
      el('div',{},L('Father','पिता')+': '+(r.father_name || '–')),
      el('div',{},L('Mother','माता')+': '+(r.mother_name || '–')),
      el('div',{},L('Born','जन्म')+': '+(dmy(r.dob) || '–')),
      el('div',{},L('Admission','प्रवेश')+': '+(dmy(r.admission_date) || '–'))) },
    ...history ? [
      { t:L('TC No.','TC नंबर'), v:r=>r.tc_no },
      { t:L('Leaving date','छोड़ने की तारीख'), v:r=>dmy(r.leaving_date) },
      { t:L('Given','दिया गया'), v:r=>dmy(r.issue_date) },
      { t:L('Copies','प्रतियाँ'), v:r=>String(r.print_count) },
      { t:L('Status','स्थिति'), v:r=>r.cancelled_at ? el('div',{},stamp(L('Cancelled','रद्द'),'no'),el('div',{},r.cancel_reason)) : stamp(L('Given','दिया गया'),'ok') }
    ] : [
      { t:L('Class','कक्षा'), v:r=>r.classes.length ? el('details',{},
        el('summary',{},r.classes.at(-1).class || L('Class history','कक्षाएँ')),
        r.classes.map(c=>el('div.nowrap',{},c.session+': '+(c.class || '–')))) : '–' },
      { t:L('Status','स्थिति'), v:r=>stamp(STATUS[r.status_code][1](),STATUS[r.status_code][0]) },
      { t:L('TC No.','TC नंबर'), v:r=>r.tc_no }
    ],
    { t:'', v:r=>{
      const refresh = () => load(current);
      if (!history) {
        if (r.tc_no) return btn(L('View TC','TC देखें'),()=>openHistory(r.tc_no),'small');
        if (r.status_code === 'left' || !can('sr_tc.add')) return '–';
        return btn(issueLabel(),()=>issue(r,refresh),'small main');
      }
      if (r.cancelled_at) return '';
      return el('div.bar',{},
        can('sr_tc.print') && btn(r.print_count ? L('Print duplicate TC','TC की दूसरी प्रति प्रिंट करें') : L('Print TC','TC प्रिंट करें'),async()=>{
          await printView('/tc/'+r.id+'/print','TC '+r.tc_no);
          await refresh();
        },'small'),
        can('sr_tc.delete') && btn(cancelLabel(),()=>cancel(r,refresh),'small danger'));
    }}
  ];
  let current = 1;
  async function load(page=1) {
    const request = ++turn;
    const result = await get((history ? '/tc' : '/sr-register')+qs({q:term,page}));
    if (request !== turn) return;
    current = page;
    const empty = term ? L('No match. Check the spelling or clear the search.', 'नाम या नंबर जाँचें या खोज हटाएँ।')
      : history ? L('Issued certificates will appear here.', 'जारी किए गए TC यहाँ दिखेंगे।')
      : L('Verified admissions will appear here automatically.', 'सत्यापित प्रवेश यहाँ अपने आप दिखेंगे।');
    results.replaceChildren(table(columns,result.rows,{empty:none(term ? L('No match','कुछ नहीं मिला') : history ? L('No TC yet','अभी कोई TC नहीं') : L('The register is empty','रजिस्टर खाली है'),empty,null,term ? 'search' : 'book-user')}),pager(result,load));
  }
  const find = btn(ic('search', L('Search','खोजें')),()=>{ term=search.value.trim(); return load(); },'main');
  search.onkeydown = e=>{ if (e.key==='Enter') find.click(); };
  await load();
  const clear = btn(L('Show all','सभी देखें'),()=>{ search.value=''; find.click(); });
  return el('div',{},note('', history
    ? L('Find the TC by number or name. The second print is marked as a duplicate.', 'नंबर या नाम से TC खोजें। दूसरी बार प्रिंट पर दूसरी प्रति लिखा आएगा।')
    : L('Each verified student appears once. Open the family details to check the correct student before giving a TC.', 'हर सत्यापित छात्र की एक प्रविष्टि है। TC देने से पहले परिवार का विवरण खोलकर पहचान मिलाएँ।')),
    el('div.bar',{style:'margin-bottom:1rem'},el('div.grow',{style:'flex-basis:260px'},search),find,clear,
    !history && can('sr_tc.print') && btn(ic('printer', L('Print register','रजिस्टर प्रिंट')),()=>printView('/sr-register/print'+qs({q:term}),'SR')),
    !history && can('sr_tc.export') && btn(ic('download', L('Download Excel','Excel डाउनलोड करें')),()=>download('/sr-register/export'+qs({q:term}),'SR.xlsx'))),results);
}

export function srTc() {
  let number = '';
  const openHistory = tc => {
    number = tc;
    panel.querySelectorAll('[role=tab]')[1].click();
  };
  const panel = tabs([
    {t:L('Find a student & give TC','विद्यार्थी खोजें और TC दें'),show:()=>records(false,openHistory)},
    {t:L('TCs given','दिए गए TC'),show:()=>{
      const selected = number;
      number = '';
      return records(true,null,selected);
    }}
  ]);
  return el('div',{},head(L('Student register & TC','छात्र रजिस्टर और TC'),L('The school gives each student a register number (SR) at verification. A Transfer Certificate (TC) records when they leave.', 'सत्यापन पर स्कूल रजिस्टर नंबर (SR) मिलता है। स्कूल छोड़ने पर स्थानांतरण प्रमाण पत्र (TC) दिया जाता है।')),
    panel);
}

import { state, api, get, el, L, dmy } from './core.js'
import { head, table, pager, note, btn, link, ic, empty, person, toast, dateInput, quickCheck } from './ui.js'

export const allowed = key => state.me?.permissions?.[key] === 'all'
const books = {
  diary: ['Diary','डायरी'],
  marksheet: ['Marksheet','अंकपत्र'],
  tc: ['TC','टीसी']
}
function dayField(title, iso, optional) {
  const control = dateInput(iso, null, { required: !optional })
  return {control, label:el('label',{},el('span',{},title,optional && el('span.optional',{},' '+L('(optional)','(वैकल्पिक)'))),control)}
}
function input(title, props = {}) {
  const control = el('input', { required:true, maxLength:100, ...props })
  return {control, label:el('label',{},el('span',{},title),control)}
}
function submit(title, action) {
  const save = el('button.btn.main',{type:'submit'},title)
  const message = el('div',{role:'status'})
  const form = el('form.record-form',{onsubmit:async event => {
    event.preventDefault()
    save.disabled = true
    try {
      message.replaceChildren()
      await action()
    } catch (error) {
      message.replaceChildren(note('bad',error.message))
    } finally {
      save.disabled = false
    }
  }},save,message)
  return form
}
export async function records(report = false) {
  const definitions = await get('/registers')
  const list = el('section.sheet.record-list')
  const page = el('div',{},head(report ? L('Register reports','रजिस्टर रिपोर्ट') : L('Registers','रजिस्टर'),
    report ? L('Choose a register and dates to count and review entries for this academic year.','इस सत्र की प्रविष्टियाँ देखने और गिनने के लिए रजिस्टर और तारीख चुनें।')
      : L('Choose what you handed out, or open a custom register.','वितरित वस्तु चुनें या अपना रजिस्टर खोलें।'),
    link(report ? ic('notebook-pen',L('Add entries','प्रविष्टि जोड़ें')) : ic('chart-column',L('View reports','रिपोर्ट देखें')),report ? '#/registers' : '#/reports')))
  const choices = el('select',{'aria-label':L('Register','रजिस्टर')})
  for (const [key,title] of Object.entries(books)) {
    if (allowed(key === 'tc' ? 'sr_tc.view' : 'students.view')) choices.append(el('option',{value:key},L(...title)))
  }
  for (const book of definitions) choices.append(el('option',{value:book.id},book.title))
  const from = dayField(L('From','कब से'), '', true)
  const to = dayField(L('To','कब तक'), '', true)
  const editor = el('div')
  const selected = () => definitions.find(book => String(book.id) === choices.value)
  let revision = 0
  async function load(pageNumber = 1) {
    const turn = ++revision
    const book = selected()
    const params = new URLSearchParams({kind:book ? 'custom' : choices.value,page:pageNumber})
    if (book) params.set('register',book.id)
    if (from.control.iso) params.set('from',from.control.iso)
    if (to.control.iso) params.set('to',to.control.iso)
    list.replaceChildren(el('p.dim',{role:'status'},L('Loading','खुल रहा है')))
    try {
      const wrong = quickCheck('date', from.control.iso) || quickCheck('date', to.control.iso)
      if (wrong) throw Error(wrong)
      if (params.has('from') && params.has('to') && params.get('from') > params.get('to')) throw Error(L('The first date must be before the last date.','पहली तारीख आखिरी तारीख से पहले होनी चाहिए।'))
      const data = await get('/register-entries?'+params)
      if (turn !== revision) return
      const columns = [{t:L('Date','तारीख'),v:r=>dmy(r.day)}]
      if (book) book.fields.forEach((t,i)=>columns.push({t,v:r=>r.answers[i]}))
      else columns.push({t:L('Student','विद्यार्थी'),v:r=>person(r.name_en,r.student_code)},
        {t:L('Item / number','वस्तु / नंबर'),v:r=>r.item+(r.cancelled_at ? L(' (cancelled)',' (रद्द)') : '')},
        {t:L('Collected by','प्राप्तकर्ता'),v:r=>r.recipient})
      columns.push({t:L('Entered by','दर्जकर्ता'),v:r=>r.recorder})
      list.replaceChildren(el('h2',{},`${choices.selectedOptions[0].textContent}: ${data.total} ${data.total === 1 ? L('entry','प्रविष्टि') : L('entries','प्रविष्टियाँ')}`),
        table(columns,data.rows,{empty:empty(L('No entries yet','अभी कोई प्रविष्टि नहीं'),report ? L('Choose other dates or another register.','दूसरी तारीख या रजिस्टर चुनें।') : L('Save the first entry with the form above.','ऊपर के फ़ॉर्म से पहली प्रविष्टि सेव करें।'),null,'notebook-pen')}),pager(data,load))
    } catch(error) {
      if (turn === revision) list.replaceChildren(note('bad',error.message))
    }
  }
  function openBook() {
    editor.replaceChildren()
    if (!report && allowed('registers.add')) {
      editor.append(entryForm(selected(),choices.value,load))
    }
    load()
  }
  if (!report && allowed('registers.add')) {
    const title = input(L('Register name','रजिस्टर नाम'))
    const fields = input(L('Column names, separated by commas','कॉलम के नाम कॉमा से अलग करें'),{maxLength:1000,placeholder:L('Visitor, Purpose, Room','आगंतुक, उद्देश्य, कमरा')})
    const create = submit(L('Create register','रजिस्टर बनाएँ'),async()=>{
      const names = fields.control.value.split(',').map(s=>s.trim())
      if (names.some(s=>!s) || names.length>20 || new Set(names).size!==names.length) throw Error(L('Enter 1–20 distinct columns','1–20 अलग कॉलम लिखें'))
      const result = await api('POST','/registers',{title:title.control.value,fields:names})
      definitions.push({...result,title:title.control.value,fields:names})
      choices.append(el('option',{value:result.id},title.control.value))
      choices.value = result.id
      toast(L('Register created','रजिस्टर बन गया'))
      create.reset()
      create.closest('details').open = false
      openBook()
    })
    create.prepend(title.label,fields.label)
    page.append(el('details.sheet',{},el('summary',{},L('Create your own register','अपना रजिस्टर बनाएँ'),el('span.dim.small',{style:'font-weight:400'},L('for visitors, keys, sports items and so on','आगंतुक, चाबी, खेल सामान आदि के लिए'))),create))
  }
  choices.onchange = openBook
  from.control.onchange = to.control.onchange = ()=>load()
  page.append(el('div.record-form',{style:'margin-bottom:1rem'},el('label',{style:'max-width:360px'},el('span',{},L('Which register?','कौन सा रजिस्टर?')),choices),report && [from.label,to.label]),editor,list)
  if (choices.length) openBook()
  else list.append(empty(L('No registers yet','अभी कोई रजिस्टर नहीं'),L('Create your own register above.','ऊपर अपना रजिस्टर बनाएँ।'),null,'notebook-pen'))
  return page
}

function entryForm(book,key,refresh) {
  const today = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Kolkata'})
  const date = dayField(L('Date','तारीख'), today)
  const fields = book ? book.fields.map(name=>input(name,{maxLength:500})) : []
  const recipient = input(L('Collected by (full name)','प्राप्तकर्ता का पूरा नाम'))
  const item = input(key==='tc' ? L('Issued TC number','जारी टीसी नंबर') : key==='marksheet' ? L('Exam or term','परीक्षा या सत्र') : L('Diary or edition','डायरी या संस्करण'))
  const search = input(key==='tc' ? L('Find issued TC by number','टीसी नंबर खोजें') : L('Student name or ID','विद्यार्थी का नाम या आईडी'),{required:false})
  const matches = el('div.record-results',{'aria-live':'polite'})
  let student = null
  let version = 0
  search.control.oninput = () => {
    version++
    student = null
    matches.replaceChildren()
  }
  async function find() {
    const turn = ++version
    student = null
    try {
      const term = search.control.value.trim()
      if (!term) throw Error(L('Enter a search term','खोज के लिए कुछ लिखें'))
      const data = await get((key==='tc'?'/tc':'/students')+'?limit=20&q='+encodeURIComponent(term))
      if (turn !== version) return
      const results = data.rows.filter(row=>!row.cancelled_at)
      matches.replaceChildren(...results.map(row=>btn(`${row.name_en}, ${row.tc_no || row.student_code}`,()=>{
        student = row.student_id || row.id
        if (key==='tc') item.control.value = row.tc_no
        matches.replaceChildren(note('ok',`${row.name_en}, ${row.tc_no || row.student_code}`))
      })))
      if (!results.length) matches.append(note('',L('Nobody found. Check the name or number.','कोई नहीं मिला। नाम या नंबर जाँचें।')))
    } catch(error) {
      if (turn === version) matches.replaceChildren(note('bad',error.message))
    }
  }
  const form = submit(L('Save entry','दर्ज करें'),async()=>{
    const wrong = quickCheck('date', date.control.iso)
    if (wrong) throw Error(wrong)
    if (!book && !student) throw Error(L('Search and select a student first','पहले विद्यार्थी खोजकर चुनें'))
    await api('POST','/register-entries',{kind:book?'custom':key,register:book?.id || null,student,
      item:item.control.value,recipient:recipient.control.value,date:date.control.iso,answers:fields.map(f=>f.control.value)})
    form.reset()
    search.control.oninput()
    toast(L('Entry saved','प्रविष्टि सेव हो गई'))
    refresh()
  })
  if (key === 'tc') item.control.readOnly = true
  form.prepend(date.label,...(book ? fields.map(f=>f.label) : [search.label,btn(ic('search',L('Find','खोजें')),find),matches,item.label,recipient.label]))
  return el('section.sheet',{},el('h2',{},L('New entry','नई प्रविष्टि')),form)
}

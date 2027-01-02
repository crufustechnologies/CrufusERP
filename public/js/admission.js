/** Admission form. Drawn from the form setup of the school for the chosen class. Also used to correct a record. */
import { state, api, get, el, L, nm, can, options, qs } from './core.js';
import { guarded } from './duplicates.js';
import { feeBox, printReceipt } from './fees.js';
import { btn, link, head, note, select, box, toast, debounce, dateInput, ask, ic, icon, term, star, fieldError, clearError, quickCheck, empty } from './ui.js';

const ADDR = () => [['house_no', L('House no.', 'मकान नंबर')], ['landmark', L('Landmark', 'पहचान चिह्न')], ['village', L('Village / Mohalla', 'गाँव / मोहल्ला')], ['post', L('Post', 'डाकघर')], ['block', L('Block', 'ब्लॉक')], ['tehsil', L('Tehsil', 'तहसील')], ['district', L('District', 'ज़िला')], ['state', L('State', 'राज्य')], ['country', L('Country', 'देश')], ['pincode', L('PIN code', 'पिन कोड')]];
const none = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.values(v).some((x) => !none(x)));
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const ageOf = (d) => { const [y, m, a] = d.split('-').map(Number), [Y, M, D] = today().split('-').map(Number); let n = (Y - y) * 12 + M - m; if (D < a) n--; return n < 0 ? '' : L(`${Math.floor(n / 12)} years ${n % 12} months`, `${Math.floor(n / 12)} वर्ष ${n % 12} माह`); };

/** quick = the short form at the counter: few fields, fee, admission no. The rest is filled later. */
export async function admission(id, { quick = false, keepClass = null } = {}) {
  const params = new URLSearchParams(location.hash.split('?')[1] || ''), enqId = !id && params.get('enquiry');
  if (!state.sessionId) return note('bad', L('Add an academic year first. Go to School setup, then Academic years.', 'पहले शैक्षणिक सत्र जोड़ें। "स्कूल की तैयारी" में "शैक्षणिक सत्र" खोलें।'));
  const [cls, old, enq] = await Promise.all([options('class'), id ? get(`/students/${id}`) : null, enqId ? get(`/enquiries/${enqId}`) : null]), e = old?.enrollment, before = old ? old.values : {};
  const v = old ? structuredClone(old.values) : { admission_date: today(), ...(enq ? { name_en: enq.student_name, father_name: enq.father_name || undefined, mobile: enq.mobile } : {}) };
  const place = { class_id: e?.class_id || enq?.class_id || Number(params.get('class')) || keepClass, section_id: e?.section_id || null, stream_id: e?.stream_id || null, subject_group_id: e?.subject_group_id || null, subject_ids: [...(e?.subject_ids || [])], roll_no: e?.roll_no ?? null, is_new: e ? e.is_new : true };
  const again = {}, box1 = el('div'), body = el('div'), msg = el('div', { role: 'alert' }); let fields = [], turn = 0; const money = quick && can('fees.add') ? await feeBox(place.class_id) : null;

  // ----- class, section, subjects -----
  async function drawPlace() {
    const c = place.class_id, [sec, str, grp] = c ? await Promise.all([options('section', { class_id: c }), options('stream', { class_id: c }), options('subject_group', { class_id: c })]) : [[], [], []], keep = (k, l) => { if (place[k] && !l.some((x) => x.id === place[k])) place[k] = null; }; keep('section_id', sec); keep('stream_id', str); keep('subject_group_id', grp);
    const g = grp.find((x) => x.id === place.subject_group_id), slots = g?.extra?.slots || [], subj = c ? await options('subject', { class_id: c }) : [], fixed = old && old.status_code !== 'pending';
    if (slots.length) place.subject_ids = slots.map((s, n) => (s.includes(place.subject_ids[n]) ? place.subject_ids[n] : s.length === 1 ? s[0] : null)); else place.subject_ids = place.subject_ids.filter((i) => subj.some((s) => s.id === i));
    box1.replaceChildren(el('section.sheet', {}, el('h2', {}, quick ? L('Class', 'कक्षा') : L('Class and subjects', 'कक्षा और विषय')), el('div.grid', {},
      box(L('Class', 'कक्षा'), select(cls, c, { id: 'class', disabled: fixed, onchange: async (x) => { place.class_id = Number(x.target.value) || null; place.subject_ids = []; await drawPlace(); await drawForm(); if (money) await money.setClass(place.class_id); } }), { required: true, help: fixed ? L('Use More, then Change class, on the student page', 'विद्यार्थी के पेज पर "कक्षा बदलें" से बदलें') : null }), box(L('Section', 'सेक्शन'), select(sec, place.section_id, { onchange: (x) => { place.section_id = Number(x.target.value) || null; } }, L('No section', 'कोई सेक्शन नहीं'))),
      box(L('New / old', 'नया / पुराना'), select([{ id: 'true', label: L('New', 'नया') }, { id: 'false', label: L('Old', 'पुराना') }], String(place.is_new), { onchange: (x) => { place.is_new = x.target.value === 'true'; } }, null)), old && box(L('Year of admission', 'प्रवेश का सत्र'), el('input', { value: old.admission_session, disabled: true })),
      !quick && box(L('Roll no.', 'रोल नंबर'), el('input', { type: 'number', min: '1', value: String(place.roll_no ?? ''), oninput: (x) => { place.roll_no = Number(x.target.value) || null; } }), { help: L('Leave empty for the next number', 'अगला नंबर पाने के लिए खाली छोड़ें') }), str.length > 0 && Number(cls.find((x) => x.id === c)?.code) >= 11 && box(L('Stream', 'वर्ग'), select(str, place.stream_id, { onchange: (x) => { place.stream_id = Number(x.target.value) || null; } })),
      !quick && grp.length > 0 && box(L('Subject group', 'विषय समूह'), select(grp, place.subject_group_id, { onchange: (x) => { place.subject_group_id = Number(x.target.value) || null; place.subject_ids = []; drawPlace(); } }), { help: g ? [g.extra.group_code && `${L('Code', 'कोड')} ${g.extra.group_code}`, slots.length && L(`${slots.length} subjects`, `${slots.length} विषय`)].filter(Boolean).join(', ') : null }),
      !quick && slots.map((s, n) => box(L(`Subject ${n + 1}`, `विषय ${n + 1}`), select(subj.filter((x) => s.includes(x.id)), place.subject_ids[n], { onchange: (x) => { place.subject_ids[n] = Number(x.target.value) || null; } }))))));
  }

  // ----- one field -----
  const listOf = (f) => options(f.master_type, f.parent_field && v[f.parent_field] ? { parent_id: v[f.parent_field] } : {});
  async function control(f, s) {
    const k = f.field_key, set = (x) => { if (none(x)) delete v[k]; else v[k] = x; update(k); }, val = v[k];
    if (f.field_type === 'auto') return el('output.auto', {});
    if (f.field_type === 'textarea') return el('textarea', { oninput: (x) => set(x.target.value.trim()) }, val || '');
    if (f.field_type === 'yesno') return select([{ id: 'true', label: L('Yes', 'हाँ') }, { id: 'false', label: L('No', 'नहीं') }], val === undefined ? '' : String(val), { onchange: (x) => set(x.target.value === '' ? null : x.target.value === 'true') });
    if (f.field_type === 'select') { const l = await listOf(f), cur = val && !l.some((x) => x.id === val) ? [{ id: val, label: old?.display?.[k] || String(val) }] : []; if (val === undefined && !old && !s?.if_applicable) { const d = l.find((x) => x.is_default); if (d) v[k] = d.id; } return select([...cur, ...l], v[k], { onchange: (x) => set(Number(x.target.value) || null) }); }
    if (f.field_type === 'multiselect') { const l = await listOf(f), have = new Set(val || []); return el('div.checks', {}, l.map((i) => el('label.check', {}, el('input', { type: 'checkbox', checked: have.has(i.id), onchange: (x) => { if (x.target.checked) have.add(i.id); else have.delete(i.id); set([...have]); } }), nm(i)))); }
    if (f.field_type === 'address') return address(f, set);
    if (f.field_type === 'students') return siblings(f, set);
    if (f.field_type === 'date') return dateInput(val, set);
    const digits = { aadhaar: 12, mobile: 10, udise_pen: 11, apaar: 12 }[f.field_type === 'text' ? k : f.field_type];
    const i = el('input', { type: { number: 'number', email: 'email' }[f.field_type] || 'text', step: 'any', inputmode: digits ? 'numeric' : null, maxlength: digits ? String(digits) : null, autocomplete: 'off', value: String(val ?? ''), oninput: (x) => { let t = x.target.value; if (digits && /\D/.test(t)) { t = t.replace(/\D/g, ''); x.target.value = t; } set(t.trim() === '' ? null : f.field_type === 'number' ? Number(t) : t.trim()); } });
    if (['aadhaar', 'udise_pen', 'apaar'].includes(k)) i.addEventListener('change', () => twin(k, i)); // already registered?
    return i;
  }
  async function twin(k, i) {
    const w = i.closest('.f'); w.querySelector('.twin')?.remove(); if (!v[k] || v[k] === before[k]) return;
    try { const r = await get(`/students/lookup${qs({ [k]: v[k] })}`), s = r.students.find((x) => String(x.id) !== String(id)); if (s) w.append(el('div.twin.small', { class: r.blocks_new_admission ? 'err' : 'dim' }, r.blocks_new_admission ? L('Already registered: ', 'पहले से पंजीकृत: ') : L('Old record: ', 'पुराना रिकॉर्ड: '), el('a', { href: `#/students/${s.id}`, target: '_blank' }, `${s.name_en}, ${L('father', 'पिता')} ${s.father_name || '–'}, ID ${s.student_code}`))); } catch { /* the server checks again on save */ }
  }
  async function address(f, set) {
    const vill = await options('village'), a = { ...(v[f.field_key] || {}) }, wrap = el('fieldset'), own = f.field_key !== 'permanent_address' && fields.some((x) => x.field_key === 'permanent_address');
    const push = () => set(Object.fromEntries(Object.entries(a).filter(([, x]) => !none(x) && x !== false)));
    const draw = () => { const auto = !!a.village_id; wrap.replaceChildren(el('legend', {}, nm(f)), own ? el('label.check', {}, el('input', { type: 'checkbox', checked: !!a.same_as_permanent, onchange: (x) => { for (const k of Object.keys(a)) delete a[k]; if (x.target.checked) a.same_as_permanent = true; push(); draw(); } }), L('Same as permanent address', 'स्थायी पते जैसा ही')) : '',
      a.same_as_permanent ? '' : el('div.grid', {}, vill.length > 0 && box(L('Choose village', 'गाँव चुनें'), select(vill, a.village_id, { onchange: async (x) => { a.village_id = Number(x.target.value) || null; for (const k of ['village', 'post', 'block', 'tehsil', 'district', 'state', 'country', 'pincode']) delete a[k]; if (a.village_id) { const p = await get(`/masters/village/items/${a.village_id}/path`); for (const i of p) a[i.type_code] = i.name_en; if (p[0].extra.post) a.post = p[0].extra.post; if (p[0].extra.pincode) a.pincode = String(p[0].extra.pincode); } push(); draw(); } }, L('Not in the list, type below', 'सूची में नहीं, नीचे लिखें'))),
        ADDR().map(([k, t]) => box(t, el('input', { value: a[k] || '', disabled: auto && !['house_no', 'landmark'].includes(k) && !(['post', 'pincode'].includes(k) && !a[k]), maxlength: k === 'pincode' ? '6' : '200', oninput: (x) => { a[k] = x.target.value.trim(); push(); } }))))); };
    draw(); return wrap;
  }
  function siblings(f, set) {
    const chosen = new Map((v[f.field_key] || []).map((i) => [i, `ID ${i}`])), out = el('div.bar'), hits = el('div.pick', { hidden: true });
    const draw = () => out.replaceChildren(...[...chosen].map(([i, n]) => el('span.bar', { style: 'gap:.2rem' }, n, btn(ic('trash-2', L('Remove', 'हटाएँ')), () => { chosen.delete(i); set([...chosen.keys()]); draw(); }, 'small plain')))); draw(); chosen.forEach((_, i) => get(`/students/${i}`).then((s) => { chosen.set(i, `${s.values.name_en} (${s.enrollment?.class || ''})`); draw(); }).catch(() => {}));
    return el('div', {}, out, el('input', { type: 'search', placeholder: L('Type name or Student ID', 'नाम या छात्र आईडी लिखें'), oninput: debounce(async (x) => { const t = x.target.value.trim(); hits.hidden = t.length < 2; if (hits.hidden) return; const r = await get(`/students${qs({ q: t, limit: 10 })}`); hits.replaceChildren(...r.rows.filter((s) => String(s.id) !== String(id)).map((s) => el('div.check', {}, btn(L('Choose', 'चुनें'), () => { chosen.set(s.id, `${s.name_en} (${s.class})`); set([...chosen.keys()]); hits.hidden = true; draw(); }, 'small'), `${s.name_en}, ${s.father_name || ''}, ${s.class} ${s.section || ''}`))); }) }), hits);
  }

  // ----- the whole form -----
  const visible = (f) => !f.show_if || (f.show_if.in ? f.show_if.in.includes(v[f.show_if.field]) : v[f.show_if.field] === f.show_if.equals), nodes = new Map();
  async function drawForm() {
    const mine = ++turn; body.replaceChildren(); fields = []; nodes.clear(); if (!place.class_id) { body.replaceChildren(el('section.sheet', {}, empty(L('Choose the class first', 'पहले कक्षा चुनें'), L('The form for that class opens here. Each class can ask for different details.', 'उस कक्षा का फ़ॉर्म यहाँ खुलेगा। हर कक्षा में अलग जानकारी माँगी जा सकती है।'), null, 'clipboard-list'))); return; }
    let { sections, documents } = await get(`/forms/admission?class_id=${place.class_id}`); if (quick) sections = [{ label_en: 'Student', label_hi: 'विद्यार्थी', fields: sections.flatMap((s) => s.fields.filter((f) => f.is_quick || f.field_key === 'name_en')).map((f) => ({ ...f, retype: false })) }];
    fields = sections.flatMap((s) => s.fields); const out = [];
    for (const s of sections) {
      const cells = await Promise.all(s.fields.map(async (f) => { const c = await control(f, s), wide = ['address', 'students', 'textarea', 'multiselect'].includes(f.field_type), label = [term(nm(f)), f.is_required && star()];
        const n = f.field_type === 'address' ? el('div.f.wide', {}, c) : el(['multiselect', 'students'].includes(f.field_type) ? 'div.f' : 'label.f', { class: wide ? 'wide' : '' }, el('span', {}, label), c, f.help_en && el('small.help', {}, f.help_en));
        if (f.retype) { const r = el('input', { value: String(v[f.field_key] ?? ''), autocomplete: 'off', onpaste: (x) => x.preventDefault(), 'aria-label': `${nm(f)} ${L('again', 'दोबारा')}`, oninput: (x) => { again[f.field_key] = x.target.value.trim(); } }); again[f.field_key] = String(v[f.field_key] ?? ''); n.append(el('span.again', {}, L('Type it again to be sure', 'पक्का करने के लिए दोबारा टाइप करें')), r); }
        nodes.set(f.field_key, { f, n, c, s }); if (!['address', 'students', 'multiselect'].includes(f.field_type)) { const i = n.querySelector('input,select,textarea'); if (i) { i.setAttribute('aria-label', nm(f)); if (f.is_required) i.setAttribute('aria-required', 'true'); } n.addEventListener('change', (x) => { if (x.target !== nodes.get(f.field_key)?.c) return; const m = problem(f); if (m) fieldError(n, m); }); } return n; }));
      const maybe = s.if_applicable && el('p.dim', {}, L('Fill this only if it applies to the student. Otherwise go to the next step.', 'यह विद्यार्थी पर लागू हो तभी भरें। नहीं तो अगले चरण पर जाएँ।'));
      out.push({ title: nm(s), fields: s.fields, optional: s.if_applicable, node: el('section.sheet', {}, !quick && el('p.step-count'), el('h2', {}, nm(s)), maybe, el('div.grid', {}, cells)) });
    }
    if (mine !== turn) return;
    const papers = documents.length && !old && !quick ? note('', L('You attach the documents after saving: ', 'दस्तावेज़ सेव करने के बाद जोड़ें: '), documents.map((d) => `${nm(d)}${d.required ? L(' (needed)', ' (ज़रूरी)') : ''}`).join(', ')) : '';
    if (quick) body.replaceChildren(...out.map((x) => x.node)); else stepper(out, papers); update();
  }
  /** What is wrong with a field right now; null = nothing */
  const problem = (f) => {
    const x = v[f.field_key], s = nodes.get(f.field_key)?.s;
    if (!none(x)) return quickCheck(f.field_type, x);
    if (!f.is_required || f.field_type === 'auto' || !visible(f)) return null;
    if (s?.if_applicable && !s.fields.some((y) => !none(v[y.field_key]) && v[y.field_key] !== false)) return null; // same rule as the server
    return L('Please fill this in.', 'इसे भरना ज़रूरी है।');
  };
  // ----- the full form, one part at a time (or all on one page for a fast clerk) -----
  let steps = [], at = 0, paintSteps = () => {}, goStep = () => {};
  const onePage = () => { try { return localStorage.getItem('crufus.onePage') === '1'; } catch { return false; } };
  function stepper(parts, papers) {
    steps = parts; at = Math.min(at, parts.length - 1); const list = el('ol'), pick = el('select', { 'aria-label': L('Step', 'चरण'), onchange: (e) => goStep(Number(e.target.value)) }), pages = el('div', {}, parts.map((p) => p.node)), foot = el('div.bar', { style: 'margin-bottom:1rem' });
    const need = (p) => p.fields.filter((f) => problem(f)).length, started = (p) => p.fields.some((f) => f.field_type !== 'auto' && !none(v[f.field_key]));
    paintSteps = () => {
      const whole = onePage(), rows = parts.map((p, n) => { const bad = p.node.querySelector('.f.bad:not([hidden])'), left = need(p), done = !left && started(p); return { p, n, bad, left, done, word: bad ? L('Needs correction', 'सुधार चाहिए') : left ? L(`${left} still needed`, `${left} ज़रूरी बाकी`) : p.optional && !done ? L('Only if it applies', 'लागू हो तभी') : '' }; });
      list.replaceChildren(...rows.map(({ p, n, bad, done, word }) => el('li', {}, el('button', { type: 'button', class: bad ? 'fault' : done ? 'done' : '', 'aria-current': !whole && n === at ? 'step' : null, onclick: () => goStep(n) }, icon(bad ? 'triangle-alert' : done ? 'circle-check' : 'circle', 17), el('span', {}, p.title, word && el('small', {}, word))))));
      pick.replaceChildren(...rows.map(({ p, n, word }) => el('option', { value: String(n), selected: n === at }, `${n + 1}. ${p.title}${word ? ` (${word})` : ''}`)));
      parts.forEach((p, n) => { p.node.hidden = !whole && n !== at; p.node.querySelector('.step-count').textContent = whole ? '' : L(`Step ${n + 1} of ${parts.length}`, `चरण ${n + 1} / ${parts.length}`); });
      foot.replaceChildren(...(whole ? [] : [at > 0 && btn(ic('arrow-left', L('Back', 'पीछे')), () => goStep(at - 1)), at < parts.length - 1 && btn([L('Next', 'आगे'), ': ', parts[at + 1].title, icon('arrow-right')], next)].filter(Boolean)));
    };
    const next = () => { let first = null; for (const f of parts[at].fields) { const m = visible(f) && problem(f); if (m) { fieldError(nodes.get(f.field_key).n, m); first ??= nodes.get(f.field_key).n; } } if (first) { paintSteps(); first.scrollIntoView({ block: 'center' }); first.querySelector('input,select,textarea')?.focus(); return; } goStep(at + 1); };
    goStep = (n, quiet) => { at = n; paintSteps(); if (quiet) return; if (onePage()) parts[n].node.scrollIntoView({ block: 'start' }); else { const y = body.getBoundingClientRect().top; if (y < 60) window.scrollTo(0, window.scrollY + y - 76); } };
    const mode = el('label.check.small', {}, el('input', { type: 'checkbox', checked: onePage(), onchange: (e) => { try { localStorage.setItem('crufus.onePage', e.target.checked ? '1' : '0'); } catch { /* private window */ } paintSteps(); } }), L('Show everything on one page', 'सब कुछ एक पेज पर दिखाएँ'));
    body.replaceChildren(el('div.stepper', {}, el('nav.step-nav', { 'aria-label': L('Parts of the form', 'फ़ॉर्म के भाग') }, list), el('div', {}, el('div.step-pick', {}, box(L('Part of the form', 'फ़ॉर्म का भाग'), pick)), pages, foot, mode, papers)));
    paintSteps();
  }
  async function update(k) {
    queueMicrotask(() => { if (!quick) paintSteps(); });
    for (const { f, n, c } of nodes.values()) { n.hidden = !visible(f); if (f.field_type === 'auto') { const o = v[f.formula_of?.obtained], m = v[f.formula_of?.max], pc = o !== undefined && m ? Math.round((o / m) * 10000) / 100 : null; c.value = f.formula === 'age' ? (v.dob ? ageOf(v.dob) : '') : f.formula === 'percentage' ? pc ?? '' : f.formula === 'division' ? (pc === null ? '' : pc >= 60 ? 'First' : pc >= 45 ? 'Second' : pc >= 33 ? 'Third' : 'Fail') : f.formula === 'sex_code' && v.gender ? (await options('gender')).find((g) => g.id === v.gender)?.extra.sex_code || '' : ''; } }
    // pickup point -> route and KM by themselves
    if (k === 'pickup_point' && v.pickup_point && nodes.has('transport_route')) {
      const p = (await options('stop')).find((i) => i.id === v.pickup_point); if (p) { const set = async (key, val) => { const x = nodes.get(key); if (!x || val === undefined || val === null) return; v[key] = val; const c = await control(x.f, x.s); x.c.replaceWith(c); x.c = c; }; await set('transport_route', p.parent_id); await set('transport_distance', p.extra.distance_km); }
    }
    // class 10 / 12 marks -> result
    const mk = k?.match(/^(class1[02]_(?:first|second)_)(?:max|obtained)_marks$/);
    if (mk && nodes.has(`${mk[1]}result`)) { const m = v[`${mk[1]}max_marks`], o = v[`${mk[1]}obtained_marks`], x = nodes.get(`${mk[1]}result`); if (m && o !== undefined && o <= m) { const w = (await options('result_status')).find((i) => i.code === ((o / m) * 100 >= 33 ? 'pass' : 'fail')); if (w && (v[x.f.field_key] === undefined || x.auto === v[x.f.field_key])) { v[x.f.field_key] = w.id; x.auto = w.id; const c = await control(x.f, x.s); x.c.replaceWith(c); x.c = c; } } }
    if (k) for (const x of nodes.values()) if (x.f.parent_field === k) { delete v[x.f.field_key]; const c = await control(x.f, x.s); x.c.replaceWith(c); x.c = c; }
  }
  const fault = (k, m) => { const x = nodes.get(k); if (!x) return false; fieldError(x.n, m); return x.n; };
  /** Shows the step of the first wrong field and puts the cursor there */
  const reveal = (n) => { const p = steps.findIndex((x) => x.node.contains(n)); if (p >= 0) goStep(p, true); n.scrollIntoView({ block: 'center' }); n.querySelector('input,select,textarea')?.focus({ preventScroll: true }); };
  async function save() {
    msg.replaceChildren(); body.querySelectorAll('.f.bad').forEach(clearError); if (!place.class_id) return toast(L('Choose the class', 'कक्षा चुनें'), true);
    const keys = fields.filter((f) => f.field_type !== 'auto' && visible(f)), values = Object.fromEntries(keys.filter((f) => !none(v[f.field_key])).map((f) => [f.field_key, v[f.field_key]])); let first = null;
    for (const f of keys) { const w = f.retype && (v[f.field_key] ?? '') !== (again[f.field_key] ?? '') && String(v[f.field_key] ?? '') !== String(before[f.field_key] ?? '') && fault(f.field_key, L('The two numbers are different', 'दोनों नंबर अलग हैं')); if (w) first ??= w; }
    if (!old) for (const f of keys) { const m = !nodes.get(f.field_key).n.classList.contains('bad') && problem(f); if (m) { const w = fault(f.field_key, m); first ??= w; } }
    if (first) { toast(L('Please correct the marked fields.', 'निशान वाले खाने सुधारें।'), true); return reveal(first); }
    const p = { ...place, subject_ids: place.subject_ids.filter(Boolean) };
    try {
      if (!old) {
        const b = { ...p, values, ...(enq ? { enquiry_id: enq.id } : {}), ...(quick ? { quick: true } : {}) }, fee = money?.read(); if (fee) b.fee = fee;
        const r = await guarded('admission', b, (x) => api('POST', '/students', { ...b, ...x }), { onSent: () => { location.hash = '#/duplicates'; } }); if (!r) return;
        if (quick) return finished(r); toast(L('Admission saved. Now attach the documents.', 'प्रवेश सेव हुआ। अब दस्तावेज़ जोड़ें।')); location.hash = `#/students/${r.id}`;
      }
      else { const d = {}; for (const f of fields.filter((x) => x.field_type !== 'auto')) { const k = f.field_key, n = visible(f) ? v[k] : undefined; if (JSON.stringify(n ?? null) !== JSON.stringify(before[k] ?? null)) d[k] = n ?? null; } if (old.status_code !== 'pending') delete p.class_id; const b = { ...p, values: d }; if (!await guarded('student_edit', b, (x) => api('PUT', `/students/${id}`, { ...b, ...x }), { student_id: Number(id), onSent: () => { location.hash = '#/duplicates'; } })) return; toast(L('Changes saved', 'बदलाव सेव हुए')); location.hash = `#/students/${id}`; }
    } catch (x) {
      if (Array.isArray(x.details)) for (const d of x.details) { const w = fault(d.field, d.message); if (w) first ??= w; else msg.append(note('bad', `${d.label || d.field}: ${d.message}`)); }
      if (x.details?.student) { const s = x.details.student; msg.append(note('bad', x.message, ' ', el('a', { href: `#/students/${s.id}`, target: '_blank' }, L('Open the record', 'रिकॉर्ड खोलें')))); }
      if (!first && !msg.children.length) msg.append(note('bad', x.message)); if (first) reveal(first); else msg.scrollIntoView({ block: 'center' }); toast(first ? L('Please correct the marked fields.', 'निशान वाले खाने सुधारें।') : x.message, true);
    }
  }
  body.addEventListener('input', (x) => { const n = x.target.closest('.f.bad'); if (n) { clearError(n); if (!quick) paintSteps(); } });
  const root = el('div');
  function finished(r) {
    const again = async () => { root.replaceWith(await admission(null, { quick: true, keepClass: place.class_id })); window.scrollTo(0, 0); };
root.replaceChildren(head(L('Admission saved', 'प्रवेश सेव हो गया')), el('section.sheet', {}, el('p.dim', { style: 'margin:0' }, L('Admission No.', 'प्रवेश नंबर')), el('p.bignum', {}, r.admission_no), el('p', {}, el('b', {}, v.name_en), r.receipt ? `, ${L('receipt', 'रसीद')} ${r.receipt.receipt_no}, ₹${r.receipt.total.toLocaleString('en-IN')}` : `, ${L('no fee taken', 'शुल्क नहीं लिया')}`), el('p', { style: 'color:var(--text-2)' }, L('Next: fill the rest of the form. The SR No. comes after that, when the admission is verified.', 'आगे: बाकी फ़ॉर्म भरें। SR नंबर पूरा फ़ॉर्म भरने और सत्यापन के बाद मिलेगा।')),
      el('div.actions', {}, r.receipt && can('fees.print') && btn(ic('printer', L('Print receipt', 'रसीद प्रिंट करें')), () => printReceipt(r.receipt.id, r.receipt.receipt_no), 'main'), btn(ic('user-plus', L('Next student', 'अगला विद्यार्थी')), again, r.receipt ? '' : 'main'), can('students.edit') && link(L('Fill the rest now', 'बाकी फ़ॉर्म अभी भरें'), `#/admission/${r.id}`), link(L('Open student', 'विद्यार्थी खोलें'), `#/students/${r.id}`)))); window.scrollTo(0, 0);
  }
  await drawPlace(); await drawForm();
  const again0 = () => ask(L('Clear the form?', 'फ़ॉर्म खाली करें?'), L('Everything typed here will be lost.', 'यहाँ लिखा सब कुछ हट जाएगा।'), L('Clear form', 'फ़ॉर्म खाली करें'), () => { location.hash = '#/home'; setTimeout(() => { location.hash = quick ? '#/quick' : '#/admission'; }, 50); }, { danger: true });
  const year = `${L('Academic year', 'सत्र')} ${state.me.sessions.find((s) => s.id === state.sessionId)?.name || ''}${enq ? `, ${L('from enquiry', 'पूछताछ से')} ${enq.enquiry_no}` : ''}`;
  root.append(head(quick ? L('Quick admission', 'त्वरित प्रवेश') : old ? L(`Edit: ${old.values.name_en}`, `सुधारें: ${old.values.name_en}`) : L('New admission', 'नया प्रवेश'), old ? `${L('Student ID', 'छात्र आईडी')} ${old.student_code}` : quick ? `${L('Only a few details are needed now. The rest can be filled later.', 'अभी थोड़ी जानकारी काफ़ी है। बाकी बाद में भर सकते हैं।')} ${year}` : year, !old && (quick ? link(ic('clipboard-list', L('Use the full form', 'पूरा फ़ॉर्म लें')), '#/admission') : link(ic('zap', L('Use the quick form', 'छोटा फ़ॉर्म लें')), '#/quick'))), box1, body, money ? el('section.sheet', {}, el('h2', {}, L('Admission fee', 'प्रवेश शुल्क')), money.node) : '', msg,
    el('div.sticky.bar', {}, btn(ic('save', old ? L('Save changes', 'बदलाव सेव करें') : quick ? (money ? L('Save and take fee', 'सेव करें और शुल्क लें') : L('Save admission', 'प्रवेश सेव करें')) : L('Save admission', 'प्रवेश सेव करें')), save, 'main'), old ? link(L('Cancel', 'रद्द करें'), `#/students/${id}`) : btn(L('Clear form', 'फ़ॉर्म खाली करें'), again0, 'plain'), el('span.dim.small', {}, star(), ' ', L('must be filled', 'भरना ज़रूरी है')))); return root;
}

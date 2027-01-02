/** Master Engine screens: one screen for every list; org = common lists of a group */
import { state, api, get, el, L, nm, can, qs, download, forget } from './core.js';
import { btn, link, head, note, stamp, table, pager, select, box, modal, form, formModal, ask, toast, debounce, printView, changed, tabs } from './ui.js';
import { masterGrid } from './masterGrid.js';
import { reload, openSchool } from './app.js';

const G = { student: ['Student', 'विद्यार्थी'], address: ['Address', 'पता'], academic: ['Academic', 'शैक्षणिक'], exam: ['Exam', 'परीक्षा'], fee: ['Fees', 'शुल्क'], staff: ['Staff', 'कर्मचारी'], other: ['Other', 'अन्य'], custom: ['Our own lists', 'हमारी अपनी सूचियाँ'] };
const api0 = (org) => (org ? `/organizations/${org}/masters` : '/masters'), page0 = (org) => (org ? `#/clients/${org}/masters` : '#/masters'), may = (org, a) => !!org || can(`masters.${a}`);

export async function mastersPage(org) {
  const list = await get(api0(org)), out = el('div'), draw = (q = '') => { const s = q.toLowerCase(), hit = list.filter((t) => !s || `${t.name_en} ${t.name_hi || ''}`.toLowerCase().includes(s)); out.replaceChildren(...Object.keys(G).map((g) => { const x = hit.filter((t) => t.group_code === g); return x.length ? el('section.sheet', {}, el('h2', {}, L(...G[g])), el('div.links', {}, x.map((t) => el('a', { href: `${page0(org)}/${t.code}` }, nm(t), el('small', {}, t.items ? L(`${t.applicable} in use of ${t.items}`, `${t.items} में से ${t.applicable} लागू`) : L('Empty, please fill', 'खाली है, भरें')))))) : ''; }).filter(Boolean)); if (!hit.length) out.append(el('p.dim', {}, L('No list with this name.', 'इस नाम की कोई सूची नहीं।'))); };
  draw(); const add = () => formModal(L('Add your own list', 'अपनी नई सूची जोड़ें'), [{ k: 'name_en', label: L('Name (English)', 'नाम (अंग्रेज़ी)'), req: true }, { k: 'name_hi', label: L('Name (Hindi)', 'नाम (हिंदी)') }, { k: 'has_classes', label: L('Different for each class', 'हर कक्षा के लिए अलग'), type: 'check' }], {}, L('Add list', 'सूची जोड़ें'), async (v) => { const t = await api('POST', api0(org), v); location.hash = `${page0(org)}/${t.code}`; }, { intro: L('The list can be used in the admission form.', 'यह सूची प्रवेश फ़ॉर्म में इस्तेमाल हो सकती है।') });
  return el('div', {}, head(org ? L('Shared school lists', 'साझा स्कूल सूचियाँ') : L('School lists', 'स्कूल की सूचियाँ'), org ? L('Changes here reach every school of the group. A school can still change its own copy.', 'यहाँ का बदलाव समूह के हर स्कूल तक जाता है। स्कूल अपने लिए फिर भी बदल सकता है।') : L('All lists used in the software. Change them as your school needs.', 'सॉफ़्टवेयर की सभी सूचियाँ। अपने स्कूल के अनुसार बदलें।'), org && link(L('Back', 'वापस'), '#/clients'), may(org, 'add') && btn(L('Add your own list', 'अपनी नई सूची जोड़ें'), add)), el('div', { style: 'max-width:340px;margin-bottom:1rem' }, box(L('Find a list', 'सूची खोजें'), el('input', { type: 'search', oninput: (e) => draw(e.target.value.trim()) }))), out);
}

export async function masterItems(type, org) {
  const b = `${api0(org)}/${type}`, first = await get(`${b}/items?limit=500`), t = first.type, f = { q: '', status: '', parent_id: '', class_id: '', page: 1, limit: 500 };
  const cls = t.has_classes || type === 'subject_group' ? await get(`${api0(org)}/class/options`) : [], parents = t.parent_type ? await get(`${api0(org)}/${t.parent_type}/options`) : [], subjects = type === 'subject_group' ? await get(`${api0(org)}/subject/options`) : [], clsName = (ids) => ids.map((i) => nm(cls.find((c) => c.id === i))).filter(Boolean).join(', ');
  const extra = t.extra_fields.filter((x) => x.type !== 'slots'), slots = t.extra_fields.find((x) => x.type === 'slots'), out = el('div'), saved = async () => { forget(); toast(L('Saved', 'सेव हो गया')); await load(f.page); };
  const fields = (i) => [{ k:'scope_name', label:L('School','स्कूल'), disabled:true, def:school },{ k: 'name_en', label: L('Name', 'नाम'), req: true }, { k: 'name_hi', label: L('Name (Hindi)', 'नाम (हिंदी)') }, { k: 'short_name', label: L('Short name', 'संक्षिप्त नाम') }, { k: 'code', label: L('Code', 'कोड'), disabled: !!i, help: i ? null : L('Blank = made from the name', 'खाली = नाम से बनेगा') }, { k: 'sort_order', label: L('Display order', 'प्रदर्शन क्रम'), type: 'number' },
    ...(t.parent_type ? [{ k: 'parent_id', label: L('Belongs to', 'किसके अंतर्गत'), type: 'select', num: true, req: true, options: i?.parent_id && !parents.some((p) => p.id === i.parent_id) ? [...parents, { id: i.parent_id, label: i.parent_name_en }] : parents, def: f.parent_id }] : []),
    ...extra.map((x) => ({ k: `x_${x.key}`, label: L(x.label_en, x.label_hi), type: x.type === 'boolean' ? 'check' : x.type === 'number' ? 'number' : x.options ? 'select' : 'text', options: x.options?.map((o) => ({ id: o, label: o })) })),
    { k: 'is_active', label: L('Active', 'सक्रिय'), type: 'check', def: true }, { k: 'is_default', label: L('Default option', 'डिफ़ॉल्ट विकल्प'), type: 'check' }, ...(t.has_classes ? [{ k: 'class_ids', label: L('Only for these classes', 'सिर्फ़ इन कक्षाओं के लिए'), type: 'checks', options: cls, help: L('Nothing ticked = all classes', 'कुछ न चुनें = सभी कक्षाएँ') }] : [])];
  const flat = (i) => ({ ...i, ...Object.fromEntries(extra.map((x) => [`x_${x.key}`, i.extra?.[x.key]])) });
  const body = (v, i) => { delete v.scope_name; const o = {}, ex = {}; for (const [k, x] of Object.entries(v)) { if (k.startsWith('x_')) ex[k.slice(2)] = x; else o[k] = x; } if (o.code === null) delete o.code; if (o.sort_order === null) delete o.sort_order; const e = i ? changed(ex, i.extra || {}) : Object.fromEntries(Object.entries(ex).filter(([, x]) => x !== null)); const r = i ? changed(o, i) : o; delete r.x; if (i) delete r.code; if (Object.keys(e).length) r.extra = e; return r; };
  const editor = el('div', {hidden:true,style:'padding:1rem 0'});
  const edit = item => {
    if (!editor.hidden) {
      toast(L('Save or cancel the current entry first','पहले मौजूदा बदलाव सेव या रद्द करें'),true);
      return;
    }
    const inputs=fields(item);
    if (org && !item) inputs.splice(1,0,{
      k:'school_ids',type:'checks',label:L('Select schools','स्कूल चुनें'),
      options:schools,help:L('Leave blank for a common group record. Tick schools for independent copies.','खाली रखने पर समूह का साझा रिकॉर्ड बनेगा। चयनित स्कूलों में अलग प्रतियाँ बनेंगी।')
    });
    const draft = form(inputs,item ? flat(item) : {});
    const close = () => {
      editor.hidden=true;
      editor.replaceChildren();
      switcher.disabled=false;
    };
    const save = btn(L('Save','सेव करें'),async()=>{
      const changes = body(draft.read(),item);
      if (!changes.school_ids?.length) delete changes.school_ids;
      if (changes.school_ids?.length > 200) {
        toast(L('Choose up to 200 schools at once','एक बार में 200 तक स्कूल चुनें'),true);
        return;
      }
      if (item && !Object.keys(changes).length) return close();
      try {
        await api(item?'PUT':'POST',item?b+'/items/'+item.id:b+'/items',changes);
      } catch(error) {
        draft.showErrors(error);
        return;
      }
      close();
      if(changes.school_ids) {
        toast(L('Saved in selected schools','चयनित स्कूलों में सेव हुआ'));
        forget();
        return;
      }
      await saved();
    },'main');
    editor.replaceChildren(el('h3',{},item?nm(item):L('Add','जोड़ें')+' · '+nm(t)),draft.node,
      el('div.bar',{},save,btn(L('Cancel','रद्द करें'),close)));
    editor.onkeydown=e=>{
      if(e.key==='Escape') close();
      if(e.key==='Enter' && e.target.tagName==='INPUT') {e.preventDefault();save.click();}
    };
    switcher.disabled=true;
    editor.hidden=false;
    draft.input('name_en').focus();
  };
  const slotEdit = (i) => { const rows = (i.extra.slots || []).map((s) => new Set(s)), box1 = el('div'), draw = () => box1.replaceChildren(...rows.map((s, n) => el('fieldset', { style: 'margin-bottom:.7rem' }, el('legend', {}, `Select-${n + 1}`), el('div.checks', {}, subjects.map((x) => { const c = el('label.check', {}, el('input', { type: 'checkbox', checked: s.has(x.id), onchange: (e) => { if (e.target.checked) s.add(x.id); else s.delete(x.id); } }), nm(x)); return c; })), btn(L('Remove this row', 'यह पंक्ति हटाएँ'), () => { rows.splice(n, 1); draw(); }, 'small plain')))); draw();
    const m = modal(L(`Subjects of ${i.name_en}`, `${nm(i)} के विषय`), el('div', {}, el('p.dim', {}, L('Each row becomes one subject choice in the admission form. Tick the subjects allowed in that row.', 'हर पंक्ति प्रवेश फ़ॉर्म में एक विषय का चुनाव बनती है। उस पंक्ति में जो विषय मिल सकते हैं, उन पर टिक करें।')), box1, btn(L('Add row', 'पंक्ति जोड़ें'), () => { rows.push(new Set()); draw(); }, 'small')), { wide: true, foot: [btn(L('Save', 'सेव करें'), async () => { if (rows.some((s) => !s.size)) return toast(L('Every row needs at least one subject', 'हर पंक्ति में कम से कम एक विषय चुनें'), true); await api('PUT', `${b}/items/${i.id}`, { extra: { slots: rows.map((s) => [...s]) } }); m.close(); await saved(); }, 'main')] }); };
  const put = async (i, x) => { await api('PUT', `${b}/items/${i.id}`, x); await saved(); };
  const LEVEL = { system: L('Ready-made', 'पहले से'), global: L('Group', 'समूह'), school: L('Own', 'अपना') };
  const date = v=>v ? new Date(v).toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata'}) : '—';
  const school = org ? L('Group defaults','समूह के डिफ़ॉल्ट') : state.me.school.name;
  const columns = [{t:L('School','स्कूल'),v:()=>school}, { t: L('Name', 'नाम'), read:i=>[i.name_en,i.name_hi].filter(Boolean).join(' '),v: (i) => el('div', {}, el('b', {}, i.name_en), i.name_hi && el('div', {}, i.name_hi)) }, { t: L('Short name', 'संक्षिप्त नाम'), v: (i) => i.short_name }, { t: L('Code', 'कोड'), v: (i) => el('span.small', {}, i.code) }, t.parent_type && { t: L('Belongs to', 'किसके अंतर्गत'), v: (i) => L(i.parent_name_en, i.parent_name_hi) }, t.has_classes && { t: L('Classes', 'कक्षाएँ'), v: (i) => clsName(i.class_ids) || L('All', 'सभी') },
      ...extra.map((x) => ({ t: L(x.label_en, x.label_hi), v: (i) => (typeof i.extra[x.key] === 'boolean' ? (i.extra[x.key] ? L('Yes', 'हाँ') : L('No', 'नहीं')) : i.extra[x.key]) })), slots && { t: L('Subjects', 'विषय'), v: (i) => btn(L(`${i.extra.slots?.length || 0} rows`, `${i.extra.slots?.length || 0} पंक्ति`), () => slotEdit(i), 'small', { disabled: !may(org, 'edit') }) },
      { t:L('Display order','प्रदर्शन क्रम'),v:i=>i.sort_order },
      { t: L('Status', 'स्थिति'), read:i=>i.is_active?L('Active','सक्रिय'):L('Inactive','निष्क्रिय'), v: (i) => el('label.check',{},i.is_active?L('Active','सक्रिय'):L('Inactive','निष्क्रिय'),el('input', { type: 'checkbox', checked: i.is_active, disabled: !may(org, 'edit') || i.is_locked, 'aria-label': `${nm(i)}: ${L('applicable', 'लागू')}`, onchange: async (e) => { try { await put(i, { is_active: e.target.checked }); } catch (x) { e.target.checked = i.is_active; toast(x.message, true); } } })) }, { t: L('Default option', 'डिफ़ॉल्ट'), read:i=>i.is_default?L('Yes','हाँ'):L('No','नहीं'), v:i=>el('label.check',{},el('input',{
        type:'checkbox',checked:i.is_default,disabled:!may(org,'edit')||!i.is_active,
        'aria-label':nm(i)+' '+L('Default option','डिफ़ॉल्ट'),
        onchange:async e=>{
          const field=e.target;
          field.disabled=true;
          try { await put(i,{is_default:field.checked}); }
          catch(error) { field.checked=i.is_default; toast(error.message,true); }
          finally { field.disabled=false; }
        }
      }),i.is_default?L('Yes','हाँ'):L('No','नहीं')) }, { t: L('From', 'कहाँ से'), v: (i) => `${LEVEL[i.level]}${i.is_changed ? L(', changed', ', बदला हुआ') : ''}` },
      {t:L('Created by','निर्माता'),v:i=>i.created_name || (i.level==='system'?L('System','सिस्टम'):'—')},
      {t:L('Created date','निर्माण दिनांक'),v:i=>date(i.created_at), read:i=>date(i.created_at),order:i=>i.created_at},
      {t:L('Modified by','संशोधक'),v:i=>i.modified_name || '—'},
      {t:L('Modified date','संशोधन दिनांक'),v:i=>date(i.modified_at), read:i=>date(i.modified_at),order:i=>i.modified_at},
      { t: '', actions:true, v: (i) => el('div.bar', {}, may(org, 'edit') && btn(L('Edit', 'बदलें'), () => edit(i), 'small'), may(org, 'edit') && i.is_changed && i.level !== (org ? 'global' : 'school') && btn(L('Undo changes', 'बदलाव हटाएँ'), async () => { await api('POST', `${b}/items/${i.id}/reset`); await saved(); }, 'small plain'), may(org, 'delete') && !i.is_locked && btn(L('Delete', 'हटाएँ'), () => ask(nm(i), L('An item that is in use cannot be deleted; switch "Applicable" off instead.', 'जो इस्तेमाल में है वह नहीं हटेगा; उसका "लागू" बंद करें।'), L('Delete', 'हटाएँ'), async () => { await api('DELETE', `${b}/items/${i.id}`); await saved(); }, { danger: true }), 'small danger')) }].filter(Boolean);
  let grid, version=0;
  async function load(page = 1, initial) {
    const request=++version;
    const params = {...f};
    const fetchPage = n=>get(`${b}/items${qs({...params,page:n})}`);
    const result=initial || await fetchPage(1);
    const rows=[...result.rows];
    for(let n=2;n<=Math.ceil(result.total/result.limit);n++) {
      if(request!==version) return;
      rows.push(...(await fetchPage(n)).rows);
    }
    if(request===version) grid.set(rows,page);
  }
  const imp = () => { const file = el('input', { type: 'file', accept: '.xlsx' }), res = el('div'), sendIt = async (dry) => { if (!file.files[0]) { toast(L('Choose the Excel file', 'Excel फ़ाइल चुनें'), true); return null; } const d = new FormData(); d.append('file', file.files[0]); return api('POST', `${b}/import${dry ? '?dry_run=true' : ''}`, d); };
    const go = btn(L('Import', 'लाएँ'), async () => { const r = await sendIt(false); if (r) { m.close(); toast(L(`${r.added} added, ${r.updated} changed`, `${r.added} जुड़े, ${r.updated} बदले`)); forget(); await load(); } }, 'main'); go.hidden = true; file.addEventListener('change', () => { go.hidden = true; res.replaceChildren(); });
    const m = modal(L(`Import ${t.name_en} from Excel`, `${nm(t)} Excel से लाएँ`), el('div', {}, el('ol.steps', {}, el('li', {}, L('Download the Excel format and fill it. ', 'Excel फ़ॉर्मेट डाउनलोड करके भरें। '), btn(L('Download format', 'फ़ॉर्मेट डाउनलोड'), () => download(`${b}/template`, `${type}_template.xlsx`), 'small')), el('li', {}, L('Choose the filled file and check it.', 'भरी हुई फ़ाइल चुनें और जाँचें।'), file, el('div', { style: 'margin-top:.5rem' }, btn(L('Check file', 'फ़ाइल जाँचें'), async () => { const r = await sendIt(true); if (!r) return; go.hidden = r.errors.length > 0; res.replaceChildren(r.errors.length ? note('bad', L('Correct these rows in Excel and check again.', 'Excel में ये पंक्तियाँ सुधारें और फिर जाँचें।'), el('ul', {}, r.errors.map((e) => el('li', {}, L(`Row ${e.row}: ${e.name} – ${e.message}`, `पंक्ति ${e.row}: ${e.name} – ${e.message}`))))) : note('good', L(`Ready: ${r.added} new, ${r.updated} changed, ${r.unchanged} same.`, `तैयार: ${r.added} नए, ${r.updated} बदलेंगे, ${r.unchanged} वही।`))); }))), el('li', {}, L('When the check is clean, press Import.', 'जाँच सही आने पर "लाएँ" दबाएँ।'))), res), { foot: [go] }); };
  const re = (k) => (e) => { f[k] = e.target.value; load(); }, q2 = () => qs({ q: f.q, status: f.status, parent_id: f.parent_id, class_id: f.class_id });
  const selection = () => {
    const items = grid.selected();
    if (!items.length) toast(L('Select a row first','पहले पंक्ति चुनें'),true);
    return items;
  };
  const search = el('input',{type:'search',oninput:debounce(re('q'))});
  const schools = org ? [] : [...state.me.schools];
  if (!org && !schools.some(s=>s.id===state.me.school.id)) schools.unshift(state.me.school);
  if (org) {
    for (let page=1; ; page++) {
      const result = await get('/institutes'+qs({organization_id:org,status:'active',limit:200,page}));
      schools.push(...result.rows);
      if (!result.rows.length || schools.length>=result.total) break;
    }
  }
  const switcher = select(schools.map(s=>({id:s.id,label:s.name})),org?'':state.me.school.id,{
    onchange:async e=>{
      const id=Number(e.target.value);
      if(!id) return;
      try {
        await openSchool(id);
        location.hash=page0(null)+(t.group_code==='custom'?'':'/'+encodeURIComponent(type));
      } catch(error) {
        e.target.value=org?'':state.me.school.id;
        toast(error.message,true);
      }
    }
  },org?L('Group defaults','समूह के डिफ़ॉल्ट'):null);
  const filters = el('div.filters', {}, box(L('Select school','स्कूल चुनें'),switcher), box(L('Search', 'खोजें'), search), box(L('Applicable', 'लागू'), select([{ id: 'active', label: L('Yes', 'हाँ') }, { id: 'inactive', label: L('No', 'नहीं') }], '', { onchange: re('status') }, L('All', 'सभी'))), t.parent_type && box(L('Belongs to', 'किसके अंतर्गत'), select(parents, '', { onchange: re('parent_id') }, L('All', 'सभी'))), t.has_classes && box(L('Class', 'कक्षा'), select(cls, '', { onchange: re('class_id') }, L('All', 'सभी'))));
  grid = masterGrid(out, columns, [
    may(org,'add') && btn(L('Add','जोड़ें'),()=>edit(),'main'),
    may(org,'edit') && btn(L('Edit','बदलें'),()=>{
      const items=selection();
      if(items.length===1) edit(items[0]);
      else if(items.length>1) toast(L('Select one record to edit','बदलने के लिए एक पंक्ति चुनें'),true);
    }),
    may(org,'delete') && btn(L('Delete','हटाएँ'),()=>{
      const items=selection();
      if(!items.length) return;
      if(items.length>2000) return toast(L('Select at most 2,000 rows','अधिकतम 2,000 पंक्तियाँ चुनें'),true);
      if(items.some(i=>i.is_locked)) return toast(L('Remove locked records from selection','लॉक पंक्तियाँ हटाएँ'),true);
      ask(L('Delete selected records','चयन हटाएँ'),items.map(i=>nm(i)).join(', '),L('Delete','हटाएँ'),async()=>{
        await api('POST',b+'/items/bulk-delete',{ids:items.map(i=>i.id)});
        await saved();
      },{danger:true});
    },'danger'),
    btn(L('Cancel','रद्द करें'),()=>grid.reset()),
    btn(L('Search','खोजें'),async()=>{ f.q=search.value; await load(); search.focus(); }),
    may(org, 'print') && btn(L('Print', 'प्रिंट'), () => printView(`${b}/print${q2()}`, nm(t))), may(org, 'export') && btn(L('Export', 'एक्सपोर्ट'), () => download(`${b}/export${q2()}`, `${type}.xlsx`)), may(org, 'import') && btn(L('Import', 'इम्पोर्ट'), imp)
  ],()=>{
    filters.querySelectorAll('input,select').forEach(field=>{if(field!==switcher) field.value='';});
    Object.assign(f,{q:'',status:'',parent_id:'',class_id:''});
    return load();
  });
  out.firstElementChild.after(editor);
  await load(1,first);
  return el('div', {}, head(L('Master Details','मास्टर विवरण')+' · '+nm(t),null,link(L('All lists','सभी सूचियाँ'),page0(org))),
    el('section.sheet',{},filters,out),
    t.group_code === 'custom' && may(org, 'delete') && t.level !== 'system' && btn(L('Delete this list', 'यह पूरी सूची हटाएँ'), () => ask(nm(t), L('Only an empty list that no form uses can be deleted.', 'सिर्फ़ खाली सूची हटती है जो किसी फ़ॉर्म में न हो।'), L('Delete', 'हटाएँ'), async () => { await api('DELETE', b); location.hash = page0(org); }, { danger: true }), 'danger small'));
}

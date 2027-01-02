/**
 * Table of one list: sort, tick rows, pages. Simple at first: "More columns" adds the less used columns
 * and a search box under every heading.
 * columns: [{ t, v, read, order, more, actions }]; actions: shown while rows are ticked; filters(): clears the filters above, isFiltered(): are any set?
 */
import { el, L } from './core.js';
import { btn, table, pager, icon, ic, empty, term } from './ui.js';

export function masterGrid(out, allColumns, actions, filters, isFiltered) {
  const selected = new Map(), searches = new Map();
  let rows = [], page = 1, limit = 100, sort = null, direction = 1, more = false;
  const summary = el('b.grow', {}), picked = el('div.selected-bar', { role: 'status', hidden: true }, summary, actions, btn(L('Clear selection', 'चयन हटाएँ'), () => { selected.clear(); draw(page); }, 'small plain'));
  const count = el('span.dim.num.grow'), list = el('div'), pages = el('div');
  const sizes = el('select', { style: 'width:6rem', onchange: (e) => { limit = Number(e.target.value); draw(1); } }, [10, 25, 50, 100, 0].map((n) => el('option', { value: String(n), selected: n === 100 }, n || L('All', 'सभी'))));
  const moreBtn = btn(ic('columns-3', L('More columns', 'ज़्यादा कॉलम')), () => { more = !more; if (!more) { searches.clear(); if (sort?.more) sort = null; } moreBtn.replaceChildren(icon('columns-3'), more ? L('Fewer columns', 'कम कॉलम') : L('More columns', 'ज़्यादा कॉलम')); moreBtn.setAttribute('aria-pressed', String(more)); draw(1); }, 'small plain', { 'aria-pressed': 'false' });
  const clear = btn(ic('x', L('Clear filters', 'फ़िल्टर हटाएँ')), () => api.reset(), 'small plain');
  out.replaceChildren(el('div.bar', { style: 'margin-bottom:.5rem' }, count, clear, moreBtn), picked, list, el('div.bar', {}, el('div.grow', {}, pages), el('label.bar.dim.small', { style: 'padding-top:1rem' }, L('Rows on a page', 'एक पेज पर'), sizes)));
  const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const value = (row, col) => { const v = col.read ? col.read(row) : col.v(row); return v instanceof Node ? v.textContent : String(v ?? ''); };
  function draw(next, focus) {
    const columns = allColumns.filter((c) => more || !c.more), matches = rows.filter((row) => [...searches].every(([c, q]) => value(row, c).toLowerCase().includes(q)));
    if (sort) { const key = sort.order || ((row) => value(row, sort)); matches.sort((a, b) => direction * compare.compare(key(a) ?? '', key(b) ?? '')); }
    const size = limit || matches.length || 1; page = Math.max(1, Math.min(next, Math.ceil(matches.length / size) || 1));
    const start = (page - 1) * size, visible = matches.slice(start, start + size), toggle = (item, on) => { if (on) selected.set(item.id, item); else selected.delete(item.id); };
    const all = el('input', { type: 'checkbox', 'aria-label': L('Select all on this page', 'इस पेज के सभी चुनें'), onchange: () => { for (const item of visible) toggle(item, all.checked); draw(page); } });
    const sync = () => {
      const n = visible.filter((i) => selected.has(i.id)).length; all.checked = n > 0 && n === visible.length; all.indeterminate = n > 0 && n < visible.length; all.disabled = !visible.length;
      summary.textContent = L(`${selected.size} selected`, `${selected.size} चुने`); picked.hidden = !selected.size; clear.hidden = !(searches.size || sort || isFiltered()); count.textContent = L(`${matches.length} ${matches.length === 1 ? 'row' : 'rows'}`, `${matches.length} पंक्तियाँ`);
    };
    const heads = columns.map((col) => {
      if (!col.t || col.actions) return col; const on = sort === col;
      return { ...col, label: col.t, t: [el('button.sort', { type: 'button', 'aria-label': `${col.t}: ${L('sort', 'क्रम बदलें')}`, onclick: () => { direction = on ? -direction : 1; sort = col; draw(1); } }, col.t, icon(on ? (direction === 1 ? 'arrow-up' : 'arrow-down') : 'chevrons-up-down', 14)), [term(col.t)].flat()[1]] };
    });
    const grid = table([{ t: all, label: L('Select', 'चुनें'), v: (item) => el('input', { type: 'checkbox', checked: selected.has(item.id), 'aria-label': `${L('Select', 'चुनें')} ${item.name_en}`, onchange: (e) => { toggle(item, e.target.checked); sync(); } }) }, ...heads], visible, { off: (i) => !i.is_active });
    const inputs = new Map();
    if (visible.length) {
      grid.querySelector('table').classList.add('gridlist');
      if (more) grid.querySelector('thead').append(searchRow(columns, inputs));
      list.replaceChildren(grid);
    } else {
      const none = empty(rows.length ? L('Nothing matches', 'कुछ नहीं मिला') : L('This list is empty', 'यह सूची खाली है'), rows.length ? L('Change the search, or clear the filters.', 'खोज बदलें या फ़िल्टर हटाएँ।') : L('Use Add to write the first choice.', '"जोड़ें" से पहला विकल्प लिखें।'), null, rows.length ? 'search' : 'list');
      list.replaceChildren(...(more && searches.size ? [el('div.table', {}, el('table.gridlist', {}, el('thead', {}, el('tr', {}, el('th'), columns.map((c) => el('th', { scope: 'col' }, c.t))), searchRow(columns, inputs))))] : []), none);
    }
    pages.replaceChildren(pager({ page, total: matches.length, limit: size }, (n) => draw(n))); sync();
    const back = inputs.get(focus); if (back) { back.focus({ preventScroll: true }); back.setSelectionRange(back.value.length, back.value.length); }
  }
  const searchRow = (columns, inputs) => el('tr', {}, el('td'), columns.map((col) => {
    if (!col.t || col.actions) return el('td');
    const input = el('input', { type: 'search', value: searches.get(col) || '', 'aria-label': `${L('Search in', 'इसमें खोजें:')} ${col.t}`, oninput: (e) => { const q = e.target.value.toLowerCase(); if (q) searches.set(col, q); else searches.delete(col); selected.clear(); draw(1, col); } });
    inputs.set(col, input); return el('td', {}, input);
  }));
  const api = {
    selected: () => [...selected.values()],
    set(data, next) { rows = data; selected.clear(); draw(next); },
    reset() { searches.clear(); sort = null; direction = 1; selected.clear(); return filters(); },
    refresh() { draw(page); },
  };
  return api;
}

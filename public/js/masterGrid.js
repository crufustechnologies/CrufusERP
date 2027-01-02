import { el, L } from './core.js';
import { btn, table, pager } from './ui.js';

export function masterGrid(out, columns, actions, filters) {
  const selected = new Map(), searches = new Map();
  let rows = [], page = 1, limit = 100, sort = -1, direction = 1;
  const summary = el('span.dim', { 'aria-live': 'polite' });
  const list = el('div',{style:'max-width:100%;overflow-x:auto'}), pages = el('div');
  const sizes = el('select', { 'aria-label': L('Rows per page','प्रति पृष्ठ'), onchange: e => {
    limit = Number(e.target.value);
    draw(1);
  } }, [10,25,50,100,0].map(n => el('option',{value:String(n), selected:n===100}, n || L('All','सभी'))));
  sizes.style.width='6rem';
  const controls = el('div.bar', {}, ...actions, summary,
    el('label.bar',{style:'margin-left:auto'},L('Rows per page','प्रति पृष्ठ'),sizes));
  out.replaceChildren(controls,list,pages);
  const compare = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
  const value = (row,index) => {
    const col = columns[index];
    const v = col.read ? col.read(row) : col.v(row);
    return v instanceof Node ? v.textContent : String(v ?? '');
  };
  function draw(next, focus) {
    const matches = rows.filter(row => {
      for (const [index, query] of searches) {
        if (!value(row,index).toLowerCase().includes(query)) return false;
      }
      return true;
    });
    if (sort >= 0) {
      const key = columns[sort].order || (row=>value(row,sort));
      matches.sort((a,b) => direction * compare.compare(key(a) ?? '',key(b) ?? ''));
    }
    const size = limit || matches.length || 1;
    page = Math.max(1,Math.min(next,Math.ceil(matches.length/size)));
    const start = (page-1)*size, visible = matches.slice(start,start+size);
    const all = el('input',{type:'checkbox','aria-label':L('Select page','पृष्ठ चुनें'),onchange:()=>{
      for(const item of visible) toggle(item,all.checked);
      draw(page);
    }});
    function toggle(item,on) {
      if(on) selected.set(item.id,item);
      else selected.delete(item.id);
    }
    const boxes = [];
    function sync() {
      const count = visible.filter(item=>selected.has(item.id)).length;
      all.checked = count>0 && count===visible.length;
      all.indeterminate = count>0 && count<visible.length;
      all.disabled = !visible.length;
      summary.textContent = L(selected.size+' selected',selected.size+' चयनित');
    }
    const headers = columns.map((col,index)=>{
      if(!col.t || col.actions) return col;
      const input = el('input',{type:'search',value:searches.get(index)||'',placeholder:L('Search','खोजें'),'aria-label':col.t,style:'width:100%;min-width:7rem;padding:.35rem',oninput:e=>{
        const q = e.target.value.toLowerCase();
        if(q) searches.set(index,q);
        else searches.delete(index);
        selected.clear();
        draw(1,index);
      }});
      boxes[index]=input;
      const sortBy = () => {
        direction = sort===index ? -direction : 1;
        sort=index;
        draw(1);
      };
      return {...col,t:el('div',{style:'display:grid;gap:.25rem;min-width:8.5rem'},btn(col.t+(sort===index ? direction===1?' ↑':' ↓':' ↕'),sortBy,'small plain',{title:'A–Z / Z–A'}),input)};
    });
    const cols = [{t:all,v:item=>el('input',{type:'checkbox',checked:selected.has(item.id),'aria-label':item.name_en,onchange:e=>{toggle(item,e.target.checked);sync();}})},
      {t:L('S.N.','क्र. सं.'),v:(_,n)=>start+n+1},...headers];
    const grid=table(visible.length?cols:cols.map(c=>({t:c.t,v:()=>''})),visible.length?visible:[{}],{off:i=>!i.is_active});
    if(!visible.length) {
      grid.querySelector('tbody').replaceChildren(el('tr',{},el('td',{colSpan:cols.length},L('No matching records','कोई मिलान नहीं'))));
    }
    list.replaceChildren(grid);
    pages.replaceChildren(pager({page,total:matches.length,limit:size},n=>draw(n)));
    sync();
    if(boxes[focus]) {
      boxes[focus].focus({preventScroll:true});
      const pos=boxes[focus].value.length;
      boxes[focus].setSelectionRange(pos,pos);
    }
  }
  return {
    selected:()=>[...selected.values()],
    set(data,next){ rows=data; selected.clear(); draw(next); },
    reset(){ searches.clear(); sort=-1; direction=1; selected.clear(); return filters(); },
    refresh(){draw(page);}
  };
}

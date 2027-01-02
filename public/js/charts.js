/** Two small charts drawn with plain boxes: one colour, real numbers, every value can be read by text and by a screen reader */
import { el, L } from './core.js';

const asTable = (data, title) => el('table.sr-only', {}, el('caption', {}, title), el('tbody', {}, data.map((d) => el('tr', {}, el('th', { scope: 'row' }, d.label.replace('\n', ' ')), el('td', {}, d.text ?? String(d.value))))));
const shortRs = (n) => (n >= 1e5 ? `${Math.round(n / 1e4) / 10}${L('L', 'ला')}` : n >= 1e3 ? `${Math.round(n / 100) / 10}${L('k', 'ह')}` : String(n));
/** Upright bars for days. data: [{ label, value, text, more }] */
export function columns(data, title) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return el('div', {}, el('div.cols', { 'aria-hidden': 'true' }, data.map((d) => el('div', { 'data-tip': `${d.text}${d.more ? `, ${d.more}` : ''}` }, el('div.plot', {}, d.value > 0 && el('span.val', {}, shortRs(d.value)), el('i', { style: `height:${d.value ? Math.max(2, (d.value / max) * 130) : 0}px` })), el('span.lab', {}, d.label)))), asTable(data, title));
}
/** Lying bars for names. Each one opens its list. data: [{ label, value, href }] */
export function rows(data, title) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return el('div.rows', { role: 'group', 'aria-label': title }, data.map((d) => el('a', { href: d.href, 'aria-label': `${d.label}: ${d.value}` }, el('span.lab', {}, d.label), el('span.track', {}, el('i', { style: `width:${d.value ? (d.value / max) * 100 : 0}%${d.value ? '' : ';min-width:0'}` })), el('b', {}, d.value))));
}

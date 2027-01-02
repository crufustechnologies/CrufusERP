/** Sign in, and choosing a password */
import { state, api, el, L, setAuth, logout, ApiError } from './core.js';
import { btn, form, note, head, toast, icon, ic, box, passwordInput, initials } from './ui.js';
import { boot, BRAND, credit } from './app.js';
import { langButton, themeButton } from './shell.js';

const app = () => document.getElementById('app');
const start = async (r) => { setAuth(r, r.school?.id); location.hash = r.landing === 'institutes' ? '#/institutes' : '#/home'; await boot(); };
const cover = () => el('div.cover', {}, el('span.mark', { 'aria-hidden': 'true' }, initials(BRAND)), el('h2', {}, L('One register for the whole school', 'पूरे स्कूल का एक ही रजिस्टर')),
  el('ul', {}, [['user-plus', L('Admissions and enquiries', 'प्रवेश और पूछताछ')], ['users', L('Student records', 'विद्यार्थियों के रिकॉर्ड')], ['receipt-indian-rupee', L('Fee receipts', 'शुल्क रसीदें')], ['file-check', L('Transfer certificates', 'स्थानांतरण प्रमाण पत्र')]].map(([i, t]) => el('li', {}, icon(i, 20), t))));
const page = (inner) => app().replaceChildren(el('main.login', {}, cover(), el('div.right', {}, el('div.prefs.bar', {}, langButton(), themeButton()), inner, credit())));

export function loginPage() {
  const user = el('input', { id: 'u', name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: 'false' }), pw = passwordInput({ id: 'p', name: 'password', autocomplete: 'current-password', required: true }), msg = el('div', { role: 'alert' });
  const go = el('button.btn.main', { type: 'submit' }, L('Log in', 'लॉगिन करें'));
  page(el('form', { onsubmit: async (e) => { e.preventDefault(); go.disabled = true; go.classList.add('busy'); msg.replaceChildren(); try { await start(await api('POST', '/auth/login', { username: user.value.trim(), password: pw.input.value })); } catch (x) { msg.replaceChildren(note('bad', x.message)); go.disabled = false; go.classList.remove('busy'); pw.input.select(); } } },
    el('div', {}, el('h1', {}, L('Log in', 'लॉगिन')), el('p.dim', {}, L('Use the username and password your school gave you.', 'स्कूल से मिला यूज़रनेम और पासवर्ड भरें।'))), msg,
    box(L('Username or mobile number', 'यूज़रनेम या मोबाइल नंबर'), user), box(L('Password', 'पासवर्ड'), pw.node), go,
    el('p.dim.small', {}, L('Forgot your password? Ask your School Admin for a new one.', 'पासवर्ड भूल गए? स्कूल एडमिन से नया पासवर्ड लें।'))));
  user.focus();
}
export function passwordPage(first) {
  const f = form([{ k: 'old_password', label: first ? L('Password you were given', 'दिया गया पासवर्ड') : L('Current password', 'मौजूदा पासवर्ड'), type: 'password', req: true, cls: 'wide' }, { k: 'new_password', label: L('New password', 'नया पासवर्ड'), type: 'password', req: true, cls: 'wide', help: L('At least 8 characters, with both letters and numbers', 'कम से कम 8, अक्षर और अंक दोनों') }, { k: 'again', label: L('New password again', 'नया पासवर्ड दोबारा'), type: 'password', req: true, cls: 'wide' }]);
  const save = btn(L('Change password', 'पासवर्ड बदलें'), async () => {
    const v = f.read(); if (v.new_password !== v.again) f.showErrors(new ApiError(0, { message: L('The two new passwords are different.', 'दोनों नए पासवर्ड अलग हैं।'), details: [{ field: 'again', message: L('This is not the same as the new password above.', 'यह ऊपर वाले नए पासवर्ड जैसा नहीं है।') }] }));
    try { await api('POST', '/auth/change-password', { old_password: v.old_password, new_password: v.new_password }); } catch (e) { f.showErrors(e); }
    await start(await api('POST', '/auth/login', { username: state.me.user.username, password: v.new_password })); toast(L('Password changed', 'पासवर्ड बदल गया'));
  }, 'main');
  f.node.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); save.click(); } });
  if (!first) return el('div', { style: 'max-width:480px' }, head(L('Change password', 'पासवर्ड बदलें'), L('You will use the new password the next time you log in.', 'अगली बार नए पासवर्ड से लॉगिन होगा।')), el('section.sheet', {}, f.node, el('div.actions', {}, save)));
  page(el('form', { onsubmit: (e) => { e.preventDefault(); save.click(); } }, el('div', {}, el('h1', {}, L('Choose your own password', 'अपना पासवर्ड चुनें')), el('p.dim', {}, L('The first password came from the school. Only you should know the new one.', 'पहला पासवर्ड स्कूल ने दिया था। नया पासवर्ड सिर्फ़ आपको पता होना चाहिए।'))), f.node, save, btn(ic('log-out', L('Log out', 'लॉग आउट')), logout, 'plain')));
}

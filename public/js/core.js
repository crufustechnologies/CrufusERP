/** Login tokens, calls to the server, language and small DOM helper */
const KEY = 'crufus.auth';
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private window */ } };

export const state = { me: null, sessionId: null };
export const lang = { now: read('crufus.lang') || 'hi', set(v) { write('crufus.lang', v); location.reload(); } };
/** Text in the chosen language */
export const L = (en, hi) => (lang.now === 'hi' && hi ? hi : en);
/** name of a record that has name_en / name_hi */
export const nm = (o) => (o ? L(o.name_en ?? o.label_en ?? o.name, o.name_hi ?? o.label_hi) : '');
export const can = (p) => !!state.me?.permissions?.[p];
export const dmy = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
export const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

/** el('a', { href: '#/x', onclick: fn }, 'text', child...). Text is always text, never HTML. */
export function el(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.'), n = document.createElement(name || 'div');
  if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'class') n.className += ` ${v}`; else if (k in n && typeof v !== 'string') n[k] = v; else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat(5).filter((x) => x !== null && x !== undefined && x !== false).map((x) => (x instanceof Node ? x : String(x))));
  return n;
}
export const $ = (s, r = document) => r.querySelector(s);

// ----- tokens: shared by all tabs, because a refresh token may be used only once -----
let auth = JSON.parse(read(KEY) || 'null');
export const loggedIn = () => !!auth;
export function setAuth(r, school) { auth = r ? { access: r.access_token, refresh: r.refresh_token, school: school ?? null } : null; write(KEY, auth ? JSON.stringify(auth) : null); }
export const currentSchool = () => auth?.school ?? null;
// Another tab changed the school or logged out: this tab must not keep working on the old one
window.addEventListener('storage', (e) => { if (e.key !== KEY) return; const n = JSON.parse(e.newValue || 'null'); if (!n || n.school !== auth?.school) location.replace(`${location.pathname}#/`), location.reload(); else auth = n; });

/** Short technical answers of the server in everyday words. Messages that already explain themselves stay as they are. */
const PLAIN = {
  'Something went wrong': ['Something went wrong on our side. Nothing was lost. Wait a minute and try again.', 'हमारी ओर से कुछ गड़बड़ हुई। कुछ खोया नहीं है। एक मिनट बाद फिर कोशिश करें।'],
  'Invalid data': ['Some details need correcting. Check the marked fields.', 'कुछ जानकारी सुधारनी है। निशान वाले खाने देखें।'],
  'Invalid query': ['This search cannot be used. Check what you typed and try again.', 'यह खोज नहीं चल सकती। लिखा हुआ जाँचकर फिर कोशिश करें।'],
  'Permission denied': ['Your login is not allowed to do this. Ask the School Admin for permission.', 'आपके लॉगिन को इसकी अनुमति नहीं है। स्कूल एडमिन से अनुमति माँगें।'],
  'Already exists': ['This already exists. Use a different name or number.', 'यह पहले से मौजूद है। दूसरा नाम या नंबर लिखें।'],
  'Linked record exists': ['This is used somewhere else, so it cannot be removed.', 'यह कहीं और इस्तेमाल हो रहा है, इसलिए नहीं हट सकता।'],
  'Not found': ['This record was not found. It may have been deleted.', 'यह रिकॉर्ड नहीं मिला। शायद हटा दिया गया है।'],
};
const plain = (status, m) => (status === 429 ? L('Too many wrong tries. Wait 15 minutes, then try again.', 'बहुत बार गलत कोशिश हुई। 15 मिनट बाद फिर कोशिश करें।') : PLAIN[m] ? L(...PLAIN[m]) : m || L('The server did not answer. Wait a moment and try again.', 'सर्वर से जवाब नहीं मिला। थोड़ी देर में फिर कोशिश करें।'));
export class ApiError extends Error { constructor(status, e) { super(plain(status, e?.message)); this.status = status; this.code = e?.code; this.details = e?.details; } }
const send = (method, path, body, token) => {
  const form = body instanceof FormData, h = {};
  if (token) h.authorization = `Bearer ${token}`; if (body && !form) h['content-type'] = 'application/json'; if (state.sessionId && auth?.school) h['x-session-id'] = String(state.sessionId);
  return fetch(`api${path}`, { method, headers: h, body: form ? body : body ? JSON.stringify(body) : undefined }).catch(() => { throw new ApiError(0, { message: L('No connection to the server. Check the internet.', 'सर्वर से संपर्क नहीं है। इंटरनेट देखें।') }); });
};
let running = null;
function renew(old) {
  running ??= (async () => {
    const work = async () => {
      const saved = JSON.parse(read(KEY) || 'null');
      if (saved && saved.access !== old) { if (saved.school !== auth?.school) { location.reload(); return false; } auth = saved; return true; } // another tab already did it
      const r = await send('POST', '/auth/refresh', { refresh_token: auth.refresh });
      if (!r.ok) { if (r.status === 401) return false; throw new ApiError(r.status, (await r.json().catch(() => ({}))).error); }
      setAuth(await r.json(), auth.school); return true;
    };
    return navigator.locks ? navigator.locks.request('crufus.refresh', work) : work();
  })().finally(() => { running = null; });
  return running;
}
async function call(method, path, body) {
  const used = auth?.access; let r = await send(method, path, body, used);
  if (r.status === 401 && auth && !path.startsWith('/auth/login')) {
    if (await renew(used)) r = await send(method, path, body, auth.access);
    if (r.status === 401) { setAuth(null); location.hash = '#/'; location.reload(); throw new ApiError(401, { message: L('Please login again', 'दोबारा लॉगिन करें') }); }
  }
  if (!r.ok) throw new ApiError(r.status, (await r.json().catch(() => ({}))).error);
  return r;
}
export const api = async (method, path, body) => (await call(method, path, body)).json();
export const get = (path) => api('GET', path);
export const text = async (method, path, body) => (await call(method, path, body)).text();
export const blob = async (path) => (await call('GET', path)).blob();
export async function download(path, name) {
  const u = URL.createObjectURL(await blob(path)), a = el('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 30000);
}
/** {a:1,b:''} -> ?a=1 */
export const qs = (o) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined)); return p.size ? `?${p}` : ''; };
export async function logout() { try { await send('POST', '/auth/logout', { refresh_token: auth?.refresh }, auth?.access); } catch { /* offline: forget it here anyway */ } setAuth(null); location.hash = '#/'; location.reload(); }

const lists = new Map();
/** Items of a master for a drop-down (kept while the page is open) */
export function options(type, q = {}) { const k = `/masters/${type}/options${qs(q)}`; if (!lists.has(k)) lists.set(k, get(k).catch((e) => { lists.delete(k); throw e; })); return lists.get(k); }
export const forget = () => lists.clear();
export const enterSchool = () => { state.sessionId = null; lists.clear(); }; // nothing of the old school may stay

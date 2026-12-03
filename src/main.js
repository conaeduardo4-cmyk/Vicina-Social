// Vicina Social — post, storie, eventi, amici sulla mappa e messaggi, con le regole di sicurezza dai 14 anni.
import './compat.js';
import '@fontsource-variable/manrope';
import './style.css';
import { IOS } from './compat.js';
import { auth, api, urls, upload, shrink } from './sb.js';
import { NATIVE, GN, VERSION, onBack, onResume, position, share, checkUpdate, installUpdate } from './native.js';

/* ---------------- utilità ---------------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = (n, c = '') => `<svg class="i ${c}"><use href="#i-${n}"/></svg>`;
const ls = { get(k) { try { return localStorage.getItem('vs.' + k); } catch { return null; } }, set(k, v) { try { localStorage.setItem('vs.' + k, v); } catch { /* */ } } };
const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const GIORNI = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
function ago(ts) {
  const d = new Date(ts), s = (Date.now() - d) / 1000;
  if (s < 60) return 'ora'; if (s < 3600) return Math.floor(s / 60) + ' min'; if (s < 86400) return Math.floor(s / 3600) + ' h';
  if (s < 172800) return 'ieri'; return d.getDate() + ' ' + MESI[d.getMonth()];
}
const hhmm = d => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
function when(ts) {
  const d = new Date(ts), t = new Date(); const day = new Date(d).setHours(0, 0, 0, 0), today = new Date(t).setHours(0, 0, 0, 0);
  const diff = Math.round((day - today) / 864e5);
  const g = diff === 0 ? 'Oggi' : diff === 1 ? 'Domani' : GIORNI[d.getDay()][0].toUpperCase() + GIORNI[d.getDay()].slice(1) + ' ' + d.getDate() + ' ' + MESI[d.getMonth()];
  return g + ' · ' + hhmm(d);
}
const HUES = [152, 168, 190, 210, 260, 290, 330, 20, 40];
const hue = id => HUES[[...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];
const initials = p => (p?.display_name || p?.handle || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
function av(p, cls = '') {
  const st = `style="--h:${hue(p?.id || '')}"`;
  return `<span class="av ${cls}" ${st}>${p?.avatar_path ? `<img data-img="${esc(p.avatar_path)}" alt="">` : ''}<b>${esc(initials(p))}</b></span>`;
}
const badge = p => p?.verified_at || p?.verified ? `<svg class="i vbadge" aria-label="Verificato"><use href="#i-verified"/></svg>` : '';
const nameOf = p => p ? esc(p.display_name || p.handle) : 'Profilo non visibile';
// foto private: gli indirizzi firmati arrivano dopo il disegno della pagina
async function hydrate(root = document) {
  const els = [...root.querySelectorAll('img[data-img]:not([src])')];
  if (!els.length) return;
  const map = await urls(els.map(e => e.dataset.img)).catch(() => ({}));
  for (const e of els) if (map[e.dataset.img]) { e.src = map[e.dataset.img]; e.onload = () => e.classList.add('ok'); }
}

/* ---------------- avvisi ---------------- */
let glassUi = false;
function webToast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove('on'), 2600); }
function toast(t) { if (glassUi) { GN.glassToast({ text: String(t) }).then(r => { if (!r?.shown) webToast(t); }).catch(() => webToast(t)); return; } webToast(t); }
const fail = e => toast(e?.message || 'Qualcosa non ha funzionato.');
async function ask(title, text, ok = 'OK', danger = false) {
  if (glassUi) { try { return !!(await GN.glassAlert({ title, text, ok, cancel: 'Annulla', danger }))?.ok; } catch { /* sotto */ } }
  return new Promise(res => {
    sheet(`<h3>${esc(title)}</h3>${text ? `<p class="sub">${esc(text)}</p>` : ''}<div class="row2"><button class="btn ghost" data-k="0">Annulla</button><button class="btn${danger ? ' danger' : ''}" data-k="1">${esc(ok)}</button></div>`, () => res(false));
    $('#sheet-body').onclick = e => { const k = e.target.closest('[data-k]')?.dataset.k; if (k) { $('#sheet-body').onclick = null; closeSheet(true); res(k === '1'); } };
  });
}

/* ---------------- foglio dal basso ---------------- */
let sheetClose = null;
function sheet(html, onClose) {
  $('#sheet-body').innerHTML = html; $('#sheet-body').onclick = null;
  $('#sheet').hidden = false; requestAnimationFrame(() => $('#sheet').classList.add('on'));
  sheetClose = onClose || null; hydrate($('#sheet-body'));
}
function closeSheet(silent) {
  if ($('#sheet').hidden) return false;
  $('#sheet').classList.remove('on'); $('#sheet').hidden = true;
  const c = sheetClose; sheetClose = null; if (!silent) c?.();
  return true;
}

/* ---------------- navigazione ---------------- */
const TABS = ['feed', 'mappa', 'crea', 'eventi', 'tu'];
const R = {};
let cur = 'feed', curArgs = [], stack = [];
function show(id, anim = true) {
  document.querySelectorAll('.screen.on').forEach(s => s.classList.remove('on', 'in'));
  const s = $('#s-' + id); s.classList.add('on'); if (anim) s.classList.add('in');
  const isTab = TABS.includes(id);
  $('#nav').hidden = !isTab;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === id));
  syncGlass();
}
function tab(t) {
  if (t === 'crea') { openCreate(); return; }
  if (t === cur && !stack.length) { $('#s-' + t).scrollTo({ top: 0, behavior: 'smooth' }); R[t]?.(true); return; }
  stack = []; cur = t; curArgs = []; show(t); R[t]?.();
}
function go(id, ...a) { cleanup(); stack.push({ id: cur, a: curArgs }); cur = id; curArgs = a; show(id); R[id]?.(...a); }
function back() {
  if ($('#story').childElementCount) { closeStory(); return true; }
  if ($('#scan').childElementCount) return true;
  if (closeSheet()) return true;
  if (stack.length) { const p = stack.pop(); cleanup(); cur = p.id; curArgs = p.a || []; show(p.id, false); R[p.id]?.(...curArgs); return true; }
  if (cur !== 'feed' && TABS.includes(cur)) { tab('feed'); return true; }
  return false;
}
let stopLive = null;
function cleanup() { stopLive?.(); stopLive = null; }
onBack(back);

/* ---------------- Liquid Glass (iPhone con iOS 26+) ----------------
   La barra delle schede la disegna iOS (UITabBar con vetro, scripts/ios/SocialNative.swift), come in Vicina e Vicina Extra. */
const glass = { supported: false, last: '', icons: null, iconsSent: false };
let glassT = null, glassObs = null;
const glassOn = () => glass.supported && ls.get('glass') !== '0';
function syncGlass(now) {
  if (!GN) return;
  clearTimeout(glassT);
  glassT = setTimeout(() => {
    const on = glassOn(); glassUi = on;
    document.body.classList.toggle('native-glass', on);
    if (!on) { if (glass.last !== 'off') { glass.last = 'off'; glass.iconsSent = false; GN.setGlassBar({ on: false }).catch(() => {}); } glassObs?.disconnect(); glassObs = null; return; }
    const visible = !$('#nav').hidden && $('#sheet').hidden && !$('#story').childElementCount && !$('#scan').childElementCount;
    const o = { on: true, visible, tab: TABS.includes(cur) ? cur : 'feed', badges: { feed: badges.msgs, tu: badges.friends }, tint: '#3FE0A1' };
    if (!glass.icons) { glass.icons = 'wait'; glassIcons().then(x => { glass.icons = x; glass.last = ''; syncGlass(true); }); }
    const send = glass.icons && glass.icons !== 'wait' && !glass.iconsSent;
    const key = JSON.stringify(o) + (send ? '+ic' : '');
    if (key === glass.last) return; glass.last = key;
    if (send) { o.icons = glass.icons; o.titles = Object.fromEntries([...document.querySelectorAll('#nav button[data-tab]')].map(b => [b.dataset.tab, b.querySelector('span')?.textContent || ''])); glass.iconsSent = true; }
    GN.setGlassBar(o).then(r => { if (r && r.active === false) { glass.supported = false; glass.last = ''; glassUi = false; document.body.classList.remove('native-glass'); } }).catch(() => {});
    if (!glassObs) { glassObs = new MutationObserver(() => syncGlass()); glassObs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] }); }
  }, now ? 0 : 40);
}
async function glassIcons() {
  const out = {};
  for (const b of document.querySelectorAll('#nav button[data-tab]')) {
    const id = b.querySelector('use')?.getAttribute('href'); const sym = id && document.querySelector(id);
    if (!sym) continue;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${sym.getAttribute('viewBox') || '0 0 24 24'}" width="84" height="84" fill="none" stroke="#000" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${sym.innerHTML}</svg>`;
    try {
      const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await img.decode();
      const c = document.createElement('canvas'); c.width = c.height = 84; c.getContext('2d').drawImage(img, 0, 0, 84, 84);
      out[b.dataset.tab] = c.toDataURL('image/png').split(',')[1];
    } catch { /* icona di sistema */ }
  }
  return out;
}
GN?.glassInfo().then(r => {
  glass.supported = !!r?.supported && (Number(r?.major) || 0) >= 26;
  if (!glass.supported) return;
  GN.addListener('glassTab', e => {
    if (!e?.tab || !TABS.includes(e.tab)) return;
    if (e.tab === 'crea') { glass.last = ''; openCreate(); syncGlass(true); return; }
    tab(e.tab);
  });
  if (cur === 'tu') R.tu?.();
  syncGlass(true);
}).catch(() => {});

/* ---------------- stato ---------------- */
const badges = { msgs: 0, friends: 0 };
let fr = { friends: new Set(), incoming: new Set(), outgoing: new Set() };
async function loadFriends() {
  const rows = await api.friendships();
  const me = auth.uid; fr = { friends: new Set(), incoming: new Set(), outgoing: new Set() };
  for (const r of rows) {
    const other = r.requester === me ? r.addressee : r.requester;
    if (r.status === 'accepted') fr.friends.add(other); else if (r.addressee === me) fr.incoming.add(other); else fr.outgoing.add(other);
  }
  badges.friends = fr.incoming.size; paintBadges();
}
let threads = [];
async function loadThreads() {
  threads = await api.threads();
  const last = await api.lastMessages(threads.map(t => t.id)).catch(() => ({}));
  for (const t of threads) t.lastMsg = last[t.id] || null;
  const seen = JSON.parse(ls.get('seen') || '{}');
  badges.msgs = threads.filter(t => t.status !== 'declined' && t.lastMsg && t.lastMsg.sender !== auth.uid && t.lastMsg.id > (seen[t.id] || 0)).length;
  paintBadges();
}
function markSeen(t, id) { const s = JSON.parse(ls.get('seen') || '{}'); if ((s[t] || 0) < id) { s[t] = id; ls.set('seen', JSON.stringify(s)); } }
function paintBadges() {
  const set = (sel, n) => document.querySelectorAll(sel).forEach(e => { e.textContent = n > 9 ? '9+' : n; e.hidden = !n; });
  set('[data-badge="msgs"]', badges.msgs); set('[data-badge="friends"]', badges.friends);
  syncGlass();
}

/* ================= ACCESSO ================= */
R.auth = (mode = 'login') => {
  const s = $('#s-auth');
  s.innerHTML = `
    <div class="hero"><img src="/logo.png" alt="" class="hero-logo"><h1>Vicina Social</h1><p>Post, storie ed eventi con le persone vicino a te. Stesso account di Vicina.</p></div>
    <div class="seg"><button class="${mode === 'login' ? 'on' : ''}" data-a="auth-mode" data-m="login">Accedi</button><button class="${mode === 'signup' ? 'on' : ''}" data-a="auth-mode" data-m="signup">Crea account</button></div>
    <form class="form" id="f-auth">
      <label>Email<input name="email" type="email" autocomplete="email" required></label>
      <label>Password<input name="password" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" minlength="8" required></label>
      <button class="btn" type="submit">${mode === 'login' ? 'Accedi' : 'Crea l’account'}</button>
      ${mode === 'login' ? '<button class="link" type="button" data-a="auth-reset">Password dimenticata?</button>' : '<p class="fine">Hai già Vicina o Vicina Extra? Usa «Accedi» con la stessa email.</p>'}
    </form>`;
  $('#f-auth').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.target.querySelector('[type=submit]'); b.disabled = true;
    try {
      if (mode === 'login') await auth.signIn(f.get('email').trim(), f.get('password'));
      else { const r = await auth.signUp(f.get('email').trim(), f.get('password')); if (r.needsConfirm) toast('Controlla l’email per confermare l’account, poi accedi.'); }
    } catch (x) { fail(x); } finally { b.disabled = false; }
  };
};

R.setup = () => {
  $('#s-setup').innerHTML = `
    <div class="top"><h2>Il tuo profilo</h2></div>
    <p class="sub">È il profilo unico di Vicina: nome e data di nascita servono anche qui, per le regole sull’età.</p>
    <form class="form" id="f-setup">
      <label>Nome<input name="name" required maxlength="40" autocomplete="given-name"></label>
      <label>Cognome<input name="surname" required maxlength="40" autocomplete="family-name"></label>
      <label>Data di nascita<input name="dob" type="date" required max="${new Date().toISOString().slice(0, 10)}"></label>
      <label>Genere<select name="gender"><option value="f">Donna</option><option value="m">Uomo</option></select></label>
      <button class="btn" type="submit">Continua</button>
    </form>`;
  $('#f-setup').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    try { await auth.createVicinaProfile(f); await enter(); } catch (x) { fail(x); }
  };
};

R.join = vp => {
  const sug = ((vp?.name || '') + (vp?.surname ? '.' + vp.surname : '')).toLowerCase().normalize('NFD').replace(/[^a-z0-9_.]/g, '').slice(0, 20);
  $('#s-join').innerHTML = `
    <div class="hero small"><img src="/logo.png" alt="" class="hero-logo"><h1>Benvenuto su Vicina Social</h1><p>Scegli come ti vedranno gli altri.</p></div>
    <form class="form" id="f-join">
      <label>Nome utente<div class="pre"><span>@</span><input name="handle" required minlength="3" maxlength="24" pattern="[a-z0-9_.]{3,24}" value="${esc(sug)}" autocapitalize="off" autocomplete="off" spellcheck="false"></div><small>Lettere minuscole, numeri, punto e trattino basso.</small></label>
      <label>Nome visibile<input name="name" required maxlength="40" value="${esc([vp?.name, vp?.surname].filter(Boolean).join(' '))}"></label>
      <div class="card rules">
        <b>Le regole in breve</b>
        <ul><li>Vicina Social è per chi ha almeno 14 anni.</li><li>Chi è maggiorenne può scrivere a chi ha meno di 18 anni solo con una richiesta, che si può rifiutare o bloccare.</li><li>Per creare un evento serve la verifica del volto.</li><li>La tua posizione la vedono solo gli amici, e solo se la attivi.</li></ul>
        <button class="link" type="button" data-a="rules">Leggi tutte le regole</button>
      </div>
      <label class="check"><input type="checkbox" name="ok" required> Ho letto e accetto le regole di Vicina Social</label>
      <button class="btn" type="submit">Entra</button>
      <button class="link" type="button" data-a="logout">Esci dall’account</button>
    </form>`;
  $('#f-join').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await api.join(String(f.get('handle')).toLowerCase(), String(f.get('name')).trim()); ls.set('terms', '1'); await enter(); } catch (x) { fail(x); }
  };
};

async function enter() {
  try {
    const vp = await auth.vicinaProfile();
    if (!vp) { cur = 'setup'; show('setup'); R.setup(); return; }
    const me = await api.loadMe();
    if (!me) { cur = 'join'; show('join'); R.join(vp); return; }
  } catch (x) { fail(x); cur = 'auth'; show('auth'); R.auth(); return; }
  stack = []; cur = 'feed'; show('feed'); R.feed();
  loadFriends().catch(() => {}); loadThreads().catch(() => {});
  stopThreads?.(); stopThreads = api.liveThreads(() => { loadThreads().catch(() => {}); if (cur === 'msgs') R.msgs(true); });
  if (api.me.share_location) startSharing();
  update();
}
let stopThreads = null;

/* ================= FEED ================= */
let feedEnd = false, feedBusy = false, feedRows = [], profCache = {};
const postCache = new Map();
const findPost = id => feedRows.find(x => x.id === id) || postCache.get(id);
R.feed = async (refresh) => {
  const s = $('#s-feed');
  if (!s.dataset.ready) {
    s.dataset.ready = 1;
    s.innerHTML = `
      <header class="bar"><div class="brand"><img src="/logo.png" alt=""><b>Social</b></div>
        <button class="roundbtn" data-a="people" aria-label="Cerca persone">${ic('search')}</button>
        <button class="roundbtn" data-a="msgs" aria-label="Messaggi">${ic('msg')}<em class="dot" data-badge="msgs" hidden></em></button></header>
      <div class="stories" id="stories"></div>
      <div id="feed-list"><div class="sk"></div><div class="sk"></div></div>
      <div class="more" id="feed-more"></div>`;
    s.addEventListener('scroll', () => { if (s.scrollTop + s.clientHeight > s.scrollHeight - 600) moreFeed(); }, { passive: true });
    paintBadges();
  }
  if (!refresh && feedRows.length) { paintFeed(); }
  loadStories();
  feedEnd = false; feedBusy = false;
  try { feedRows = await api.feed(); feedEnd = feedRows.length < 20; paintFeed(); } catch (x) { $('#feed-list').innerHTML = empty('wifi', 'Non riesco a caricare i post', x.message, 'feed-reload', 'Riprova'); }
};
async function moreFeed() {
  if (feedEnd || feedBusy || !feedRows.length) return; feedBusy = true;
  try { const r = await api.feed(feedRows[feedRows.length - 1].created_at); feedEnd = r.length < 20; feedRows.push(...r); paintFeed(); } catch { /* riprova al prossimo scorrimento */ }
  feedBusy = false;
}
function empty(icon, t, s, a, b) { return `<div class="empty">${ic(icon)}<b>${esc(t)}</b>${s ? `<p>${esc(s)}</p>` : ''}${a ? `<button class="btn sm" data-a="${a}">${esc(b)}</button>` : ''}</div>`; }
function postCard(p, full) {
  const prof = { id: p.author, handle: p.handle, display_name: p.display_name, avatar_path: p.avatar_path, verified: p.verified };
  return `<article class="post" data-id="${p.id}">
    <header><button class="who" data-a="profile" data-id="${p.author}">${av(prof)}<span><b>${nameOf(p.handle ? prof : null)}${badge(prof)}</b><small>${p.handle ? '@' + esc(p.handle) + ' · ' : ''}${ago(p.created_at)}${p.visibility === 'friends' ? ' · ' + ic('users', 'xs') : ''}</small></span></button>
      <button class="roundbtn sm" data-a="post-menu" data-id="${p.id}" data-author="${p.author}" aria-label="Altro">${ic('more')}</button></header>
    ${p.body ? `<p class="txt${!full && p.body.length > 280 ? ' clip' : ''}">${esc(p.body)}</p>` : ''}
    ${p.media_path ? `<div class="media"><img data-img="${esc(p.media_path)}" alt="" loading="lazy"></div>` : ''}
    <footer><button class="act${p.liked ? ' on' : ''}" data-a="like" data-id="${p.id}" aria-pressed="${!!p.liked}">${ic('heart')}<span>${p.likes || ''}</span></button>
      <button class="act" data-a="comments" data-id="${p.id}">${ic('msg')}<span>${p.comments || ''}</span></button>
      <button class="act" data-a="share-post" data-id="${p.id}">${ic('share')}</button></footer>
  </article>`;
}
function paintFeed() {
  const l = $('#feed-list'); if (!l) return;
  l.innerHTML = feedRows.length ? feedRows.map(p => postCard(p)).join('') : empty('users', 'Qui vedrai i post', 'Aggiungi amici o pubblica tu il primo post.', 'people', 'Trova persone');
  $('#feed-more').textContent = feedRows.length && feedEnd ? 'Hai visto tutto' : '';
  hydrate(l);
}

/* storie */
let storyGroups = [];
async function loadStories() {
  const el = $('#stories'); if (!el) return;
  let rows = [];
  try { rows = await api.stories(); } catch { /* */ }
  const by = new Map(); for (const r of rows) { if (!by.has(r.author)) by.set(r.author, []); by.get(r.author).push(r); }
  const profs = await api.profiles([...by.keys()]).catch(() => ({})); Object.assign(profCache, profs);
  const seen = JSON.parse(ls.get('sseen') || '{}');
  storyGroups = [...by.entries()].filter(([a]) => a !== auth.uid).map(([a, list]) => ({ author: a, p: profs[a], list, unseen: list.some(x => !seen[x.id]) }))
    .sort((x, y) => (y.unseen - x.unseen) || (new Date(y.list.at(-1).created_at) - new Date(x.list.at(-1).created_at)));
  const mine = by.get(auth.uid) || [];
  el.innerHTML = `<button class="st me" data-a="${mine.length ? 'story-open' : 'new-story'}" data-id="${auth.uid}">${av(api.me, 'lg' + (mine.length ? ' ring' : ''))}<i>${ic('plus')}</i><span>La tua storia</span></button>` +
    storyGroups.map(g => `<button class="st" data-a="story-open" data-id="${g.author}">${av(g.p || { id: g.author }, 'lg ring' + (g.unseen ? '' : ' seen'))}<span>${esc(g.p?.display_name?.split(' ')[0] || g.p?.handle || '')}</span></button>`).join('');
  if (mine.length) storyGroups.unshift({ author: auth.uid, p: api.me, list: mine, unseen: false });
  hydrate(el);
}
let sv = null;
function openStory(author) {
  const gi = storyGroups.findIndex(g => g.author === author); if (gi < 0) return;
  sv = { gi, i: 0, t: 0, raf: 0, start: 0, paused: false };
  renderStory();
}
async function renderStory() {
  const g = storyGroups[sv.gi], st = g.list[sv.i], el = $('#story');
  const seen = JSON.parse(ls.get('sseen') || '{}'); seen[st.id] = 1; ls.set('sseen', JSON.stringify(seen));
  el.innerHTML = `<div class="story">
    <div class="bars">${g.list.map((x, i) => `<i><b style="width:${i < sv.i ? 100 : 0}%"></b></i>`).join('')}</div>
    <div class="s-head">${av(g.p || { id: g.author })}<b>${nameOf(g.p)}</b><small>${ago(st.created_at)}</small><span class="sp"></span>
      ${g.author === auth.uid ? `<button class="roundbtn sm" data-s="del">${ic('trash')}</button>` : `<button class="roundbtn sm" data-s="report">${ic('flag')}</button>`}<button class="roundbtn sm" data-s="close">${ic('x')}</button></div>
    <img class="s-img" data-img="${esc(st.media_path)}" alt="">
    ${st.caption ? `<p class="s-cap">${esc(st.caption)}</p>` : ''}
    <button class="s-prev" data-s="prev" aria-label="Precedente"></button><button class="s-next" data-s="next" aria-label="Successiva"></button></div>`;
  syncGlass(true);
  el.onclick = async e => {
    const k = e.target.closest('[data-s]')?.dataset.s; if (!k) return;
    if (k === 'close') closeStory(); else if (k === 'next') stepStory(1); else if (k === 'prev') stepStory(-1);
    else if (k === 'del') { sv.paused = true; if (await ask('Eliminare la storia?', '', 'Elimina', true)) { await api.deleteStory(st.id).catch(fail); closeStory(); loadStories(); } else sv.paused = false; }
    else if (k === 'report') { sv.paused = true; closeStory(); reportFlow('story', st.id); }
  };
  await hydrate(el);
  const bar = el.querySelectorAll('.bars b')[sv.i];
  cancelAnimationFrame(sv.raf); sv.start = performance.now(); let acc = 0, lastT = performance.now();
  const tick = now => {
    if (!sv) return;
    if (!sv.paused) acc += now - lastT; lastT = now;
    bar.style.width = Math.min(100, acc / 50) + '%';
    if (acc >= 5000) { stepStory(1); return; }
    sv.raf = requestAnimationFrame(tick);
  };
  sv.raf = requestAnimationFrame(tick);
}
function stepStory(d) {
  const g = storyGroups[sv.gi]; sv.i += d;
  if (sv.i >= g.list.length) { sv.gi++; sv.i = 0; if (sv.gi >= storyGroups.length) { closeStory(); return; } }
  if (sv.i < 0) { sv.gi--; if (sv.gi < 0) { sv.gi = 0; sv.i = 0; } else sv.i = storyGroups[sv.gi].list.length - 1; }
  renderStory();
}
function closeStory() { if (sv) cancelAnimationFrame(sv.raf); sv = null; $('#story').innerHTML = ''; syncGlass(true); loadStories(); }

/* ================= POST: commenti ================= */
R.post = async id => {
  const s = $('#s-post');
  s.innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Indietro">${ic('back')}</button><h2>Commenti</h2></header><div id="post-one"></div><div id="cmts"></div>
    <form class="composer" id="f-cmt"><input name="t" maxlength="500" placeholder="Scrivi un commento…" autocomplete="off" enterkeyhint="send"><button class="send" aria-label="Invia">${ic('send')}</button></form>`;
  const p = findPost(id);
  if (p) { $('#post-one').innerHTML = postCard(p, true); hydrate($('#post-one')); }
  const paint = async () => {
    try {
      const list = await api.comments(id); const profs = await api.profiles(list.map(c => c.author)); Object.assign(profCache, profs);
      $('#cmts').innerHTML = list.length ? list.map(c => `<div class="cmt">${av(profs[c.author] || { id: c.author }, 'sm')}<div><b>${nameOf(profs[c.author])}</b> <small>${ago(c.created_at)}</small><p>${esc(c.body)}</p></div>
        ${c.author === auth.uid || p?.author === auth.uid ? `<button class="roundbtn xs" data-a="cmt-del" data-id="${c.id}" aria-label="Elimina">${ic('trash')}</button>` : `<button class="roundbtn xs" data-a="cmt-report" data-id="${c.id}" aria-label="Segnala">${ic('flag')}</button>`}</div>`).join('')
        : `<p class="sub center">Ancora nessun commento.</p>`;
      hydrate($('#cmts'));
    } catch (x) { fail(x); }
  };
  paint();
  $('#f-cmt').onsubmit = async e => {
    e.preventDefault(); const i = e.target.t, t = i.value.trim(); if (!t) return;
    i.value = '';
    try { await api.comment(id, t); if (p) p.comments = (p.comments || 0) + 1; paint(); } catch (x) { i.value = t; fail(x); }
  };
  s.dataset.post = id;
};

/* ================= CREA ================= */
function openCreate() {
  sheet(`<h3>Crea</h3><div class="grid3">
    <button class="tile" data-c="post">${ic('edit')}<b>Post</b><span>Testo e foto</span></button>
    <button class="tile" data-c="story">${ic('image')}<b>Storia</b><span>Sparisce in 24 ore</span></button>
    <button class="tile" data-c="event">${ic('calendar')}<b>Evento</b><span>${api.me?.verified_at ? 'Organizza un incontro' : 'Serve la verifica'}</span></button></div>`);
  $('#sheet-body').onclick = e => {
    const c = e.target.closest('[data-c]')?.dataset.c; if (!c) return; closeSheet(true);
    if (c === 'post') go('newpost'); else if (c === 'story') pickStory(); else newEvent();
  };
}
function pickPhoto(cb) {
  const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*';
  i.onchange = () => { const f = i.files?.[0]; if (f) cb(f); }; i.click();
}
R.newpost = () => {
  const minor = api.me.band === 'minor';
  let blob = null;
  $('#s-newpost').innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Annulla">${ic('x')}</button><h2>Nuovo post</h2><button class="btn sm" id="np-go" disabled>Pubblica</button></header>
    <div class="compose">${av(api.me)}<textarea id="np-t" maxlength="2000" placeholder="Cosa succede vicino a te?"></textarea></div>
    <div class="np-img" id="np-img" hidden><img alt=""><button class="roundbtn sm" id="np-rm" aria-label="Togli la foto">${ic('x')}</button></div>
    <div class="np-tools"><button class="pill" id="np-ph">${ic('image')}Foto</button>
      ${minor ? `<span class="pill static">${ic('users')}Solo amici</span>` : `<div class="seg sm" id="np-vis"><button data-v="friends" class="on">${ic('users')}Amici</button><button data-v="public">${ic('globe')}Tutti</button></div>`}</div>
    ${minor ? '<p class="fine">Chi ha meno di 18 anni pubblica solo per gli amici.</p>' : '<p class="fine">«Tutti» vuol dire chiunque usi Vicina Social; i minorenni vedono i post pubblici, ma non possono essere contattati senza richiesta.</p>'}`;
  let vis = 'friends';
  const ta = $('#np-t'), go_ = $('#np-go');
  const upd = () => { go_.disabled = !ta.value.trim() && !blob; };
  ta.oninput = upd; setTimeout(() => ta.focus(), 250);
  $('#np-vis')?.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; vis = b.dataset.v; $('#np-vis').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
  $('#np-ph').onclick = () => pickPhoto(async f => { try { blob = await shrink(f, 1440); const u = URL.createObjectURL(blob); $('#np-img').hidden = false; $('#np-img img').src = u; upd(); } catch (x) { fail(x); } });
  $('#np-rm').onclick = () => { blob = null; $('#np-img').hidden = true; upd(); };
  go_.onclick = async () => {
    go_.disabled = true; go_.textContent = 'Pubblico…';
    try {
      const media_path = blob ? await upload(blob) : null;
      await api.post({ body: ta.value.trim() || null, media_path, visibility: vis });
      toast('Pubblicato'); stack = []; cur = 'feed'; curArgs = []; show('feed'); R.feed(true);
    } catch (x) { fail(x); go_.disabled = false; go_.textContent = 'Pubblica'; }
  };
};
function pickStory() {
  pickPhoto(async f => {
    let blob; try { blob = await shrink(f, 1440); } catch (x) { fail(x); return; }
    const u = URL.createObjectURL(blob);
    sheet(`<h3>Nuova storia</h3><div class="st-prev"><img src="${u}" alt=""></div><input id="st-cap" maxlength="120" placeholder="Aggiungi una didascalia (facoltativa)"><p class="fine">La vedono i tuoi amici per 24 ore.</p><button class="btn" id="st-go">Pubblica la storia</button>`);
    $('#st-go').onclick = async () => {
      $('#st-go').disabled = true;
      try { const p = await upload(blob); await api.story(p, $('#st-cap').value.trim()); closeSheet(true); toast('Storia pubblicata'); loadStories(); } catch (x) { fail(x); $('#st-go').disabled = false; }
    };
  });
}

/* ================= EVENTI ================= */
let evFilter = 'next', evRows = [];
R.eventi = async () => {
  const s = $('#s-eventi');
  if (!s.dataset.ready) {
    s.dataset.ready = 1;
    s.innerHTML = `<header class="bar"><h1>Eventi</h1><button class="btn sm" data-a="new-event">${ic('plus')}Crea</button></header>
      <div class="chips" id="ev-f"><button data-f="next" class="on">Prossimi</button><button data-f="mine">Partecipo</button><button data-f="created">Creati da me</button></div>
      <div id="ev-list"><div class="sk"></div><div class="sk"></div></div>`;
    $('#ev-f').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; evFilter = b.dataset.f; $('#ev-f').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); paintEvents(); };
  }
  try { evRows = await api.events(); const pr = await api.profiles(evRows.map(e => e.creator)); Object.assign(profCache, pr); paintEvents(); }
  catch (x) { $('#ev-list').innerHTML = empty('wifi', 'Non riesco a caricare gli eventi', x.message, 'ev-reload', 'Riprova'); }
};
const inEv = e => (e.event_members || []).some(m => m.user_id === auth.uid);
function evCard(e) {
  const d = new Date(e.starts_at), n = (e.event_members || []).length, full = e.max_people && n >= e.max_people;
  return `<button class="ev" data-a="event" data-id="${e.id}">
    <span class="ev-date"><small>${MESI[d.getMonth()]}</small><b>${d.getDate()}</b></span>
    <span class="ev-body"><b>${esc(e.title)}</b><small>${ic('clock', 'xs')}${when(e.starts_at)}</small><small>${ic('pin', 'xs')}${esc(e.place_name)}</small>
      <span class="tags"><em>${n}${e.max_people ? '/' + e.max_people : ''} partecipanti</em>${inEv(e) ? '<em class="ok">Partecipi</em>' : ''}${full && !inEv(e) ? '<em>Completo</em>' : ''}${e.adults_only ? '<em>18+</em>' : ''}</span></span></button>`;
}
function paintEvents() {
  const l = $('#ev-list'); if (!l) return;
  const rows = evRows.filter(e => evFilter === 'mine' ? inEv(e) : evFilter === 'created' ? e.creator === auth.uid : true);
  l.innerHTML = rows.length ? rows.map(evCard).join('') : empty('calendar', evFilter === 'next' ? 'Nessun evento in arrivo' : 'Niente qui', evFilter === 'next' ? 'Organizzane uno tu: serve la verifica del volto.' : '', evFilter === 'next' ? 'new-event' : '', 'Crea un evento');
}
R.event = async id => {
  const s = $('#s-event'); s.innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Indietro">${ic('back')}</button><h2>Evento</h2></header><div class="sk"></div>`;
  let e; try { e = await api.event(id); } catch (x) { fail(x); return; }
  if (!e) { s.innerHTML += empty('calendar', 'Evento non disponibile', '', '', ''); return; }
  const members = (e.event_members || []).map(m => m.user_id), pr = await api.profiles([e.creator, ...members]).catch(() => ({}));
  const mine = e.creator === auth.uid, joined = members.includes(auth.uid), full = e.max_people && members.length >= e.max_people;
  const d = new Date(e.starts_at);
  s.innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Indietro">${ic('back')}</button><h2>Evento</h2><button class="roundbtn" data-a="event-menu" data-id="${e.id}" aria-label="Altro">${ic('more')}</button></header>
    <div class="ev-hero"><span class="ev-date big"><small>${MESI[d.getMonth()]}</small><b>${d.getDate()}</b></span><h1>${esc(e.title)}</h1>
      <button class="who" data-a="profile" data-id="${e.creator}">${av(pr[e.creator] || { id: e.creator }, 'sm')}<span><small>Organizza</small><b>${nameOf(pr[e.creator])}${badge(pr[e.creator])}</b></span></button></div>
    <div class="card list">
      <div class="li">${ic('clock')}<span><b>${when(e.starts_at)}</b>${e.ends_at ? `<small>Fino alle ${hhmm(new Date(e.ends_at))}</small>` : ''}</span></div>
      <a class="li" ${e.lat != null ? `href="${IOS ? 'maps://?q=' : 'geo:0,0?q='}${e.lat},${e.lng}"` : ''}>${ic('pin')}<span><b>${esc(e.place_name)}</b>${e.lat != null ? '<small>Apri nelle mappe</small>' : ''}</span></a>
      <div class="li">${ic('users')}<span><b>${members.length}${e.max_people ? ' su ' + e.max_people : ''} partecipanti</b>${e.adults_only ? '<small>Solo maggiorenni</small>' : '<small>Aperto a tutti, dai 14 anni</small>'}</span></div>
    </div>
    ${e.body ? `<p class="body">${esc(e.body)}</p>` : ''}
    <div class="faces">${members.slice(0, 12).map(m => `<button data-a="profile" data-id="${m}">${av(pr[m] || { id: m }, 'sm')}</button>`).join('')}</div>
    ${mine ? `<button class="btn ghost danger-t" data-a="event-del" data-id="${e.id}">Annulla l’evento</button>`
      : joined ? `<button class="btn ghost" data-a="event-join" data-id="${e.id}" data-on="0">Non partecipo più</button>`
      : `<button class="btn" data-a="event-join" data-id="${e.id}" data-on="1" ${full ? 'disabled' : ''}>${full ? 'Posti esauriti' : 'Partecipa'}</button>`}
    <p class="fine">Incontri dal vivo: scegli luoghi pubblici e avvisa qualcuno di cui ti fidi. Con Vicina puoi condividere la posizione con la tua cerchia.</p>`;
  hydrate(s);
};
function newEvent() {
  if (!api.me.verified_at) {
    sheet(`<div class="center">${ic('scan', 'xl')}<h3>Verifica il volto per creare eventi</h3><p class="sub">Chi organizza un incontro dal vivo deve essere una persona reale. La scansione 3D dura meno di un minuto e resta sul telefono.</p></div><button class="btn" data-k="scan">Inizia la verifica</button>`);
    $('#sheet-body').onclick = e => { if (e.target.closest('[data-k="scan"]')) { closeSheet(true); doScan(); } };
    return;
  }
  go('newevent');
}
R.newevent = () => {
  const adult = api.me.band === 'adult';
  const t = new Date(Date.now() + 864e5); t.setMinutes(0);
  const dd = t.toISOString().slice(0, 10);
  $('#s-newevent').innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Annulla">${ic('x')}</button><h2>Nuovo evento</h2></header>
    <form class="form" id="f-ev">
      <label>Titolo<input name="title" required minlength="3" maxlength="80" placeholder="Es. Partita di calcetto al parco"></label>
      <label>Descrizione<textarea name="body" maxlength="1500" rows="4" placeholder="Cosa si fa, cosa portare…"></textarea></label>
      <label>Luogo<input name="place" required maxlength="120" placeholder="Es. Parco Sempione, ingresso Arco"></label>
      <label class="check sw-row"><span>Metti l’evento sulla mappa nel punto in cui sei ora</span><input type="checkbox" name="here"></label>
      <div class="row2"><label>Giorno<input name="day" type="date" required value="${dd}" min="${new Date().toISOString().slice(0, 10)}"></label><label>Ora<input name="time" type="time" required value="${String(t.getHours()).padStart(2, '0')}:00"></label></div>
      <div class="row2"><label>Fine (facoltativa)<input name="end" type="time"></label><label>Posti (facoltativo)<input name="max" type="number" min="2" max="500" inputmode="numeric"></label></div>
      ${adult ? '<label class="check sw-row"><span>Solo maggiorenni</span><input type="checkbox" name="adults"></label>' : ''}
      <button class="btn" type="submit">Pubblica l’evento</button>
    </form>`;
  $('#f-ev').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.target.querySelector('[type=submit]'); b.disabled = true;
    try {
      const start = new Date(f.get('day') + 'T' + f.get('time'));
      if (!(start > new Date(Date.now() - 3600e3))) throw new Error('Scegli un giorno e un’ora futuri.');
      let end = null; if (f.get('end')) { end = new Date(f.get('day') + 'T' + f.get('end')); if (end <= start) end = new Date(end.getTime() + 864e5); }
      let pos = null; if (f.get('here')) { pos = await position(); if (!pos) throw new Error('Non riesco a leggere la posizione: togli la spunta o attiva la localizzazione.'); }
      const ev = await api.createEvent({ title: f.get('title').trim(), body: f.get('body').trim() || null, place_name: f.get('place').trim(), starts_at: start.toISOString(), ends_at: end?.toISOString() || null,
        max_people: f.get('max') ? +f.get('max') : null, adults_only: !!f.get('adults'), lat: pos?.lat ?? null, lng: pos?.lng ?? null });
      await api.joinEvent(ev.id, true).catch(() => {});
      toast('Evento pubblicato'); stack = []; cur = 'eventi'; show('eventi'); R.eventi(); setTimeout(() => go('event', ev.id), 50);
    } catch (x) { fail(x); b.disabled = false; }
  };
};

/* ================= MAPPA ================= */
let mapObj = null, mapBusy = false, stopLocs = null;
R.mappa = async () => {
  const s = $('#s-mappa');
  if (!s.dataset.ready) {
    s.dataset.ready = 1;
    s.innerHTML = `<div class="map-wrap"><div id="map"></div><div class="map-msg" id="map-msg" hidden></div></div>
      <div class="m-head"><div class="m-card"><span class="fl"><b>La mia posizione</b><small id="m-sub"></small></span><i class="sw" id="m-sw" role="switch" data-a="loc-toggle"></i></div></div>
      <div class="m-list" id="m-list"></div>`;
  }
  paintLocSwitch();
  if (!mapObj && !mapBusy) {
    mapBusy = true;
    const p = await position(false) || { lat: 41.9, lng: 12.5, z: 5.5 };
    try { mapObj = await createMapLazy($('#map'), p); } catch { const m = $('#map-msg'); m.hidden = false; m.innerHTML = '<b>Mappa non disponibile</b><span>Controlla la connessione e riprova.</span><button class="btn sm" data-a="map-retry">Riprova</button>'; }
    mapBusy = false;
  }
  paintMap();
  if (!stopLocs) stopLocs = api.liveLocations(() => { if (cur === 'mappa') paintMap(); });
};
const createMapLazy = async (el, p) => (await import('./map.js')).createMap(el, { center: p });
function paintLocSwitch() {
  const on = !!api.me?.share_location;
  $('#m-sw')?.classList.toggle('on', on); $('#m-sw')?.setAttribute('aria-checked', on);
  if ($('#m-sub')) $('#m-sub').textContent = on ? 'La vedono i tuoi amici, finché l’app è aperta' : 'Spenta: nessuno vede dove sei';
}
async function paintMap() {
  if (!mapObj) return;
  let locs = [], evs = [];
  try { [locs, evs] = await Promise.all([api.locations(), api.events()]); } catch { return; }
  const pr = await api.profiles(locs.map(l => l.user_id)).catch(() => ({})); Object.assign(profCache, pr);
  mapObj.set('f', locs.map(l => ({ id: l.user_id, lng: l.lng, lat: l.lat, cls: 'pin-f' + (l.user_id === auth.uid ? ' me' : ''), label: nameOf(pr[l.user_id]),
    html: `${av(pr[l.user_id] || { id: l.user_id })}<small>${l.user_id === auth.uid ? 'Tu' : esc((pr[l.user_id]?.display_name || '').split(' ')[0])} · ${ago(l.updated_at)}</small>`,
    onTap: () => l.user_id !== auth.uid && go('profile', l.user_id) })));
  const evOn = evs.filter(e => e.lat != null);
  mapObj.set('e', evOn.map(e => ({ id: e.id, lng: e.lng, lat: e.lat, cls: 'pin-e', label: e.title, html: `${ic('calendar')}`, onTap: () => go('event', e.id) })));
  hydrate($('#map'));
  const fl = locs.filter(l => l.user_id !== auth.uid);
  $('#m-list').innerHTML = fl.length ? fl.map(l => `<button class="m-f" data-a="map-focus" data-lat="${l.lat}" data-lng="${l.lng}">${av(pr[l.user_id] || { id: l.user_id }, 'sm')}<span>${esc((pr[l.user_id]?.display_name || '').split(' ')[0])}</span></button>`).join('')
    : `<p class="m-none">${fr.friends.size ? 'Nessun amico sta condividendo la posizione ora.' : 'Aggiungi amici: qui vedrai chi condivide la posizione.'}</p>`;
  hydrate($('#m-list'));
  if (!paintMap.fitted) { paintMap.fitted = true; const pts = [...locs.map(l => [l.lng, l.lat]), ...evOn.map(e => [e.lng, e.lat])]; if (pts.length) mapObj.fit(pts); }
}
let shareT = null;
async function startSharing() {
  clearInterval(shareT);
  const tickLoc = async () => { if (document.hidden) return; const p = await position(false); if (p) await api.setLocation(p).catch(() => {}); };
  await tickLoc(); shareT = setInterval(tickLoc, 60000);
}
async function toggleLocation() {
  const on = !api.me.share_location;
  if (on) {
    const ok = await ask('Condividere la posizione?', 'I tuoi amici la vedranno sulla mappa mentre l’app è aperta. Si spegne da sola dopo 2 ore senza aggiornamenti, e puoi toglierla quando vuoi.', 'Condividi');
    if (!ok) return;
    const p = await position(true); if (!p) { toast('Attiva la localizzazione per Vicina Social nelle impostazioni.'); return; }
    try { await api.updateMe({ share_location: true }); await api.setLocation(p); startSharing(); } catch (x) { fail(x); }
  } else {
    try { await api.updateMe({ share_location: false }); clearInterval(shareT); } catch (x) { fail(x); }
  }
  paintLocSwitch(); paintMap(); if (cur === 'tu') R.tu();
}

/* ================= PERSONE ================= */
R.people = () => {
  const s = $('#s-people');
  s.innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Indietro">${ic('back')}</button><label class="search">${ic('search')}<input id="pp-q" type="search" placeholder="Cerca per nome o @utente" autocomplete="off" autocapitalize="off" enterkeyhint="search"></label></header>
    <div id="pp-list"></div>`;
  let t = null;
  const run = async () => {
    const q = $('#pp-q').value.trim().replace(/^@/, '');
    if (q.length < 2) { paintPeopleSuggest(); return; }
    try { const r = await api.search(q); $('#pp-list').innerHTML = r.length ? r.map(personRow).join('') : `<p class="sub center">Nessuno trovato.</p>`; hydrate($('#pp-list')); } catch (x) { fail(x); }
  };
  $('#pp-q').oninput = () => { clearTimeout(t); t = setTimeout(run, 300); };
  paintPeopleSuggest(); setTimeout(() => $('#pp-q')?.focus(), 250);
};
async function paintPeopleSuggest() {
  const ids = [...fr.incoming, ...fr.friends]; const pr = await api.profiles(ids).catch(() => ({}));
  const inc = [...fr.incoming].map(i => pr[i]).filter(Boolean), fs = [...fr.friends].map(i => pr[i]).filter(Boolean);
  $('#pp-list').innerHTML = (inc.length ? `<h4>Richieste di amicizia</h4>${inc.map(personRow).join('')}` : '') + (fs.length ? `<h4>Amici</h4>${fs.map(personRow).join('')}` : '') +
    (!inc.length && !fs.length ? `<p class="sub center">Cerca qualcuno per nome o nome utente.</p>` : '');
  hydrate($('#pp-list'));
}
function relBtn(id) {
  if (fr.friends.has(id)) return `<span class="tag ok">${ic('check', 'xs')}Amici</span>`;
  if (fr.incoming.has(id)) return `<button class="btn xs" data-a="fr-accept" data-id="${id}">Accetta</button>`;
  if (fr.outgoing.has(id)) return `<span class="tag">Richiesta inviata</span>`;
  return `<button class="btn xs ghost" data-a="fr-add" data-id="${id}">${ic('userplus', 'xs')}Aggiungi</button>`;
}
const personRow = p => `<div class="person"><button class="who" data-a="profile" data-id="${p.id}">${av(p)}<span><b>${nameOf(p)}${badge(p)}</b><small>@${esc(p.handle)}</small></span></button>${relBtn(p.id)}</div>`;

R.profile = async id => {
  if (id === auth.uid) { tab('tu'); return; }
  const s = $('#s-profile'); s.dataset.id = id;
  s.innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Indietro">${ic('back')}</button><span class="sp"></span><button class="roundbtn" data-a="user-menu" data-id="${id}" aria-label="Altro">${ic('more')}</button></header><div class="sk"></div>`;
  let p, posts = [];
  try { [p, posts] = await Promise.all([api.profile(id), api.postsOf(id)]); } catch (x) { fail(x); return; }
  if (!p) { s.querySelector('.sk').outerHTML = empty('lock', 'Profilo non visibile', 'Questo profilo non è disponibile per te.', '', ''); return; }
  profCache[id] = p;
  s.querySelector('.sk').outerHTML = `<div class="prof">${av(p, 'xl')}<h1>${nameOf(p)}${badge(p)}</h1><p class="h">@${esc(p.handle)}</p>${p.bio ? `<p class="bio">${esc(p.bio)}</p>` : ''}
      <div class="row2">${fr.friends.has(id) ? `<button class="btn ghost" data-a="fr-remove" data-id="${id}">${ic('check', 'xs')}Amici</button>` : fr.incoming.has(id) ? `<button class="btn" data-a="fr-accept" data-id="${id}">Accetta l’amicizia</button>` : fr.outgoing.has(id) ? `<button class="btn ghost" data-a="fr-remove" data-id="${id}">Richiesta inviata</button>` : `<button class="btn" data-a="fr-add" data-id="${id}">${ic('userplus', 'xs')}Aggiungi</button>`}
      <button class="btn ghost" data-a="dm" data-id="${id}">${ic('msg', 'xs')}Messaggio</button></div></div>
    <div class="grid" id="pf-posts">${posts.length ? posts.map(tile).join('') : `<p class="sub center wide">${fr.friends.has(id) ? 'Nessun post.' : 'Nessun post visibile. Alcuni post si vedono solo tra amici.'}</p>`}</div>`;
  hydrate(s);
};
const tile = p => `<button class="tl" data-a="open-post" data-id="${p.id}">${p.media_path ? `<img data-img="${esc(p.media_path)}" alt="">` : `<span>${esc((p.body || '').slice(0, 90))}</span>`}</button>`;

/* ================= MESSAGGI ================= */
let msgTab = 'chat';
R.msgs = async (silent) => {
  const s = $('#s-msgs');
  if (!silent) s.innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Indietro">${ic('back')}</button><h2>Messaggi</h2><button class="roundbtn" data-a="people" aria-label="Nuovo messaggio">${ic('edit')}</button></header>
    <div class="seg" id="ms-seg"><button data-t="chat">Chat</button><button data-t="req">Richieste <em class="cnt" id="ms-req"></em></button></div><div id="ms-list"><div class="sk"></div></div>`;
  $('#ms-seg').onclick = e => { const b = e.target.closest('[data-t]'); if (b) { msgTab = b.dataset.t; R.msgs(true); } };
  try { await loadThreads(); } catch (x) { fail(x); return; }
  const others = threads.map(t => t.a === auth.uid ? t.b : t.a);
  const pr = await api.profiles(others).catch(() => ({})); Object.assign(profCache, pr);
  const reqIn = threads.filter(t => t.status === 'request' && t.requested_by !== auth.uid);
  const chats = threads.filter(t => t.status === 'active' || (t.status === 'request' && t.requested_by === auth.uid));
  $('#ms-req').textContent = reqIn.length || '';
  $('#ms-seg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.t === msgTab));
  const seen = JSON.parse(ls.get('seen') || '{}');
  const list = msgTab === 'chat' ? chats : reqIn;
  $('#ms-list').innerHTML = list.length ? list.map(t => {
    const o = t.a === auth.uid ? t.b : t.a, m = t.lastMsg, un = m && m.sender !== auth.uid && m.id > (seen[t.id] || 0);
    return `<button class="thr${un ? ' un' : ''}" data-a="thread" data-id="${t.id}">${av(pr[o] || { id: o })}<span><b>${nameOf(pr[o])}${badge(pr[o])}</b><small>${t.status === 'request' && t.requested_by === auth.uid ? 'Richiesta inviata · ' : ''}${m ? esc((m.sender === auth.uid ? 'Tu: ' : '') + m.body) : 'Nessun messaggio'}</small></span><time>${ago(t.last_at)}</time></button>`;
  }).join('') : msgTab === 'chat' ? empty('msg', 'Nessuna chat', 'Scrivi a un amico dal suo profilo.', 'people', 'Trova persone') : empty('shield', 'Nessuna richiesta', 'Quando qualcuno che non è tuo amico ti scrive, il messaggio arriva qui e decidi tu se accettarlo.', '', '');
  hydrate($('#ms-list'));
};

R.thread = async id => {
  const s = $('#s-thread'); cleanup();
  let t = threads.find(x => x.id === id);
  if (!t) { await loadThreads().catch(() => {}); t = threads.find(x => x.id === id); }
  if (!t) { fail(new Error('Conversazione non trovata.')); back(); return; }
  const o = t.a === auth.uid ? t.b : t.a;
  const p = profCache[o] || await api.profile(o).catch(() => null);
  const bandO = await api.band(o).catch(() => null);
  s.innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Indietro">${ic('back')}</button><button class="who" data-a="profile" data-id="${o}">${av(p || { id: o }, 'sm')}<span><b>${nameOf(p)}${badge(p)}</b>${p ? `<small>@${esc(p.handle)}</small>` : ''}</span></button><button class="roundbtn" data-a="user-menu" data-id="${o}" aria-label="Altro">${ic('more')}</button></header>
    <div id="th-msgs"></div><div id="th-info"></div>
    <form class="composer" id="f-msg"><input name="t" maxlength="1000" placeholder="Scrivi un messaggio…" autocomplete="off" enterkeyhint="send"><button class="send" aria-label="Invia">${ic('send')}</button></form>`;
  hydrate(s);
  let msgs = [];
  const paint = () => {
    const box = $('#th-msgs');
    box.innerHTML = msgs.map(m => `<div class="msg${m.sender === auth.uid ? ' me' : ''}"><p>${esc(m.body)}</p><time>${hhmm(new Date(m.created_at))}</time></div>`).join('');
    s.scrollTop = s.scrollHeight;
    if (msgs.length) markSeen(id, msgs[msgs.length - 1].id);
    const info = $('#th-info'), f = $('#f-msg'), mineReq = t.requested_by === auth.uid;
    let html = '', canWrite = true;
    if (t.status === 'request' && !mineReq) {
      canWrite = false;
      html = `<div class="req"><b>${nameOf(p)} vuole scriverti</b><p>${api.me.band === 'minor' && bandO === 'adult' ? 'Questa persona è maggiorenne. Accetta solo se la conosci davvero. ' : ''}Finché non accetti non può mandarti altro e non sa se hai letto. Link e contatti nelle richieste sono nascosti.</p>
        <div class="row3"><button class="btn" data-a="dm-accept" data-id="${t.id}">Accetta</button><button class="btn ghost" data-a="dm-decline" data-id="${t.id}">Rifiuta</button><button class="btn ghost danger-t" data-a="block" data-id="${o}">Blocca</button></div></div>`;
    } else if (t.status === 'request' && mineReq) {
      const sent = msgs.some(m => m.sender === auth.uid); canWrite = !sent;
      html = `<p class="fine center">${sent ? 'Richiesta inviata. Potrai scrivere ancora quando la accetta.' : 'Non siete amici: il primo messaggio arriva come richiesta. Link, numeri ed email vengono nascosti.'}</p>`;
    } else if (t.status === 'declined') { canWrite = false; html = '<p class="fine center">Questa conversazione è chiusa.</p>'; }
    info.innerHTML = html; f.hidden = !canWrite;
  };
  try { msgs = await api.messages(id); } catch (x) { fail(x); }
  paint();
  stopLive = api.live(id, m => { if (!msgs.some(x => x.id === m.id)) { msgs.push(m); paint(); } });
  $('#f-msg').onsubmit = async e => {
    e.preventDefault(); const i = e.target.t, tx = i.value.trim(); if (!tx) return; i.value = '';
    try { const m = await api.send(id, tx); if (!msgs.some(x => x.id === m.id)) msgs.push(m); t.last_at = m.created_at; paint(); } catch (x) { i.value = tx; fail(x); }
  };
  R.thread.refresh = async () => { await loadThreads(); t = threads.find(x => x.id === id) || t; paint(); };
};

/* ================= TU ================= */
R.tu = async () => {
  const s = $('#s-tu'), me = api.me; if (!me) return;
  const posts = await api.postsOf(auth.uid).catch(() => []);
  s.innerHTML = `<header class="bar"><h1>Tu</h1><span class="sp"></span><button class="roundbtn" data-a="edit-me" aria-label="Modifica il profilo">${ic('edit')}</button></header>
    <div class="prof"><button class="av-edit" data-a="avatar" aria-label="Cambia la foto">${av(me, 'xl')}<i>${ic('camera', 'xs')}</i></button><h1>${esc(me.display_name)}${badge(me)}</h1><p class="h">@${esc(me.handle)}</p>${me.bio ? `<p class="bio">${esc(me.bio)}</p>` : ''}
      <div class="stats"><button data-a="open-tu-posts"><b>${posts.length}</b><small>Post</small></button><button data-a="friends"><b>${fr.friends.size}</b><small>Amici</small></button><button data-a="friends"><b>${fr.incoming.size}</b><small>Richieste</small></button></div></div>
    <div class="card list">
      <button class="li" data-a="scan">${ic('scan')}<span><b>Verifica del volto</b><small>${me.verified_at ? 'Verificato il ' + new Date(me.verified_at).toLocaleDateString('it-IT') : 'Serve per creare eventi e scrivere ai minorenni'}</small></span>${me.verified_at ? `<span class="tag ok">${ic('check', 'xs')}Fatto</span>` : ic('chev', 'c')}</button>
      <button class="li" data-a="loc-toggle">${ic('nav')}<span><b>Posizione sulla mappa</b><small>${me.share_location ? 'La vedono i tuoi amici' : 'Spenta'}</small></span><i class="sw${me.share_location ? ' on' : ''}" role="switch" aria-checked="${!!me.share_location}"></i></button>
      <button class="li" data-a="friends">${ic('users')}<span><b>Amici e richieste</b><small>${fr.friends.size} amici${fr.incoming.size ? ' · ' + fr.incoming.size + ' da accettare' : ''}</small></span><em class="dot static" data-badge="friends" ${fr.incoming.size ? '' : 'hidden'}>${fr.incoming.size}</em>${ic('chev', 'c')}</button>
      <button class="li" data-a="blocked">${ic('ban')}<span><b>Persone bloccate</b></span>${ic('chev', 'c')}</button>
      <button class="li" data-a="rules">${ic('shield')}<span><b>Sicurezza e regole</b><small>Età, messaggi, posizione, segnalazioni</small></span>${ic('chev', 'c')}</button>
      ${glass.supported ? `<button class="li" data-a="glass">${ic('sparkle')}<span><b>Liquid Glass</b><small>Barra e avvisi in vetro di iOS</small></span><i class="sw${glassOn() ? ' on' : ''}" role="switch" aria-checked="${glassOn()}"></i></button>` : ''}
      ${NATIVE && !IOS ? `<button class="li" data-a="update">${ic('download')}<span><b>Aggiornamenti</b><small>Versione ${esc(VERSION)}</small></span>${ic('chev', 'c')}</button>` : ''}
    </div>
    <h4>I tuoi post</h4>
    <div class="grid" id="tu-posts">${posts.length ? posts.map(tile).join('') : `<p class="sub center wide">Non hai ancora pubblicato niente.</p>`}</div>
    <div class="card list">
      <button class="li" data-a="logout">${ic('logout')}<span><b>Esci</b><small>${esc(auth.email)}</small></span></button>
      <button class="li danger-t" data-a="delete-me">${ic('trash')}<span><b>Elimina il profilo Social</b><small>Post, storie, amici e messaggi. L’account Vicina resta.</small></span></button>
    </div>
    <p class="fine center">Vicina Social ${esc(VERSION)}</p>`;
  hydrate(s);
};
R.friends = async () => {
  const s = $('#s-friends');
  s.innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Indietro">${ic('back')}</button><h2>Amici</h2><button class="roundbtn" data-a="people" aria-label="Cerca persone">${ic('userplus')}</button></header><div id="fr-list"><div class="sk"></div></div>`;
  await loadFriends().catch(fail);
  const pr = await api.profiles([...fr.incoming, ...fr.friends, ...fr.outgoing]).catch(() => ({}));
  const sec = (t, ids, act) => ids.length ? `<h4>${t}</h4>` + ids.map(i => pr[i] ? `<div class="person"><button class="who" data-a="profile" data-id="${i}">${av(pr[i])}<span><b>${nameOf(pr[i])}${badge(pr[i])}</b><small>@${esc(pr[i].handle)}</small></span></button>${act(i)}</div>` : '').join('') : '';
  $('#fr-list').innerHTML = sec('Da accettare', [...fr.incoming], i => `<span class="row2 tight"><button class="btn xs" data-a="fr-accept" data-id="${i}">Accetta</button><button class="roundbtn sm" data-a="fr-remove" data-id="${i}" aria-label="Rifiuta">${ic('x')}</button></span>`)
    + sec('Amici', [...fr.friends], i => `<button class="roundbtn sm" data-a="fr-remove" data-id="${i}" aria-label="Togli dagli amici">${ic('x')}</button>`)
    + sec('Richieste inviate', [...fr.outgoing], i => `<button class="btn xs ghost" data-a="fr-remove" data-id="${i}">Annulla</button>`)
    || empty('users', 'Ancora nessun amico', 'Cerca le persone che conosci per nome o nome utente.', 'people', 'Trova persone');
  hydrate(s);
};
R.blocked = async () => {
  const s = $('#s-blocked');
  s.innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Indietro">${ic('back')}</button><h2>Persone bloccate</h2></header><div id="bl-list"><div class="sk"></div></div>`;
  try {
    const b = await api.blocks(); const pr = await api.profiles(b.map(x => x.blocked));
    $('#bl-list').innerHTML = b.length ? b.map(x => `<div class="person"><span class="who">${av(pr[x.blocked] || { id: x.blocked })}<span><b>${pr[x.blocked] ? '@' + esc(pr[x.blocked].handle) : 'Profilo'}</b><small>Bloccato ${ago(x.created_at)}</small></span></span><button class="btn xs ghost" data-a="unblock" data-id="${x.blocked}">Sblocca</button></div>`).join('')
      : empty('ban', 'Nessuno bloccato', 'Chi blocchi non può vederti, scriverti né trovarti negli eventi che organizzi.', '', '');
    hydrate(s);
  } catch (x) { fail(x); }
};
R.rules = () => {
  $('#s-rules').innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Indietro">${ic('back')}</button><h2>Sicurezza e regole</h2></header>
  <div class="doc">
    <h3>Chi può usare Vicina Social</h3><p>Chi ha almeno 14 anni. L’età viene dalla data di nascita del profilo Vicina e non si può cambiare da qui.</p>
    <h3>Ragazzi tra 14 e 17 anni</h3><ul><li>Pubblicano solo per gli amici, e le loro storie le vedono solo gli amici.</li><li>Un adulto che non è loro amico non li trova nella ricerca.</li><li>Un adulto può scrivere loro solo con una richiesta di messaggio, e solo se ha verificato il volto. Il ragazzo decide: accetta, rifiuta o blocca.</li><li>Nelle richieste link, numeri di telefono, email e nomi utente vengono nascosti, e si può mandare un solo messaggio finché la richiesta non è accettata.</li></ul>
    <h3>Messaggi tra chi non è amico</h3><p>Il primo messaggio arriva tra le «Richieste». Finché non viene accettato non si può scrivere altro.</p>
    <h3>Eventi</h3><p>Per crearne uno serve la verifica del volto: chi organizza un incontro dal vivo deve essere una persona reale. Partecipare è libero. Chi organizza può segnare l’evento come «Solo maggiorenni».</p>
    <h3>Verifica del volto</h3><p>La scansione 3D avviene sul telefono: ti chiediamo qualche movimento che una foto non può fare. Non salviamo foto né il modello del volto, solo la data della verifica riuscita.</p>
    <h3>Posizione</h3><p>È spenta finché non la attivi. La vedono solo gli amici, viene aggiornata mentre l’app è aperta e scompare da sola dopo 2 ore. Spegnendola si cancella subito.</p>
    <h3>Blocchi e segnalazioni</h3><p>Chi blocchi sparisce: niente amicizia, messaggi, post o eventi tra voi. Ogni post, commento, storia, evento e profilo si può segnalare; le segnalazioni le leggiamo noi.</p>
    <h3>I tuoi dati</h3><p>Account unico con Vicina e Vicina Extra. Puoi eliminare il profilo Social quando vuoi da «Tu»: post, storie, commenti, amicizie e messaggi vengono cancellati.</p>
    <p class="fine">Titolari: Eduardo Cona e Flavio D’Agostini · conaeduardo4@gmail.com. In caso di pericolo chiama il 112. Per i minori in difficoltà: 114 Emergenza Infanzia.</p>
  </div>`;
};
R.editme = () => {
  const me = api.me;
  $('#s-editme').innerHTML = `<header class="bar"><button class="roundbtn" data-a="back" aria-label="Annulla">${ic('x')}</button><h2>Modifica il profilo</h2></header>
    <form class="form" id="f-me">
      <label>Nome visibile<input name="display_name" required maxlength="40" value="${esc(me.display_name)}"></label>
      <label>Nome utente<div class="pre"><span>@</span><input name="handle" required minlength="3" maxlength="24" pattern="[a-z0-9_.]{3,24}" value="${esc(me.handle)}" autocapitalize="off" spellcheck="false"></div></label>
      <label>Bio<textarea name="bio" maxlength="160" rows="3">${esc(me.bio || '')}</textarea></label>
      <button class="btn" type="submit">Salva</button>
    </form>`;
  $('#f-me').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    try { await api.updateMe({ display_name: f.display_name.trim(), handle: f.handle.toLowerCase(), bio: f.bio.trim() || null }); toast('Profilo aggiornato'); back(); } catch (x) { fail(x); }
  };
};

/* ================= verifica ================= */
async function doScan() {
  syncGlass(true);
  const r = await (await import('./scan.js')).runScan($('#scan'));
  syncGlass(true);
  if (!r) return;
  try { await api.verify(r.score, r.points); toast('Profilo verificato'); if (cur === 'tu') R.tu(); }
  catch (x) { fail(x); }
}

/* ================= menu e segnalazioni ================= */
function reportFlow(kind, target) {
  const reasons = ['Spam o truffa', 'Contenuto offensivo', 'Molestie o bullismo', 'Contenuto sessuale', 'Comportamento inappropriato verso un minore', 'Violenza o pericolo', 'Profilo falso', 'Altro'];
  sheet(`<h3>Segnala</h3><p class="sub">Cosa non va? La segnalazione è anonima.</p><div class="opts">${reasons.map(r => `<button data-r="${esc(r)}">${esc(r)}</button>`).join('')}</div><p class="fine">In caso di pericolo chiama subito il 112.</p>`);
  $('#sheet-body').onclick = async e => {
    const r = e.target.closest('[data-r]')?.dataset.r; if (!r) return;
    closeSheet(true);
    try { await api.report(kind, target, r); toast('Grazie, abbiamo ricevuto la segnalazione'); } catch (x) { fail(x); }
  };
}
async function blockFlow(id) {
  const p = profCache[id];
  if (!await ask(`Bloccare ${p ? '@' + p.handle : 'questo profilo'}?`, 'Non potrà più vederti, scriverti, né partecipare ai tuoi eventi. Non riceve nessun avviso.', 'Blocca', true)) return;
  try { await api.block(id); toast('Bloccato'); await loadFriends(); feedRows = feedRows.filter(x => x.author !== id); stack = []; tab('feed'); R.feed(true); } catch (x) { fail(x); }
}
function userMenu(id) {
  sheet(`<div class="opts"><button data-m="report">${ic('flag')}Segnala il profilo</button><button data-m="block" class="danger-t">${ic('ban')}Blocca</button></div>`);
  $('#sheet-body').onclick = e => { const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return; closeSheet(true); if (m === 'report') reportFlow('user', id); else blockFlow(id); };
}

/* ================= aggiornamenti (Android) ================= */
async function update(manual) {
  const u = await checkUpdate();
  if (!u) { if (manual) toast('Hai già l’ultima versione'); return; }
  if (!manual && ls.get('skip') === u.version) return;
  sheet(`<h3>Nuova versione ${esc(u.version)}</h3>${u.notes ? `<p class="sub">${esc(u.notes)}</p>` : ''}<div class="row2"><button class="btn ghost" data-k="later">Più tardi</button><button class="btn" data-k="go">Aggiorna</button></div><p class="fine" id="up-p"></p>`);
  $('#sheet-body').onclick = async e => {
    const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
    if (k === 'later') { ls.set('skip', u.version); closeSheet(true); return; }
    e.target.disabled = true;
    try { const r = await installUpdate(u.url, p => { $('#up-p').textContent = 'Scarico… ' + p + '%'; }); if (r === 'settings') $('#up-p').textContent = 'Consenti l’installazione per Vicina Social, poi torna qui e tocca di nuovo «Aggiorna».'; }
    catch (x) { fail(x); }
    e.target.disabled = false;
  };
}

/* ================= azioni ================= */
document.addEventListener('click', async e => {
  const nb = e.target.closest('#nav button[data-tab]'); if (nb) { tab(nb.dataset.tab); return; }
  if (e.target.id === 'sheet') { closeSheet(); return; }
  const el = e.target.closest('[data-a]'); if (!el) return;
  const a = el.dataset.a, id = el.dataset.id;
  switch (a) {
    case 'back': back(); break;
    case 'auth-mode': R.auth(el.dataset.m); break;
    case 'auth-reset': { const m = $('#f-auth').email.value.trim(); if (!m) { toast('Scrivi prima la tua email.'); break; } try { await auth.reset(m); toast('Ti abbiamo mandato un’email per cambiare la password.'); } catch (x) { fail(x); } break; }
    case 'logout': if (await ask('Uscire dall’account?', 'Esci anche da Vicina Social su questo telefono.', 'Esci')) { clearInterval(shareT); if (api.me?.share_location) await api.updateMe({ share_location: false }).catch(() => {}); await auth.signOut(); } break;
    case 'rules': go('rules'); break;
    case 'people': go('people'); break;
    case 'msgs': go('msgs'); break;
    case 'thread': go('thread', id); break;
    case 'profile': if (id) go('profile', id); break;
    case 'feed-reload': R.feed(true); break;
    case 'ev-reload': R.eventi(); break;
    case 'like': {
      const p = findPost(id); if (!p) break;
      const on = !p.liked; p.liked = on; p.likes = (+p.likes || 0) + (on ? 1 : -1);
      document.querySelectorAll(`[data-a="like"][data-id="${id}"]`).forEach(b => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.querySelector('span').textContent = p.likes || ''; if (on) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); } });
      try { await api.like(id, on); } catch (x) { p.liked = !on; p.likes += on ? -1 : 1; fail(x); paintFeed(); }
      break;
    }
    case 'comments': go('post', id); break;
    case 'open-post': {
      try { const p = await api.postOne(id); if (!p) { toast('Post non disponibile'); break; } postCache.set(id, p); go('post', id); } catch (x) { fail(x); }
      break;
    }
    case 'share-post': { const p = findPost(id); await share((p?.body ? p.body.slice(0, 200) + '\n\n' : '') + 'Da Vicina Social'); break; }
    case 'post-menu': {
      const mine = el.dataset.author === auth.uid;
      sheet(`<div class="opts">${mine ? `<button data-m="del" class="danger-t">${ic('trash')}Elimina il post</button>` : `<button data-m="report">${ic('flag')}Segnala il post</button><button data-m="block" class="danger-t">${ic('ban')}Blocca l’autore</button>`}</div>`);
      $('#sheet-body').onclick = async ev => {
        const m = ev.target.closest('[data-m]')?.dataset.m; if (!m) return; closeSheet(true);
        if (m === 'del') { if (await ask('Eliminare il post?', 'Si cancellano anche i commenti e i mi piace.', 'Elimina', true)) { try { await api.deletePost(id); feedRows = feedRows.filter(x => x.id !== id); postCache.delete(id); paintFeed(); if (cur === 'post') back(); if (cur === 'tu') R.tu(); toast('Post eliminato'); } catch (x) { fail(x); } } }
        else if (m === 'report') reportFlow('post', id); else blockFlow(el.dataset.author);
      };
      break;
    }
    case 'cmt-del': if (await ask('Eliminare il commento?', '', 'Elimina', true)) { try { await api.deleteComment(id); R.post($('#s-post').dataset.post); } catch (x) { fail(x); } } break;
    case 'cmt-report': reportFlow('comment', id); break;
    case 'new-story': pickStory(); break;
    case 'story-open': openStory(id); break;
    case 'new-event': newEvent(); break;
    case 'event': go('event', id); break;
    case 'event-join': { el.disabled = true; try { await api.joinEvent(id, el.dataset.on === '1'); toast(el.dataset.on === '1' ? 'Partecipi all’evento' : 'Non partecipi più'); R.event(id); api.events().then(r => { evRows = r; paintEvents(); }).catch(() => {}); } catch (x) { fail(x); el.disabled = false; } break; }
    case 'event-del': if (await ask('Annullare l’evento?', 'Sparisce per tutti i partecipanti.', 'Annulla l’evento', true)) { try { await api.deleteEvent(id); toast('Evento annullato'); back(); R.eventi(); } catch (x) { fail(x); } } break;
    case 'event-menu': {
      const ev = evRows.find(x => x.id === id);
      sheet(`<div class="opts"><button data-m="share">${ic('share')}Condividi</button>${ev?.creator !== auth.uid ? `<button data-m="report">${ic('flag')}Segnala l’evento</button>` : ''}</div>`);
      $('#sheet-body').onclick = async x => { const m = x.target.closest('[data-m]')?.dataset.m; if (!m) return; closeSheet(true); if (m === 'report') reportFlow('event', id); else if (ev) share(`${ev.title}\n${when(ev.starts_at)} · ${ev.place_name}\n\nSu Vicina Social`); };
      break;
    }
    case 'loc-toggle': toggleLocation(); break;
    case 'map-retry': $('#map-msg').hidden = true; mapObj = null; R.mappa(); break;
    case 'map-focus': mapObj?.center({ lat: +el.dataset.lat, lng: +el.dataset.lng }); break;
    case 'fr-add': { try { const r = await api.friendRequest(id); toast(r === 'accepted' ? 'Ora siete amici' : 'Richiesta inviata'); await loadFriends(); refreshHere(); } catch (x) { fail(x); } break; }
    case 'fr-accept': { try { await api.friendAccept(id); toast('Ora siete amici'); await loadFriends(); refreshHere(); } catch (x) { fail(x); } break; }
    case 'fr-remove': {
      const t = fr.friends.has(id) ? 'Togliere dagli amici?' : fr.incoming.has(id) ? 'Rifiutare la richiesta?' : 'Annullare la richiesta?';
      if (await ask(t, '', 'Conferma', fr.friends.has(id))) { try { await api.friendRemove(id); await loadFriends(); refreshHere(); } catch (x) { fail(x); } }
      break;
    }
    case 'dm': { try { const t = await api.open(id); await loadThreads(); go('thread', t.id); } catch (x) { fail(x); } break; }
    case 'dm-accept': case 'dm-decline': { try { await api.respond(id, a === 'dm-accept'); toast(a === 'dm-accept' ? 'Richiesta accettata' : 'Richiesta rifiutata'); if (a === 'dm-accept') R.thread.refresh?.(); else back(); } catch (x) { fail(x); } break; }
    case 'block': blockFlow(id); break;
    case 'unblock': { try { await api.unblock(id); toast('Sbloccato'); R.blocked(); } catch (x) { fail(x); } break; }
    case 'user-menu': userMenu(id); break;
    case 'scan': if (api.me.verified_at) toast('Il tuo profilo è già verificato'); else doScan(); break;
    case 'friends': go('friends'); break;
    case 'blocked': go('blocked'); break;
    case 'edit-me': go('editme'); break;
    case 'open-tu-posts': $('#tu-posts')?.scrollIntoView({ behavior: 'smooth' }); break;
    case 'avatar': pickPhoto(async f => { try { const b = await shrink(f, 512, true); const p = await upload(b); await api.updateMe({ avatar_path: p }); toast('Foto aggiornata'); R.tu(); } catch (x) { fail(x); } }); break;
    case 'glass': ls.set('glass', glassOn() ? '0' : '1'); syncGlass(true); R.tu(); break;
    case 'update': update(true); break;
    case 'delete-me': if (await ask('Eliminare il profilo Social?', 'Si cancellano post, storie, commenti, amicizie, messaggi ed eventi creati da te. Il tuo account Vicina resta.', 'Elimina', true)) { try { clearInterval(shareT); await api.deleteMe(); toast('Profilo Social eliminato'); enter(); } catch (x) { fail(x); } } break;
  }
});
function refreshHere() { if (cur === 'profile') R.profile($('#s-profile').dataset.id); else if (cur === 'people') $('#pp-q')?.dispatchEvent(new Event('input')); else if (cur === 'friends') R.friends(); else if (cur === 'tu') R.tu(); }

/* ---------------- avvio ---------------- */
onResume(() => { if (!auth.uid || !api.me) return; loadThreads().catch(() => {}); loadFriends().catch(() => {}); if (cur === 'feed') R.feed(true); if (api.me.share_location) startSharing(); });
auth.onChange(uid => {
  cleanup(); stopThreads?.(); stopThreads = null; clearInterval(shareT);
  feedRows = []; evRows = []; $('#s-feed').dataset.ready = ''; $('#s-eventi').dataset.ready = '';
  if (!uid) { api.me = null; stack = []; cur = 'auth'; show('auth'); R.auth(); return; }
  enter();
});

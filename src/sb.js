// Dati di Vicina Social. Account unico con Vicina e Vicina Extra: stesso progetto Supabase, stessa email e password.
// Tutte le regole (età, amicizie, richieste di messaggio, blocchi, eventi solo per profili verificati)
// stanno nel database (supabase/social.sql): qui si chiamano soltanto.
import { createClient } from '@supabase/supabase-js';

const env = import.meta.env;
export const SB_URL = env.VITE_SUPABASE_URL || 'https://zebdtcndbaydhxdpmtlo.supabase.co';
// chiave pubblica (anon): è fatta per stare dentro le app
export const SB_KEY = env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InplYmR0Y25kYmF5ZGh4ZHBtdGxvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTExODg4MzAsImV4cCI6MjEwNjc2NDgzMH0.OXw_ExEZC6AO2zJ-IBdaKvtwDbNBhW8E4VuKUotP12s';

export const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'vicina-social-auth' } });

const MSG = {
  invalid_credentials: 'Email o password sbagliate.', user_already_exists: 'C’è già un account con questa email: accedi.', email_exists: 'C’è già un account con questa email: accedi.',
  weak_password: 'Password troppo debole: usa almeno 8 caratteri.', email_address_invalid: 'Controlla l’email.', validation_failed: 'Controlla email e password.',
  over_email_send_rate_limit: 'Troppi tentativi: riprova tra qualche minuto.', over_request_rate_limit: 'Troppi tentativi: riprova tra qualche minuto.',
  email_not_confirmed: 'Prima conferma l’email: ti abbiamo mandato un link.',
  DOB_MISSING: 'Nel tuo profilo Vicina manca la data di nascita.', UNDER_14: 'Vicina Social è per chi ha almeno 14 anni.',
  ADULT_NOT_VERIFIED: 'Per seguire o scrivere a chi ha meno di 18 anni devi prima verificare il volto.',
  BLOCKED: 'Non puoi interagire con questo profilo.', DECLINED: 'Questa persona ha rifiutato la tua richiesta.',
  REQUEST_PENDING: 'Hai già mandato la richiesta: aspetta che venga accettata.', VERIFY_FAILED: 'La verifica non è riuscita, riprova con più luce.',
  NON_VALIDO: 'Operazione non valida.'
};
export const err = e => {
  const m = String(e?.message || e || '');
  if (/fetch|network|Load failed/i.test(m)) return new Error('Non riesco a collegarmi: controlla la connessione.');
  if (/Invalid login/i.test(m)) return new Error(MSG.invalid_credentials);
  for (const k of Object.keys(MSG)) if (m.includes(k)) return new Error(MSG[k]);
  if (/duplicate key.*handle/i.test(m) || /social_profiles_handle_key/.test(m)) return new Error('Questo nome utente è già preso.');
  if (/row-level security/i.test(m)) return new Error('Non hai il permesso di farlo.');
  return new Error(MSG[e?.code] || m || 'Qualcosa non ha funzionato, riprova.');
};
const chk = r => { if (r.error) throw err(r.error); return r.data; };
const rnd = (n = 16) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');

/* ---------------- account ---------------- */
export const auth = {
  uid: null, email: '',
  onChange(cb) {
    let last;
    sb.auth.onAuthStateChange((_e, s) => {
      const id = s?.user?.id || null;
      if (id === last) return; last = id;
      this.uid = id; this.email = s?.user?.email || '';
      setTimeout(() => cb(id), 0);
    });
  },
  async signIn(email, password) { chk(await sb.auth.signInWithPassword({ email, password })); },
  async signUp(email, password) { const d = chk(await sb.auth.signUp({ email, password })); return { needsConfirm: !d.session }; },
  async reset(email) { chk(await sb.auth.resetPasswordForEmail(email)); },
  // «Accedi con Vicina»: la sessione arriva pronta dalla funzione vicina-sso
  async setSession(t) { chk(await sb.auth.setSession(t)); },
  async signOut() { const { error } = await sb.auth.signOut(); if (error) await sb.auth.signOut({ scope: 'local' }); },
  // profilo di Vicina (nome, data di nascita): serve per l'età
  async vicinaProfile() { return chk(await sb.from('profiles').select('name,surname,dob').eq('id', this.uid).maybeSingle()); },
  async createVicinaProfile(d) { chk(await sb.from('profiles').insert({ id: this.uid, name: d.name, surname: d.surname, dob: d.dob, gender: d.gender, phone: '' })); }
};

/* ---------------- foto (bucket privato, indirizzi firmati) ---------------- */
const urlCache = new Map();
export async function urls(paths) {
  const need = [...new Set(paths.filter(p => p && !urlCache.has(p)))];
  if (need.length) {
    const { data } = await sb.storage.from('social').createSignedUrls(need, 3600 * 6);
    for (const x of data || []) if (x.signedUrl) urlCache.set(x.path, x.signedUrl);
  }
  return Object.fromEntries(paths.filter(Boolean).map(p => [p, urlCache.get(p) || '']));
}
export async function upload(blob) {
  const path = `${auth.uid}/${rnd()}.jpg`;
  chk(await sb.storage.from('social').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false }));
  return path;
}

/* ---------------- profilo social ---------------- */
const PCOLS = 'id,handle,display_name,bio,avatar_path,verified_at';
export const api = {
  me: null,
  async loadMe() { this.me = chk(await sb.rpc('social_me')); return this.me; },
  async join(handle, name) { chk(await sb.rpc('social_join', { p_handle: handle, p_name: name })); return this.loadMe(); },
  async updateMe(d) { chk(await sb.from('social_profiles').update(d).eq('id', auth.uid)); return this.loadMe(); },
  async verify(score, points) { chk(await sb.rpc('social_verify', { p_score: score, p_points: points })); return this.loadMe(); },
  async deleteMe() { chk(await sb.from('social_profiles').delete().eq('id', auth.uid)); this.me = null; },

  async profiles(ids) {
    ids = [...new Set(ids)].filter(Boolean);
    if (!ids.length) return {};
    const rows = chk(await sb.from('social_profiles').select(PCOLS).in('id', ids));
    return Object.fromEntries(rows.map(r => [r.id, r]));
  },
  async profile(id) { return chk(await sb.from('social_profiles').select(PCOLS).eq('id', id).maybeSingle()); },
  async band(id) { return chk(await sb.rpc('social_band', { u: id })); },
  async search(q) {
    q = q.replace(/[%_,()]/g, '').trim();
    if (q.length < 2) return [];
    return chk(await sb.from('social_profiles').select(PCOLS).or(`handle.ilike.%${q}%,display_name.ilike.%${q}%`).neq('id', auth.uid).limit(30));
  },

  /* follower: se ci si segue a vicenda si è amici */
  async follows() { return chk(await sb.from('follows').select('follower,followee,created_at')); },
  async follow(id) { return chk(await sb.rpc('social_follow', { p_to: id })); },
  async unfollow(id) { chk(await sb.from('follows').delete().eq('follower', auth.uid).eq('followee', id)); },
  async removeFollower(id) { chk(await sb.from('follows').delete().eq('follower', id).eq('followee', auth.uid)); },
  async stats(id) { return chk(await sb.rpc('social_profile_stats', { u: id })); },
  async followList(id, kind) { return chk(await sb.rpc('social_follow_list', { u: id, p_kind: kind })); },

  /* blocchi e segnalazioni */
  async blocks() { return chk(await sb.from('blocks').select('blocked,created_at')); },
  async block(id) { chk(await sb.from('blocks').insert({ blocker: auth.uid, blocked: id })); },
  async unblock(id) { chk(await sb.from('blocks').delete().eq('blocker', auth.uid).eq('blocked', id)); },
  async report(kind, target, reason) { chk(await sb.from('reports').insert({ reporter: auth.uid, kind, target: String(target), reason })); },

  /* post */
  async feed(before) { return chk(await sb.rpc('social_feed', { p_before: before || null, p_limit: 20 })); },
  async postsOf(id) { return chk(await sb.from('posts').select('id,author,body,media_path,visibility,created_at').eq('author', id).order('created_at', { ascending: false }).limit(60)); },
  async postOne(id) {
    const p = chk(await sb.from('posts').select('id,author,body,media_path,visibility,created_at').eq('id', id).maybeSingle());
    if (!p) return null;
    const [l, c, m, pr] = await Promise.all([
      sb.from('likes').select('post_id', { count: 'exact', head: true }).eq('post_id', id),
      sb.from('comments').select('id', { count: 'exact', head: true }).eq('post_id', id),
      sb.from('likes').select('user_id').eq('post_id', id).eq('user_id', auth.uid),
      sb.from('social_profiles').select(PCOLS).eq('id', p.author).maybeSingle()]);
    const q = pr.data;
    return { ...p, likes: l.count || 0, comments: c.count || 0, liked: !!m.data?.length, handle: q?.handle, display_name: q?.display_name, avatar_path: q?.avatar_path, verified: !!q?.verified_at };
  },
  async post(d) { return chk(await sb.from('posts').insert({ author: auth.uid, ...d }).select().single()); },
  async deletePost(id) { chk(await sb.from('posts').delete().eq('id', id)); },
  async like(id, on) {
    if (on) { const r = await sb.from('likes').insert({ post_id: id, user_id: auth.uid }); if (r.error && r.error.code !== '23505') throw err(r.error); }
    else chk(await sb.from('likes').delete().eq('post_id', id).eq('user_id', auth.uid));
  },
  async comments(id) { return chk(await sb.from('comments').select('id,author,body,created_at').eq('post_id', id).order('created_at').limit(200)); },
  async comment(id, body) { return chk(await sb.from('comments').insert({ post_id: id, author: auth.uid, body }).select().single()); },
  async deleteComment(id) { chk(await sb.from('comments').delete().eq('id', id)); },

  /* storie */
  async stories() { return chk(await sb.from('stories').select('id,author,media_path,caption,music,created_at,expires_at').gt('expires_at', new Date(Date.now() - 6e4).toISOString()).order('created_at')); },
  async story(media_path, music) { return chk(await sb.from('stories').insert({ author: auth.uid, media_path, music: music || null }).select().single()); },
  async myStories() { return chk(await sb.from('stories').select('id,author,media_path,caption,music,created_at,expires_at').eq('author', auth.uid).order('created_at', { ascending: false }).limit(120)); },
  /* storie in evidenza */
  async highlights(owner) {
    const rows = chk(await sb.from('highlights').select('id,owner,title,cover_path,created_at,highlight_items(story_id,added_at,stories(id,author,media_path,caption,music,created_at))').eq('owner', owner).order('created_at'));
    return rows.map(h => ({ ...h, list: (h.highlight_items || []).map(x => x.stories).filter(Boolean).sort((a, b) => new Date(a.created_at) - new Date(b.created_at)) }));
  },
  async createHighlight(title, ids, cover_path) {
    const h = chk(await sb.from('highlights').insert({ owner: auth.uid, title, cover_path }).select().single());
    if (ids.length) chk(await sb.from('highlight_items').insert(ids.map(story_id => ({ highlight_id: h.id, story_id }))));
    return h;
  },
  async addToHighlight(hid, ids) { const r = await sb.from('highlight_items').insert(ids.map(story_id => ({ highlight_id: hid, story_id }))); if (r.error && r.error.code !== '23505') throw err(r.error); },
  async removeFromHighlight(hid, sid) { chk(await sb.from('highlight_items').delete().eq('highlight_id', hid).eq('story_id', sid)); },
  async deleteHighlight(id) { chk(await sb.from('highlights').delete().eq('id', id)); },
  async deleteStory(id) { chk(await sb.from('stories').delete().eq('id', id)); },

  /* eventi */
  async events() {
    const since = new Date(Date.now() - 3 * 3600e3).toISOString();
    return chk(await sb.from('events').select('*, event_members(user_id)').gte('starts_at', since).order('starts_at').limit(100));
  },
  async event(id) { return chk(await sb.from('events').select('*, event_members(user_id)').eq('id', id).maybeSingle()); },
  async createEvent(d) { return chk(await sb.from('events').insert({ creator: auth.uid, ...d }).select().single()); },
  async deleteEvent(id) { chk(await sb.from('events').delete().eq('id', id)); },
  async joinEvent(id, on) {
    if (on) chk(await sb.from('event_members').insert({ event_id: id, user_id: auth.uid }));
    else chk(await sb.from('event_members').delete().eq('event_id', id).eq('user_id', auth.uid));
  },

  /* posizione */
  async locations() { return chk(await sb.from('live_locations').select('*').gt('expires_at', new Date().toISOString())); },
  async setLocation(p) {
    chk(await sb.from('live_locations').upsert({ user_id: auth.uid, lat: p.lat, lng: p.lng, accuracy: p.acc ?? null, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 2 * 3600e3).toISOString() }));
  },

  /* messaggi */
  async threads() { return chk(await sb.from('dm_threads').select('*').order('last_at', { ascending: false }).limit(100)); },
  async open(id) { return chk(await sb.rpc('social_dm_open', { p_to: id })); },
  async respond(thread, accept) { return chk(await sb.rpc('social_dm_respond', { p_thread: thread, p_accept: accept })); },
  async messages(thread) { return chk(await sb.from('dm_messages').select('*').eq('thread_id', thread).order('id', { ascending: false }).limit(200)).reverse(); },
  async send(thread, body) { return chk(await sb.from('dm_messages').insert({ thread_id: thread, sender: auth.uid, body }).select().single()); },
  async lastMessages(ids) {
    if (!ids.length) return {};
    const rows = chk(await sb.from('dm_messages').select('thread_id,sender,body,id').in('thread_id', ids).order('id', { ascending: false }).limit(300));
    const out = {}; for (const r of rows) if (!out[r.thread_id]) out[r.thread_id] = r; return out;
  },
  live(thread, cb) {
    const ch = sb.channel('dm-' + thread).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'dm_messages', filter: `thread_id=eq.${thread}` }, p => cb(p.new)).subscribe();
    return () => sb.removeChannel(ch);
  },
  liveThreads(cb) {
    const ch = sb.channel('dm-threads').on('postgres_changes', { event: '*', schema: 'public', table: 'dm_threads' }, () => cb())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'dm_messages' }, () => cb()).subscribe();
    return () => sb.removeChannel(ch);
  },
  liveLocations(cb) {
    const ch = sb.channel('locs').on('postgres_changes', { event: '*', schema: 'public', table: 'live_locations' }, p => cb(p)).subscribe();
    return () => sb.removeChannel(ch);
  }
};

// ridimensiona una foto scelta dal telefono in JPEG
export function shrink(file, max = 1440, square = false) {
  return new Promise((ok, ko) => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => {
      let sx = 0, sy = 0, sw = img.width, sh = img.height;
      if (square) { const m = Math.min(sw, sh); sx = (sw - m) / 2; sy = (sh - m) / 2; sw = sh = m; }
      const s = Math.min(1, max / Math.max(sw, sh)), c = document.createElement('canvas');
      c.width = Math.round(sw * s); c.height = Math.round(sh * s);
      c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
      c.toBlob(b => b ? ok(b) : ko(new Error('foto')), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(u); ko(new Error('Questa immagine non si apre.')); };
    img.src = u;
  });
}

// musica per le storie: catalogo di Apple con anteprime di 30 secondi (funzione social-music)
export async function searchMusic(q) {
  const { data, error } = await sb.functions.invoke('social-music', { body: { q } });
  if (error || data?.error) throw new Error(data?.error || 'Ricerca della musica non disponibile, riprova.');
  return data.songs || [];
}

// «Accedi con Vicina»: come «Accedi con Google», ma con l'app Vicina installata sul telefono.
// 1) qui creiamo una chiave segreta (verifier) e ne mandiamo a Vicina solo l'impronta (challenge);
// 2) Vicina chiede conferma e ci rimanda vicinaextra://sso?code=… (o vicinasocial://…);
// 3) scambiamo codice + chiave con una sessione (funzione vicina-sso). Il codice vale 3 minuti, una volta sola.
const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* */ } } };
const b64u = a => { let s = ''; for (const b of a) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };

export async function ssoStart(app) {
  const ver = b64u(crypto.getRandomValues(new Uint8Array(32)));
  const ch = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ver))));
  ls.set('sso:v', JSON.stringify({ ver, at: Date.now() }));
  return `sso?app=${app}&ch=${ch}`;
}

export async function ssoFinish(url, app, sbUrl, sbKey) {
  const q = new URLSearchParams((String(url).split('?')[1] || '').split('#')[0]);
  if (q.get('error')) throw new Error('Accesso annullato');
  const code = q.get('code') || '';
  let ver = null; try { const o = JSON.parse(ls.get('sso:v') || 'null'); if (o && Date.now() - o.at < 15 * 60e3) ver = o.ver; } catch { /* */ }
  if (!code || !ver) throw new Error('Richiesta scaduta: tocca di nuovo «Accedi con Vicina»');
  let r;
  try { r = await fetch(`${sbUrl}/functions/v1/vicina-sso`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: sbKey, Authorization: `Bearer ${sbKey}` }, body: JSON.stringify({ code, verifier: ver, app }) }); }
  catch { throw new Error('Non riesco a collegarmi: controlla la connessione.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(j.error || 'Accesso non riuscito, riprova');
  ls.set('sso:v', '');
  return { access_token: j.access_token, refresh_token: j.refresh_token };
}

// il pulsante, come quello di Google: bianco, con il logo di Vicina
export const ssoButton = (a = 'v-login') => `<button class="vsso" type="button" data-a="${a}"><span class="vsso-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/></svg></span><span>Accedi con Vicina</span></button>`;
export const SSO_CSS = `.vsso{display:flex;align-items:center;justify-content:center;gap:12px;width:100%;min-height:50px;padding:0 18px;border-radius:999px;background:#fff;color:#1F1F1F;border:1px solid #DADCE0;font:600 16px/1 inherit;font-family:inherit;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.18)}
.vsso:active{transform:scale(.98);background:#F2F2F2}
.vsso-ic{width:28px;height:28px;border-radius:8px;display:grid;place-items:center;background:linear-gradient(150deg,#F25A66,#E5484D 45%,#B81D2A);flex:none}
.vsso-or{display:flex;align-items:center;gap:12px;margin:18px 0 6px;color:var(--mute,#8C95A5);font-size:13px;font-weight:600}
.vsso-or::before,.vsso-or::after{content:"";flex:1;height:1px;background:var(--line2,rgba(255,255,255,.13))}`;

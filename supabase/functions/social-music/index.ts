// Vicina Social · ricerca musica per le storie.
// Usa il catalogo pubblico di Apple (iTunes Search API): titolo, artista, copertina e anteprima di 30 secondi.
// Serve un utente collegato (JWT di Supabase).
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let q = '';
  try { q = String((await req.json())?.q || '').trim().slice(0, 80); } catch { /* */ }
  const u = new URL('https://itunes.apple.com/search');
  u.searchParams.set('media', 'music'); u.searchParams.set('entity', 'song'); u.searchParams.set('country', 'IT'); u.searchParams.set('limit', '25');
  u.searchParams.set('term', q || 'top hits italia');
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'VicinaSocial/1.0' } });
    if (!r.ok) return json({ error: 'Ricerca non disponibile, riprova.' }, 502);
    const j = await r.json();
    const songs = (j.results || []).filter((x: any) => x.previewUrl).map((x: any) => ({
      id: String(x.trackId), title: x.trackName, artist: x.artistName,
      art: String(x.artworkUrl100 || '').replace('100x100bb', '300x300bb'), preview: x.previewUrl, link: x.trackViewUrl
    }));
    return json({ songs });
  } catch { return json({ error: 'Ricerca non disponibile, riprova.' }, 502); }
});

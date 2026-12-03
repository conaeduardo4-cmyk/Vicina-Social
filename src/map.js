// Mappa degli amici e degli eventi (MapLibre + OpenFreeMap, stessa cartina scura di Vicina).
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { darkPhysical, OFM } from './map-style.js';
import { NEEDS_POLY, WORKER_POLY } from './compat.js';

let patched = false;
async function patchWorker() {
  if (patched || !NEEDS_POLY) return; patched = true;
  try {
    const src = await (await fetch(maplibregl.getWorkerUrl())).text();
    maplibregl.setWorkerUrl(URL.createObjectURL(new Blob([WORKER_POLY + '\n' + src], { type: 'text/javascript' })));
  } catch (e) { console.warn('worker mappa', e); }
}

export async function createMap(el, { center }) {
  let ok = false;
  try { ok = (await fetch(OFM + '/planet', { cache: 'force-cache' })).ok; } catch { /* offline */ }
  if (!ok) throw new Error('offline');
  await patchWorker();
  const map = new maplibregl.Map({
    container: el, style: darkPhysical({ relief: false }), center: [center.lng, center.lat], zoom: center.z || 12.5,
    attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 2), fadeDuration: 0, maxTileCacheSize: 60
  });
  map.touchZoomRotate.disableRotation();
  await new Promise(r => (map.loaded() ? r() : map.once('load', r)));
  el.querySelectorAll('.maplibregl-compact-show').forEach(x => x.classList.remove('maplibregl-compact-show'));
  try { new ResizeObserver(() => map.resize()).observe(el); } catch { /* vecchio */ }

  const marks = new Map();
  // items: [{ id, lng, lat, html, cls, label, onTap }]
  function set(kind, items) {
    const seen = new Set();
    for (const it of items) {
      const key = kind + ':' + it.id; seen.add(key);
      let m = marks.get(key);
      if (!m) {
        const e = document.createElement('button'); e.type = 'button';
        e.addEventListener('click', ev => { ev.stopPropagation(); m._tap?.(); });
        m = new maplibregl.Marker({ element: e }).setLngLat([it.lng, it.lat]).addTo(map);
        marks.set(key, m);
      }
      const e = m.getElement();
      e.className = it.cls; e.innerHTML = it.html; e.setAttribute('aria-label', it.label);
      m._tap = it.onTap;
      m.setLngLat([it.lng, it.lat]);
    }
    for (const [k, m] of marks) if (k.startsWith(kind + ':') && !seen.has(k)) { m.remove(); marks.delete(k); }
  }
  return {
    set,
    center(p, z = 14.5) { map.flyTo({ center: [p.lng, p.lat], zoom: z, duration: 600 }); },
    fit(pts) {
      if (pts.length < 2) { if (pts[0]) map.flyTo({ center: pts[0], zoom: 14, duration: 500 }); return; }
      const b = pts.reduce((bb, q) => bb.extend(q), new maplibregl.LngLatBounds(pts[0], pts[0]));
      map.fitBounds(b, { padding: { top: 160, bottom: 200, left: 50, right: 50 }, maxZoom: 15, duration: 500 });
    },
    resize() { map.resize(); }
  };
}

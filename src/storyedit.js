// Editor delle storie, come quello di Instagram: filtri, testo da spostare, disegno e musica con la scelta del tratto.
// Tutto avviene sul telefono; alla fine esce un'immagine 1080×1920 e, se c'è, la canzone scelta.
import { searchMusic } from './sb.js';

const W = 1080, H = 1920;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = n => `<svg class="i"><use href="#i-${n}"/></svg>`;

/* ---------- filtri: matrici di colore (righe R, G, B: 3 coefficienti + spostamento) ---------- */
const I3 = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];
const mul = (a, b) => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]).concat(r[0] * b[0][3] + r[1] * b[1][3] + r[2] * b[2][3] + r[3]));
const sat = s => { const r = .2126, g = .7152, b = .0722; return [[r + (1 - r) * s, g - g * s, b - b * s, 0], [r - r * s, g + (1 - g) * s, b - b * s, 0], [r - r * s, g - g * s, b + (1 - b) * s, 0]]; };
const con = c => { const o = 128 * (1 - c); return [[c, 0, 0, o], [0, c, 0, o], [0, 0, c, o]]; };
const bri = d => [[1, 0, 0, d], [0, 1, 0, d], [0, 0, 1, d]];
const tint = (r, g, b) => [[r, 0, 0, 0], [0, g, 0, 0], [0, 0, b, 0]];
const sepia = a => { const s = [[.393, .769, .189, 0], [.349, .686, .168, 0], [.272, .534, .131, 0]]; return I3.map((row, i) => row.map((v, j) => v * (1 - a) + s[i][j] * a)); };
const chain = (...m) => m.reduce((acc, x) => mul(x, acc), I3);
export const FILTERS = [
  ['Normale', I3],
  ['Luce', chain(con(1.12), sat(1.25), tint(.98, 1, 1.05), bri(6))],
  ['Caldo', chain(sat(1.15), tint(1.1, 1.02, .88), bri(4))],
  ['Freddo', chain(sat(1.05), tint(.9, 1, 1.12))],
  ['Vivido', chain(con(1.18), sat(1.45))],
  ['Pastello', chain(sat(.75), con(.85), bri(22))],
  ['Vintage', chain(sepia(.45), con(.9), bri(10), tint(1.04, 1, .92))],
  ['Drammatico', chain(con(1.35), sat(.85), bri(-14))],
  ['B/N', chain(sat(0), con(1.12))],
  ['Notte', chain(tint(.85, .95, 1.2), con(1.1), bri(-10))]
];
function applyMatrix(src, dst, m) {
  const s = src.data, d = dst.data;
  const [a, b, c] = m;
  for (let i = 0; i < s.length; i += 4) {
    const r = s[i], g = s[i + 1], bl = s[i + 2];
    d[i] = a[0] * r + a[1] * g + a[2] * bl + a[3];
    d[i + 1] = b[0] * r + b[1] * g + b[2] * bl + b[3];
    d[i + 2] = c[0] * r + c[1] * g + c[2] * bl + c[3];
    d[i + 3] = s[i + 3];
  }
}

/* ---------- foto composta in 9:16 (se non è verticale, sfondo sfocato dietro) ---------- */
function compose(img, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const ar = img.width / img.height, tr = w / h;
  if (Math.abs(ar - tr) / tr < 0.18) {   // quasi verticale: riempie
    const s = Math.max(w / img.width, h / img.height);
    g.drawImage(img, (w - img.width * s) / 2, (h - img.height * s) / 2, img.width * s, img.height * s);
  } else {
    // sfondo: l'immagine rimpicciolita e ingrandita (sfocatura che funziona su tutti i telefoni)
    const t = document.createElement('canvas'); t.width = 18; t.height = 32;
    const s0 = Math.max(18 / img.width, 32 / img.height); t.getContext('2d').drawImage(img, (18 - img.width * s0) / 2, (32 - img.height * s0) / 2, img.width * s0, img.height * s0);
    g.imageSmoothingQuality = 'high'; g.drawImage(t, 0, 0, w, h);
    g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, 0, w, h);
    const s = Math.min(w / img.width, h / img.height) * 0.96;
    g.drawImage(img, (w - img.width * s) / 2, (h - img.height * s) / 2, img.width * s, img.height * s);
  }
  return c;
}

const COLORS = ['#FFFFFF', '#000000', '#3FE0A1', '#FF5A7A', '#FFC94D', '#5AB8FF', '#B48CFF', '#FF8A3D'];
const loadImg = (src, cors) => new Promise(ok => { const i = new Image(); if (cors) i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });

/** Apre l'editor in `root`. Ritorna { blob, music } oppure null se annullato. */
export function storyEditor(root, file, me) {
  return new Promise(async resolve => {
    const url = URL.createObjectURL(file);
    const img = await loadImg(url);
    if (!img) { resolve(null); return; }
    root.innerHTML = `<div class="se">
      <div class="se-stage"><canvas class="se-photo"></canvas><canvas class="se-draw"></canvas><div class="se-layer"></div>
        <div class="se-trash" hidden>${ic('trash')}</div></div>
      <div class="se-top"><button class="se-b" data-k="close" aria-label="Chiudi">${ic('x')}</button><span class="sp"></span>
        <button class="se-b" data-k="text" aria-label="Testo"><b>Aa</b></button><button class="se-b" data-k="draw" aria-label="Disegna">${ic('pen')}</button>
        <button class="se-b" data-k="music" aria-label="Musica">${ic('music')}</button><button class="se-b" data-k="filters" aria-label="Filtri">${ic('sparkle')}</button></div>
      <div class="se-fname" hidden></div>
      <div class="se-filters" hidden></div>
      <div class="se-bottom"><button class="se-share" data-k="share">${me?.avatar_url ? `<img src="${me.avatar_url}" alt="">` : `<i>${ic('plus')}</i>`}<span>La tua storia</span>${ic('chev')}</button></div>
      <div class="se-mode" hidden></div>
    </div>`;
    const $ = s => root.querySelector(s);
    const stage = $('.se-stage'), photo = $('.se-photo'), draw = $('.se-draw'), layer = $('.se-layer'), trash = $('.se-trash');
    let SW = 0, SH = 0, filter = 0, music = null, audio = null;
    const els = [];   // { kind:'text'|'music', x, y (frazioni del centro), s (scala), ...dati, node }
    const strokes = [];

    // dimensioni del palco 9:16 che entra nello schermo
    function fit() {
      const vw = root.clientWidth, vh = root.clientHeight - 74;
      SW = Math.min(vw, vh * 9 / 16); SH = SW * 16 / 9;
      stage.style.width = SW + 'px'; stage.style.height = SH + 'px';
      const dpr = Math.min(2, devicePixelRatio || 1);
      draw.width = Math.round(SW * dpr); draw.height = Math.round(SH * dpr);
      paintDraw(); paintPhoto(); els.forEach(place);
    }
    // foto con il filtro (anteprima a 540×960)
    const PW = 540, PH = 960;
    const base = compose(img, PW, PH), baseData = base.getContext('2d').getImageData(0, 0, PW, PH);
    photo.width = PW; photo.height = PH;
    function paintPhoto() {
      const g = photo.getContext('2d'), out = g.createImageData(PW, PH);
      applyMatrix(baseData, out, FILTERS[filter][1]); g.putImageData(out, 0, 0);
    }
    // filtri: striscia di anteprime
    const thumbs = () => {
      const t = compose(img, 54, 96), td = t.getContext('2d').getImageData(0, 0, 54, 96);
      $('.se-filters').innerHTML = FILTERS.map(([n], i) => `<button data-f="${i}" class="${i === filter ? 'on' : ''}"><canvas width="54" height="96"></canvas><span>${n}</span></button>`).join('');
      $('.se-filters').querySelectorAll('canvas').forEach((c, i) => { const g = c.getContext('2d'), o = g.createImageData(54, 96); applyMatrix(td, o, FILTERS[i][1]); g.putImageData(o, 0, 0); });
    };
    const flashName = () => { const n = $('.se-fname'); n.textContent = FILTERS[filter][0]; n.hidden = false; n.classList.remove('on'); void n.offsetWidth; n.classList.add('on'); clearTimeout(n._t); n._t = setTimeout(() => { n.hidden = true; }, 900); };
    // scorrere a destra/sinistra sulla foto cambia filtro, come su Instagram
    let sx = null;
    stage.addEventListener('pointerdown', e => { if (e.target === stage || e.target === layer || e.target === draw) sx = { x: e.clientX, y: e.clientY, t: Date.now() }; });
    stage.addEventListener('pointerup', e => {
      if (!sx || mode) { sx = null; return; }
      const dx = e.clientX - sx.x, dy = e.clientY - sx.y; sx = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { filter = (filter + (dx < 0 ? 1 : FILTERS.length - 1)) % FILTERS.length; paintPhoto(); flashName(); if (!$('.se-filters').hidden) thumbs(); }
    });

    /* ---------- elementi spostabili (testo, musica) ---------- */
    function place(el) {
      const n = el.node; n.style.left = el.x * SW + 'px'; n.style.top = el.y * SH + 'px';
      n.style.transform = `translate(-50%,-50%) scale(${el.s})`;
      if (el.kind === 'text') n.style.fontSize = (SW * 0.075) + 'px';
    }
    function textNode(el) {
      const n = document.createElement('div'); n.className = 'se-el se-text' + (el.bg ? ' bg' : '');
      n.style.color = el.bg ? (el.color === '#FFFFFF' ? '#000' : '#fff') : el.color;
      if (el.bg) n.style.background = el.color;
      n.innerHTML = esc(el.text).replace(/\n/g, '<br>');
      return n;
    }
    function musicNode(el) {
      const n = document.createElement('div'); n.className = 'se-el se-music' + (el.style === 'big' ? ' big' : '');
      n.innerHTML = `${el.m.art ? `<img src="${esc(el.m.art)}" alt="">` : `<i>${ic('music')}</i>`}<span><b>${esc(el.m.title)}</b><small>${esc(el.m.artist)}</small></span>`;
      return n;
    }
    function add(el) {
      el.node = el.kind === 'text' ? textNode(el) : musicNode(el);
      layer.appendChild(el.node); els.push(el); place(el); bindDrag(el);
    }
    function refresh(el) { const old = el.node; el.node = el.kind === 'text' ? textNode(el) : musicNode(el); old.replaceWith(el.node); place(el); bindDrag(el); }
    function bindDrag(el) {
      const n = el.node; const pts = new Map(); let st = null, moved = false;
      n.onpointerdown = e => {
        e.stopPropagation(); n.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        moved = false; st = { x: el.x, y: el.y, s: el.s, px: e.clientX, py: e.clientY, d: null };
        if (pts.size === 2) { const [a, b] = [...pts.values()]; st.d = Math.hypot(a.x - b.x, a.y - b.y); }
      };
      n.onpointermove = e => {
        if (!pts.has(e.pointerId) || !st) return;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size >= 2 && st.d) { const [a, b] = [...pts.values()]; el.s = Math.max(.4, Math.min(4, st.s * Math.hypot(a.x - b.x, a.y - b.y) / st.d)); moved = true; place(el); return; }
        const dx = e.clientX - st.px, dy = e.clientY - st.py;
        if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
        el.x = Math.max(0, Math.min(1, st.x + dx / SW)); el.y = Math.max(0, Math.min(1, st.y + dy / SH)); place(el);
        trash.hidden = false; trash.classList.toggle('hot', el.y > 0.86 && Math.abs(el.x - .5) < .15);
      };
      n.onpointerup = n.onpointercancel = e => {
        pts.delete(e.pointerId);
        if (pts.size) { st = { x: el.x, y: el.y, s: el.s, px: [...pts.values()][0].x, py: [...pts.values()][0].y, d: null }; return; }
        const del = !trash.hidden && trash.classList.contains('hot'); trash.hidden = true; trash.classList.remove('hot');
        if (del) { n.remove(); els.splice(els.indexOf(el), 1); if (el.kind === 'music') { music = null; stopAudio(); } return; }
        if (!moved) { if (el.kind === 'text') textMode(el); else { el.style = el.style === 'big' ? 'small' : 'big'; refresh(el); } }
      };
    }

    /* ---------- modalità: testo ---------- */
    let mode = null;
    const modeBox = $('.se-mode');
    function endMode() { mode = null; modeBox.hidden = true; modeBox.innerHTML = ''; root.querySelector('.se').classList.remove('moding'); }
    function textMode(el) {
      mode = 'text'; root.querySelector('.se').classList.add('moding');
      const cur = el || { kind: 'text', text: '', color: '#FFFFFF', bg: false, x: .5, y: .4, s: 1 };
      if (el) el.node.style.visibility = 'hidden';
      modeBox.hidden = false;
      modeBox.innerHTML = `<div class="se-mtop"><button class="se-b" data-m="bg" aria-label="Sfondo del testo"><b>A</b></button><span class="sp"></span><button class="se-done" data-m="ok">Fatto</button></div>
        <div class="se-tedit" contenteditable="true" spellcheck="false" autocapitalize="sentences"></div>
        <div class="se-colors">${COLORS.map(c => `<button data-c="${c}" style="background:${c}"${c === cur.color ? ' class="on"' : ''}></button>`).join('')}</div>`;
      const ed = modeBox.querySelector('.se-tedit');
      ed.innerText = cur.text;
      const look = () => { ed.style.color = cur.bg ? (cur.color === '#FFFFFF' ? '#000' : '#fff') : cur.color; ed.style.background = cur.bg ? cur.color : 'transparent'; ed.classList.toggle('bg', cur.bg); };
      look(); setTimeout(() => { ed.focus(); const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }, 60);
      modeBox.onclick = e => {
        const c = e.target.closest('[data-c]'); if (c) { cur.color = c.dataset.c; modeBox.querySelectorAll('[data-c]').forEach(x => x.classList.toggle('on', x === c)); look(); ed.focus(); return; }
        const m = e.target.closest('[data-m]')?.dataset.m;
        if (m === 'bg') { cur.bg = !cur.bg; look(); ed.focus(); }
        if (m === 'ok') {
          cur.text = ed.innerText.replace(/\n{3,}/g, '\n\n').trim().slice(0, 300);
          endMode();
          if (el) { if (!cur.text) { el.node.remove(); els.splice(els.indexOf(el), 1); } else { el.node.style.visibility = ''; refresh(el); } }
          else if (cur.text) add(cur);
        }
      };
    }
    /* ---------- modalità: disegno ---------- */
    function paintDraw() {
      const g = draw.getContext('2d'); g.clearRect(0, 0, draw.width, draw.height);
      g.lineCap = g.lineJoin = 'round';
      for (const s of strokes) { g.strokeStyle = s.c; g.lineWidth = s.w * draw.width; g.beginPath(); s.p.forEach((p, i) => i ? g.lineTo(p[0] * draw.width, p[1] * draw.height) : g.moveTo(p[0] * draw.width, p[1] * draw.height)); g.stroke(); }
    }
    function drawMode() {
      mode = 'draw'; root.querySelector('.se').classList.add('moding', 'drawing');
      let color = '#FFFFFF', size = .012;
      modeBox.hidden = false;
      modeBox.innerHTML = `<div class="se-mtop"><button class="se-b" data-m="undo" aria-label="Annulla l'ultimo tratto">${ic('undo')}</button><span class="sp"></span><button class="se-done" data-m="ok">Fatto</button></div>
        <div class="se-sizes"><button data-s=".007">${'<i style="width:6px;height:6px"></i>'}</button><button data-s=".012" class="on"><i style="width:10px;height:10px"></i></button><button data-s=".022"><i style="width:16px;height:16px"></i></button></div>
        <div class="se-colors">${COLORS.map(c => `<button data-c="${c}" style="background:${c}"${c === color ? ' class="on"' : ''}></button>`).join('')}</div>`;
      modeBox.onclick = e => {
        const c = e.target.closest('[data-c]'); if (c) { color = c.dataset.c; modeBox.querySelectorAll('[data-c]').forEach(x => x.classList.toggle('on', x === c)); return; }
        const s = e.target.closest('[data-s]'); if (s) { size = +s.dataset.s; modeBox.querySelectorAll('[data-s]').forEach(x => x.classList.toggle('on', x === s)); return; }
        const m = e.target.closest('[data-m]')?.dataset.m;
        if (m === 'undo') { strokes.pop(); paintDraw(); }
        if (m === 'ok') { endMode(); root.querySelector('.se').classList.remove('drawing'); draw.onpointerdown = null; }
      };
      let curS = null;
      draw.onpointerdown = e => {
        if (mode !== 'draw') return; draw.setPointerCapture(e.pointerId);
        const r = draw.getBoundingClientRect(); curS = { c: color, w: size, p: [[(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]] }; strokes.push(curS);
      };
      draw.onpointermove = e => { if (!curS) return; const r = draw.getBoundingClientRect(); curS.p.push([(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]); paintDraw(); };
      draw.onpointerup = draw.onpointercancel = () => { curS = null; };
    }
    /* ---------- modalità: musica ---------- */
    function stopAudio() { try { audio?.pause(); } catch { /* */ } audio = null; }
    function musicMode() {
      mode = 'music'; root.querySelector('.se').classList.add('moding');
      modeBox.hidden = false;
      modeBox.innerHTML = `<div class="se-sheet"><div class="se-mtop"><b>Musica</b><span class="sp"></span><button class="se-b" data-m="x" aria-label="Chiudi">${ic('x')}</button></div>
        <label class="se-search">${ic('search')}<input type="search" placeholder="Cerca una canzone o un artista" enterkeyhint="search" autocomplete="off"></label>
        <div class="se-songs"><p class="se-hint">Cerco…</p></div></div>`;
      const inp = modeBox.querySelector('input'), list = modeBox.querySelector('.se-songs');
      let t = null, songs = [], prev = null;
      const run = async () => {
        list.innerHTML = '<p class="se-hint">Cerco…</p>';
        try { songs = await searchMusic(inp.value.trim()); list.innerHTML = songs.length ? songs.map((s, i) => `<div class="se-song" data-i="${i}"><img src="${esc(s.art)}" alt=""><span><b>${esc(s.title)}</b><small>${esc(s.artist)}</small></span><button class="se-play" data-p="${i}" aria-label="Ascolta">${ic('play')}</button></div>`).join('') : '<p class="se-hint">Nessuna canzone trovata.</p>'; }
        catch (e) { list.innerHTML = `<p class="se-hint">${esc(e.message || 'Ricerca non disponibile.')}</p>`; }
      };
      inp.oninput = () => { clearTimeout(t); t = setTimeout(run, 400); };
      run();
      modeBox.onclick = e => {
        const p = e.target.closest('[data-p]');
        if (p) { e.stopPropagation(); const s = songs[+p.dataset.p]; if (prev === s) { stopAudio(); prev = null; p.classList.remove('on'); return; } stopAudio(); audio = new Audio(s.preview); audio.play().catch(() => {}); prev = s; modeBox.querySelectorAll('.se-play').forEach(x => x.classList.toggle('on', x === p)); return; }
        const row = e.target.closest('[data-i]'); if (row) { stopAudio(); trimMode(songs[+row.dataset.i]); return; }
        if (e.target.closest('[data-m="x"]')) { stopAudio(); endMode(); }
      };
    }
    // scelta del tratto: 15 secondi dentro l'anteprima di 30
    function trimMode(song) {
      const LEN = 15, TOT = 30; let start = 0;
      modeBox.innerHTML = `<div class="se-trim"><div class="se-mtop"><button class="se-b" data-m="back" aria-label="Indietro">${ic('back')}</button><span class="sp"></span><button class="se-done" data-m="ok">Fatto</button></div>
        <div class="se-tcard"><img src="${esc(song.art)}" alt=""><b>${esc(song.title)}</b><small>${esc(song.artist)}</small></div>
        <p class="se-hint">Trascina per scegliere il tratto della canzone</p>
        <div class="se-wave"><div class="se-bars">${Array.from({ length: 60 }, (_, i) => `<i style="height:${18 + Math.round(Math.abs(Math.sin(i * 1.7) * 30 + Math.sin(i * .45) * 22))}%"></i>`).join('')}</div><div class="se-win"><span class="se-prog"></span></div></div>
        <p class="se-time"><span id="se-t0">0:00</span> – <span id="se-t1">0:15</span></p></div>`;
      const wave = modeBox.querySelector('.se-wave'), win = modeBox.querySelector('.se-win'), prog = modeBox.querySelector('.se-prog');
      const fmt = s => '0:' + String(Math.round(s)).padStart(2, '0');
      const setWin = () => { win.style.left = (start / TOT * 100) + '%'; win.style.width = (LEN / TOT * 100) + '%'; modeBox.querySelector('#se-t0').textContent = fmt(start); modeBox.querySelector('#se-t1').textContent = fmt(start + LEN); };
      setWin();
      audio = new Audio(song.preview);
      const loop = () => { if (!audio) return; if (audio.currentTime >= start + LEN || audio.currentTime < start - .3) audio.currentTime = start; prog.style.width = Math.max(0, (audio.currentTime - start) / LEN * 100) + '%'; requestAnimationFrame(loop); };
      audio.addEventListener('loadedmetadata', () => { audio.currentTime = start; audio.play().catch(() => {}); loop(); }, { once: true });
      let d = null;
      wave.onpointerdown = e => { wave.setPointerCapture(e.pointerId); d = { x: e.clientX, s: start }; };
      wave.onpointermove = e => { if (!d) return; start = Math.max(0, Math.min(TOT - LEN, d.s + (e.clientX - d.x) / wave.clientWidth * TOT)); setWin(); };
      wave.onpointerup = () => { if (!d) return; d = null; start = Math.round(start * 2) / 2; setWin(); if (audio) audio.currentTime = start; };
      modeBox.onclick = e => {
        const m = e.target.closest('[data-m]')?.dataset.m;
        if (m === 'back') { stopAudio(); musicMode(); }
        if (m === 'ok') {
          music = { id: song.id, title: song.title, artist: song.artist, art: song.art, preview: song.preview, link: song.link, start, len: LEN };
          stopAudio(); endMode();
          const old = els.find(x => x.kind === 'music'); if (old) { old.node.remove(); els.splice(els.indexOf(old), 1); }
          add({ kind: 'music', m: music, style: 'small', x: .5, y: .72, s: 1 });
        }
      };
    }

    /* ---------- esportazione 1080×1920 ---------- */
    async function exportBlob() {
      const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
      const big = compose(img, W, H), bg = big.getContext('2d'), d = bg.getImageData(0, 0, W, H);
      applyMatrix(d, d, FILTERS[filter][1]); g.putImageData(d, 0, 0);
      // disegni
      g.lineCap = g.lineJoin = 'round';
      for (const s of strokes) { g.strokeStyle = s.c; g.lineWidth = s.w * W; g.beginPath(); s.p.forEach((p, i) => i ? g.lineTo(p[0] * W, p[1] * H) : g.moveTo(p[0] * W, p[1] * H)); g.stroke(); }
      const k = W / SW;
      for (const el of els) {
        g.save(); g.translate(el.x * W, el.y * H); g.scale(el.s, el.s);
        if (el.kind === 'text') {
          const fs = W * 0.075, lines = el.text.split('\n'), lh = fs * 1.22;
          g.font = `800 ${fs}px "Manrope Variable", Manrope, system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
          const top = -(lines.length - 1) * lh / 2;
          lines.forEach((ln, i) => {
            const y = top + i * lh;
            if (el.bg) { const w = g.measureText(ln).width + fs * .7; g.fillStyle = el.color; rr(g, -w / 2, y - lh / 2, w, lh, fs * .28); g.fill(); g.fillStyle = el.color === '#FFFFFF' ? '#000' : '#fff'; }
            else { g.fillStyle = el.color; g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 8; }
            g.fillText(ln, 0, y);
          });
        } else {
          const r = el.node.getBoundingClientRect(), w = r.width / el.s * k, h = r.height / el.s * k;
          const big = el.style === 'big';
          g.fillStyle = 'rgba(255,255,255,.95)'; g.shadowColor = 'rgba(0,0,0,.25)'; g.shadowBlur = 18; rr(g, -w / 2, -h / 2, w, h, 22 * k / 2); g.fill(); g.shadowBlur = 0;
          const art = el.m.art ? await loadImg(el.m.art, true) : null;
          const a = big ? w - 28 * k / 2 : h - 16 * k / 2;
          if (big) {
            if (art) { g.save(); rr(g, -a / 2, -h / 2 + 14 * k / 2, a, a, 12 * k / 2); g.clip(); g.drawImage(art, -a / 2, -h / 2 + 14 * k / 2, a, a); g.restore(); }
            g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
            g.font = `800 ${15 * k}px Manrope, system-ui`; g.fillText(trim(g, el.m.title, w - 20 * k), 0, h / 2 - 30 * k);
            g.fillStyle = '#555'; g.font = `600 ${12.5 * k}px Manrope, system-ui`; g.fillText(trim(g, el.m.artist, w - 20 * k), 0, h / 2 - 12 * k);
          } else {
            const x0 = -w / 2 + 8 * k;
            if (art) { g.save(); rr(g, x0, -a / 2, a, a, 8 * k); g.clip(); g.drawImage(art, x0, -a / 2, a, a); g.restore(); }
            g.textAlign = 'left'; g.textBaseline = 'middle'; const tx = x0 + a + 10 * k, tw = w / 2 - tx - 10 * k;
            g.fillStyle = '#111'; g.font = `800 ${14 * k}px Manrope, system-ui`; g.fillText(trim(g, el.m.title, tw), tx, -8 * k);
            g.fillStyle = '#555'; g.font = `600 ${12 * k}px Manrope, system-ui`; g.fillText(trim(g, el.m.artist, tw), tx, 10 * k);
          }
        }
        g.restore();
      }
      return new Promise(ok => {
        try { c.toBlob(b => ok(b), 'image/jpeg', 0.88); }
        catch { ok(null); }
      });
    }
    function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
    function trim(g, s, w) { if (g.measureText(s).width <= w) return s; while (s.length > 1 && g.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; }

    /* ---------- pulsanti ---------- */
    const finish = r => { stopAudio(); removeEventListener('resize', fit); URL.revokeObjectURL(url); root.innerHTML = ''; resolve(r); };
    root.querySelector('.se').addEventListener('click', async e => {
      const k = e.target.closest('[data-k]')?.dataset.k; if (!k || (mode && k !== 'close')) return;
      if (k === 'close') { if (mode) { stopAudio(); endMode(); return; } finish(null); }
      if (k === 'text') textMode();
      if (k === 'draw') drawMode();
      if (k === 'music') musicMode();
      if (k === 'filters') { const f = $('.se-filters'); f.hidden = !f.hidden; if (!f.hidden) thumbs(); }
      if (k === 'share') {
        const b = e.target.closest('[data-k]'); b.disabled = true; b.querySelector('span').textContent = 'Preparo…';
        let blob = await exportBlob();
        // copertina dell'album non utilizzabile (protezione del sito): rifaccio senza
        if (!blob) { for (const el of els) if (el.kind === 'music') el.m = { ...el.m, art: '' }; blob = await exportBlob(); }
        finish(blob ? { blob, music } : null);
      }
    });
    $('.se-filters').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (!b) return; filter = +b.dataset.f; paintPhoto(); thumbs(); flashName(); });
    addEventListener('resize', fit);
    fit();
  });
}

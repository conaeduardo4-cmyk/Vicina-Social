// Verifica del volto con scansione 3D. Tutto succede sul telefono: la fotocamera trova 478 punti del viso
// (MediaPipe Face Landmarker), chiede qualche movimento che una foto non può fare (girare la testa, chiudere gli occhi),
// e alla fine mostra il modello 3D ricostruito. Al server arriva solo l'esito: niente foto, niente punti del volto.
const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

let landmarker = null;
async function load() {
  if (landmarker) return landmarker;
  const url = MP + '/vision_bundle.mjs';
  const V = await import(/* @vite-ignore */ url);
  const files = await V.FilesetResolver.forVisionTasks(MP + '/wasm');
  const opts = d => ({ baseOptions: { modelAssetPath: MODEL, delegate: d }, runningMode: 'VIDEO', numFaces: 2, outputFaceBlendshapes: true });
  try { landmarker = await V.FaceLandmarker.createFromOptions(files, opts('GPU')); }
  catch { landmarker = await V.FaceLandmarker.createFromOptions(files, opts('CPU')); }
  return landmarker;
}

const STEPS = [
  { id: 'still', t: 'Guarda dritto nel cerchio', s: 'Tieni il telefono all’altezza del viso' },
  { id: 'side1', t: 'Gira piano la testa da un lato', s: 'Come per guardare oltre la spalla' },
  { id: 'side2', t: 'Ora dall’altro lato', s: 'Piano, senza fretta' },
  { id: 'up', t: 'Alza un po’ il mento', s: 'Poi torna dritto' },
  { id: 'blink', t: 'Chiudi gli occhi un attimo', s: 'E riaprili' }
];

const yawOf = l => { const a = l[234], b = l[454], n = l[1]; return (n.x - a.x) / ((b.x - a.x) || 1); };
const pitchOf = l => { const a = l[10], b = l[152], n = l[1]; return (n.y - a.y) / ((b.y - a.y) || 1); };
const blinkOf = bs => { const c = bs?.categories || []; const g = n => c.find(x => x.categoryName === n)?.score || 0; return Math.min(g('eyeBlinkLeft'), g('eyeBlinkRight')); };

/** Apre la scansione in `root` (elemento a tutto schermo). Ritorna una Promise: { score, points } oppure null se annullata. */
export function runScan(root) {
  return new Promise(resolve => {
    root.innerHTML = `
      <div class="scan">
        <div class="scan-top"><button class="roundbtn" data-x="close" aria-label="Chiudi"><svg class="i"><use href="#i-x"/></svg></button><b>Verifica del volto</b><span></span></div>
        <div class="scan-stage"><video playsinline muted autoplay></video><canvas class="scan-dots"></canvas><div class="scan-ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" class="bg"/><circle cx="50" cy="50" r="48" class="fg" pathLength="100"/></svg></div></div>
        <div class="scan-steps">${STEPS.map(s => `<i data-s="${s.id}"></i>`).join('')}</div>
        <h2 class="scan-t">Preparo la fotocamera…</h2><p class="scan-s">Serve un attimo, la prima volta scarico il modello del viso.</p>
        <p class="scan-note">La scansione resta sul telefono: non salviamo foto né il modello del tuo volto, solo che la verifica è riuscita.</p>
      </div>`;
    const $ = s => root.querySelector(s);
    const video = $('video'), cv = $('canvas'), ctx = cv.getContext('2d'), fg = $('.scan-ring .fg');
    let stream = null, raf = 0, done = false, step = 0, hold = 0, base = null, side1 = 0, last = -1, frames = 0, depth = 0, cloud = null;
    const finish = r => {
      if (done) return; done = true; cancelAnimationFrame(raf);
      stream?.getTracks().forEach(t => t.stop());
      if (!r) { root.innerHTML = ''; resolve(null); return; }
      model(r);
    };
    $('[data-x="close"]').onclick = () => finish(null);
    const say = (t, s) => { $('.scan-t').textContent = t; $('.scan-s').textContent = s || ''; };
    const mark = () => root.querySelectorAll('.scan-steps i').forEach((e, i) => e.className = i < step ? 'ok' : i === step ? 'on' : '');

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
        video.srcObject = stream; await video.play().catch(() => {});
      } catch { say('Fotocamera non disponibile', 'Consenti l’accesso alla fotocamera a Vicina Social nelle impostazioni del telefono e riprova.'); return; }
      try { await load(); } catch { say('Non riesco a preparare la scansione', 'Serve la connessione a internet la prima volta. Riprova tra poco.'); return; }
      if (done) return;
      mark(); say(STEPS[0].t, STEPS[0].s);
      const loop = () => {
        if (done) return;
        raf = requestAnimationFrame(loop);
        if (video.readyState < 2 || video.currentTime === last) return;
        last = video.currentTime;
        const r = landmarker.detectForVideo(video, performance.now());
        const w = video.videoWidth, h = video.videoHeight;
        if (cv.width !== w) { cv.width = w; cv.height = h; }
        ctx.clearRect(0, 0, w, h);
        const faces = r.faceLandmarks || [];
        if (faces.length !== 1) { hold = 0; fg.style.strokeDashoffset = 100; say(faces.length ? 'Solo una persona alla volta' : 'Non vedo il viso', faces.length ? 'Nell’inquadratura deve esserci solo il tuo volto.' : 'Mettilo dentro il cerchio, con la luce davanti.'); return; }
        const l = faces[0];
        ctx.fillStyle = 'rgba(63,224,161,.85)';
        for (let i = 0; i < l.length; i += 2) { const p = l[i]; ctx.fillRect(p.x * w - 1, p.y * h - 1, 2, 2); }
        frames++;
        const zs = l.map(p => p.z); depth = Math.max(depth, Math.max(...zs) - Math.min(...zs));
        const y = yawOf(l), p = pitchOf(l), bl = blinkOf(r.faceBlendshapes?.[0]);
        const id = STEPS[step].id; let ok = false;
        if (id === 'still') { ok = Math.abs(y - 0.5) < 0.1 && Math.abs(p - 0.5) < 0.15; if (ok) { base = base ? { y: base.y * 0.9 + y * 0.1, p: base.p * 0.9 + p * 0.1 } : { y, p }; cloud = l.map(q => ({ x: q.x, y: q.y, z: q.z })); } }
        else if (id === 'side1') { const d = y - base.y; ok = Math.abs(d) > 0.16; if (ok) side1 = Math.sign(d); }
        else if (id === 'side2') ok = (y - base.y) * side1 < -0.16;
        else if (id === 'up') ok = base.p - p > 0.06;
        else if (id === 'blink') ok = bl > 0.45;
        hold = ok ? hold + 1 : Math.max(0, hold - 2);
        const need = id === 'still' ? 24 : id === 'blink' ? 3 : 8;
        fg.style.strokeDashoffset = 100 - ((step + Math.min(1, hold / need)) / STEPS.length) * 100;
        if (hold >= need) {
          hold = 0; step++; mark();
          try { navigator.vibrate?.(15); } catch { /* */ }
          if (step >= STEPS.length) { finish({ score: Math.min(1, 0.85 + Math.min(0.15, depth)), points: l.length, cloud }); return; }
          say(STEPS[step].t, STEPS[step].s);
        }
      };
      loop();
    })();

    // il modello 3D ricostruito, che ruota: poi «Conferma»
    function model(r) {
      root.querySelector('.scan').classList.add('scan-done');
      say('Ecco il tuo modello 3D', 'Scansione completata. Ora confermiamo la verifica del profilo.');
      $('.scan-stage').innerHTML = '<canvas class="scan-model"></canvas>';
      const c = $('.scan-model'), g = c.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1);
      const S = c.clientWidth || 280; c.width = c.height = S * dpr;
      const pts = r.cloud || []; const cx = pts.reduce((a, p) => a + p.x, 0) / (pts.length || 1), cy = pts.reduce((a, p) => a + p.y, 0) / (pts.length || 1);
      const k = 1.9 * S * dpr; let a = 0, alive = true;
      const draw = () => {
        if (!alive || !c.isConnected) return;
        a += 0.018; g.clearRect(0, 0, c.width, c.height);
        const ca = Math.cos(Math.sin(a) * 0.9), sa = Math.sin(Math.sin(a) * 0.9);
        for (const p of pts) {
          const x = (p.x - cx), y = (p.y - cy), z = p.z * 1.2;
          const X = x * ca + z * sa, Z = -x * sa + z * ca;
          const sz = Math.max(0.8, 2.2 - Z * 18) * dpr;
          g.fillStyle = `rgba(63,224,161,${Math.max(0.25, Math.min(1, 0.8 - Z * 8))})`;
          g.fillRect(c.width / 2 + X * k - sz / 2, c.height / 2 + y * k - sz / 2, sz, sz);
        }
        requestAnimationFrame(draw);
      };
      draw();
      const b = document.createElement('div'); b.className = 'scan-actions';
      b.innerHTML = '<button class="btn" data-x="ok">Conferma la verifica</button>';
      root.querySelector('.scan').appendChild(b);
      b.querySelector('[data-x="ok"]').onclick = () => { alive = false; root.innerHTML = ''; resolve({ score: r.score, points: r.points }); };
      $('[data-x="close"]').onclick = () => { alive = false; root.innerHTML = ''; resolve(null); };
    }
  });
}

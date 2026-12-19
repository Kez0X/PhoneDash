// Les yeux du tableau de bord : ils clignent, regardent autour d'eux,
// réagissent aux voix (volume du micro mesuré sur place, rien n'est enregistré ni envoyé)
// et dorment la nuit.
(() => {
  const HTML = '<div class="eye"><div class="pupil"></div><div class="lid"></div></div><div class="eye"><div class="pupil"></div><div class="lid"></div></div><div class="zzz">z<span>z</span><span>z</span></div>';
  const all = [...document.querySelectorAll(".eyes")];
  all.forEach((e) => (e.innerHTML = HTML));
  const set = (k, v) => all.forEach((e) => e.style.setProperty(k, v));
  const mood = (m) => all.forEach((e) => (e.dataset.mood = m));
  const rnd = (a, b) => a + Math.random() * (b - a);

  let level = 0, moodUntil = 0, wasHome = null;
  const asleep = () => document.body.classList.contains("night") && !document.body.classList.contains("peek");

  // Regard : un point qui se promène, attiré vers le centre quand on parle
  let gx = 0, gy = 0, tx = 0, ty = 0;
  function newTarget() {
    if (level > 0.15) { tx = rnd(-0.3, 0.3); ty = rnd(-0.1, 0.2); }
    else if (Math.random() < 0.35) { tx = 0; ty = 0; }
    else { tx = rnd(-1, 1); ty = rnd(-0.7, 0.7); }
    setTimeout(newTarget, rnd(1200, 4500) / (1 + level * 3));
  }
  newTarget();

  function blink(double) {
    all.forEach((e) => e.classList.add("blink"));
    setTimeout(() => all.forEach((e) => e.classList.remove("blink")), 140);
    if (double) setTimeout(() => blink(false), 280);
  }
  (function loopBlink() {
    if (!asleep()) blink(Math.random() < 0.2);
    setTimeout(loopBlink, rnd(2500, 7000));
  })();

  function frame() {
    gx += (tx - gx) * 0.12; gy += (ty - gy) * 0.12;
    set("--gx", gx.toFixed(3)); set("--gy", gy.toFixed(3));
    set("--lvl", level.toFixed(3));
    const now = Date.now();
    if (asleep()) mood("sleep");
    else if (now < moodUntil) { /* humeur en cours (contente, surprise) */ }
    else mood(level > 0.55 ? "surprised" : level > 0.12 ? "listen" : "idle");
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function feel(m, ms) { mood(m); moodUntil = Date.now() + ms; }

  // Toucher les yeux : ils sont contents
  all.forEach((e) => e.addEventListener("pointerdown", (ev) => { ev.stopPropagation(); feel("happy", 2500); }));
  // Quelqu'un rentre : réveil joyeux
  window.addEventListener("dash:presence", (e) => {
    if (e.detail && wasHome === false) feel("happy", 4000);
    wasHome = e.detail;
  });

  // Micro : uniquement le volume, calculé ici
  async function listen() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const ctx = new AudioContext();
      const an = ctx.createAnalyser(); an.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      let floor = 0.01;
      setInterval(() => {
        if (ctx.state === "suspended") ctx.resume();
        an.getFloatTimeDomainData(buf);
        let s = 0; for (const v of buf) s += v * v;
        const rms = Math.sqrt(s / buf.length);
        floor = Math.min(rms, floor * 0.999 + rms * 0.001 + 0.00001); // bruit de fond qui s'adapte
        const target = Math.max(0, Math.min(1, (rms - floor * 1.8) * 25));
        level += (target - level) * (target > level ? 0.5 : 0.08);
      }, 60);
    } catch { /* micro refusé : les yeux vivent quand même */ }
  }
  listen();
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") level = 0; });
})();

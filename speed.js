// ============================================================
// Débit : test de débit (téléphone ↔ Cloudflare), latence chaque minute,
// trafic en direct de la Freebox (événement dash:box de maison.js)
// ============================================================
(() => {
  const $ = (id) => document.getElementById(id);
  if (!$("speed-body")) return;
  const CF = "https://speed.cloudflare.com";
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const pad = (n) => String(n).padStart(2, "0");
  const hm = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fmt = (v, d = 0) => (v == null || !isFinite(v) ? "—" : v >= 100 ? Math.round(v).toLocaleString("fr-FR") : v.toLocaleString("fr-FR", { maximumFractionDigits: d }));
  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };

  let tests = load("speed-tests", []);   // { t, down, up, ping, jitter, colo }
  let pings = load("speed-pings", []);   // { t, ms, loss }  (une mesure par minute, 24 h)
  let live = [];                         // { t, down, up } Mb/s, toutes les 20 s (1 h)
  let box = null, running = false, phase = "";

  // ---------- Mesures ----------
  // Latence réseau : aller-retour TCP mesuré par Cloudflare (en-tête Server-Timing cfL4 ; rtt en µs).
  // Le temps total de la requête inclut le traitement du serveur, très variable : il ne sert qu'en secours.
  async function pingOnce() {
    const url = `${CF}/__down?bytes=0&r=${Math.random()}`, t0 = performance.now();
    const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    await r.arrayBuffer();
    const total = performance.now() - t0;
    const e = performance.getEntriesByName(url).pop();
    performance.clearResourceTimings();
    const l4 = e?.serverTiming?.find((x) => x.name === "cfL4")?.description || r.headers.get("server-timing") || "";
    const rtt = +(l4.match(/[?&]rtt=(\d+)/)?.[1] || 0);
    if (rtt) return rtt / 1000;
    const work = (e?.serverTiming || []).reduce((sum, x) => sum + (x.name === "cfL4" ? 0 : x.duration), 0);
    return Math.max(1, (e ? e.responseStart - e.requestStart : total) - work);
  }
  async function pingSeries(n) {
    const out = []; let lost = 0;
    for (let i = 0; i < n; i++) { try { out.push(await pingOnce()); } catch { lost++; } }
    const ok = out.slice(1).length ? out.slice(1) : out; // la 1re inclut l'ouverture de connexion
    const jit = ok.length > 1 ? ok.slice(1).reduce((s, v, i) => s + Math.abs(v - ok[i]), 0) / (ok.length - 1) : 0;
    return { ms: median(ok), jitter: jit, loss: lost / n };
  }
  async function download(maxMs = 8000) {
    const ctl = new AbortController(), t0 = performance.now(); let bytes = 0, tStart = 0, bStart = 0;
    const timer = setTimeout(() => ctl.abort(), maxMs);
    try {
      const r = await fetch(`${CF}/__down?bytes=100000000&r=${Math.random()}`, { cache: "no-store", signal: ctl.signal });
      const rd = r.body.getReader();
      for (;;) {
        const { done, value } = await rd.read(); if (done) break;
        bytes += value.length;
        const dt = performance.now() - t0;
        if (!tStart && dt > 1000) { tStart = performance.now(); bStart = bytes; } // on ignore la montée en régime
        if (tStart) phase = `↓ ${fmt(((bytes - bStart) * 8) / ((performance.now() - tStart) * 1000))} Mb/s…`, render();
      }
    } catch {} finally { clearTimeout(timer); }
    const dt = performance.now() - (tStart || t0), b = bytes - bStart;
    return dt > 0 ? (b * 8) / (dt * 1000) : null;
  }
  async function upload(maxMs = 8000) {
    const chunk = new Uint8Array(4e6); let bytes = 0; const t0 = performance.now();
    while (performance.now() - t0 < maxMs) {
      try { await fetch(`${CF}/__up?r=${Math.random()}`, { method: "POST", body: chunk, cache: "no-store", signal: AbortSignal.timeout(maxMs) }); }
      catch { break; }
      bytes += chunk.length;
      phase = `↑ ${fmt((bytes * 8) / ((performance.now() - t0) * 1000))} Mb/s…`; render();
    }
    const dt = performance.now() - t0;
    return bytes ? (bytes * 8) / (dt * 1000) : null;
  }
  async function speedTest() {
    if (running) return null;
    running = true; phase = "Latence…"; render();
    try {
      const p = await pingSeries(8);
      phase = "Téléchargement…"; render();
      const down = await download();
      phase = "Envoi…"; render();
      const up = await upload();
      const res = { t: Date.now(), down, up, ping: p.ms, jitter: p.jitter };
      tests = [...tests, res].slice(-60); save("speed-tests", tests);
      return res;
    } finally { running = false; phase = ""; render(); }
  }
  window.speedTest = speedTest;

  async function pingTick() {
    if (document.visibilityState !== "visible" || running) return;
    const p = await pingSeries(4);
    pings = [...pings, { t: Date.now(), ms: p.ms, loss: p.loss }].filter((x) => x.t > Date.now() - 864e5); save("speed-pings", pings);
    render();
  }

  // ---------- Trafic Freebox ----------
  window.addEventListener("dash:box", (e) => {
    box = e.detail;
    live = [...live, { t: Date.now(), down: (box.down * 8) / 1e6, up: (box.up * 8) / 1e6 }].filter((x) => x.t > Date.now() - 36e5);
    render();
  });

  // ---------- Affichage ----------
  function spark(series, { w = 300, h = 70, max, colors = ["var(--accent)", "var(--warm)"] } = {}) {
    const all = series.flat().filter((p) => p.v != null);
    if (all.length < 2) return `<div class="small muted spark-empty">Pas encore assez de mesures</div>`;
    const t0 = Math.min(...all.map((p) => p.t)), t1 = Math.max(...all.map((p) => p.t)) || t0 + 1;
    const top = max ?? (Math.max(...all.map((p) => p.v)) * 1.15 || 1);
    const x = (t) => ((t - t0) / (t1 - t0 || 1)) * w, y = (v) => h - (Math.min(v, top) / top) * (h - 4) - 2;
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${series.map((s, i) => {
      const pts = s.filter((p) => p.v != null).map((p) => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
      return `<polyline points="${pts}" fill="none" stroke="${colors[i]}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
    }).join("")}</svg>`;
  }
  const big = (label, v, unit, cls = "") => `<div class="sp-big ${cls}"><span class="muted small">${label}</span><b>${v}</b><span class="small muted">${unit}</span></div>`;

  function render() {
    const last = tests[tests.length - 1];
    const today = tests.filter((x) => x.t > Date.now() - 864e5);
    $("speed-body").innerHTML = `
      <div class="sp-row">${big("↓", fmt(last?.down), "Mb/s", "down")}${big("↑", fmt(last?.up), "Mb/s", "up")}</div>
      <div class="sp-row small">${big("latence", fmt(last?.ping), "ms")}${big("gigue", fmt(last?.jitter, 1), "ms")}</div>
      <div class="small muted sp-when">${running ? `<b class="sp-run">${phase}</b>` : last ? `Mesuré à ${hm(last.t)} · depuis le téléphone (Wi-Fi)` : "Aucun test pour l'instant"}</div>
      ${spark([today.map((x) => ({ t: x.t, v: x.down })), today.map((x) => ({ t: x.t, v: x.up }))], { h: 60 })}
      <button id="speed-run" class="sp-btn" ${running ? "disabled" : ""}>${running ? "Test en cours…" : "Lancer un test"}</button>`;
    $("speed-run").onclick = () => speedTest();

    const now = live[live.length - 1];
    $("live-body").innerHTML = box ? `
      <div class="sp-row">${big("↓", fmt(now?.down, 1), "Mb/s", "down")}${big("↑", fmt(now?.up, 1), "Mb/s", "up")}</div>
      <div class="small muted">${box.state === "up" ? "Fibre connectée" : "Ligne hors ligne"} · capacité ${fmt(box.maxDown / 1e6)} / ${fmt(box.maxUp / 1e6)} Mb/s · ${box.devices} appareils</div>
      ${spark([live.map((p) => ({ t: p.t, v: p.down })), live.map((p) => ({ t: p.t, v: p.up }))])}
      <div class="small muted">Dernière heure · tout ce qui passe par la Freebox</div>` : `<span class="small muted">En attente de la Freebox…</span>`;

    const p6 = pings.filter((x) => x.t > Date.now() - 6 * 36e5), lp = pings[pings.length - 1];
    const loss = p6.length ? p6.reduce((s, x) => s + x.loss, 0) / p6.length : 0;
    const med = median(p6.map((x) => x.ms).filter((v) => v != null));
    $("ping-body").innerHTML = `
      <div class="sp-row">${big("actuelle", fmt(lp?.ms), "ms")}${big("médiane", fmt(med), "ms")}</div>
      <div class="small muted">Pertes : ${loss ? fmt(loss * 100, 1) + " %" : "aucune"} · ${p6.length} mesures</div>
      ${spark([p6.map((x) => ({ t: x.t, v: x.ms }))], { colors: ["var(--accent)"] })}
      <div class="small muted">6 dernières heures · une mesure par minute</div>`;
  }

  // Pour Alfred
  window.speedContext = () => {
    const last = tests[tests.length - 1], lp = pings[pings.length - 1];
    if (!last && !lp && !box) return "";
    return "Réseau : " + [
      last && `dernier test de débit à ${hm(last.t)} depuis le téléphone en Wi-Fi : ${fmt(last.down)} Mb/s en téléchargement, ${fmt(last.up)} Mb/s en envoi, latence ${fmt(last.ping)} ms`,
      lp && `latence actuelle ${fmt(lp.ms)} ms`,
      box && `trafic en cours sur la Freebox ${fmt((box.down * 8) / 1e6, 1)} Mb/s ↓ / ${fmt((box.up * 8) / 1e6, 1)} Mb/s ↑ (capacité fibre ${fmt(box.maxDown / 1e6)} / ${fmt(box.maxUp / 1e6)} Mb/s)`,
    ].filter(Boolean).join(" ; ") + ".";
  };

  render();
  setTimeout(pingTick, 5000);
  setInterval(pingTick, 60 * 1000);
  // test automatique toutes les 30 min, de 7 h à 23 h (pas pendant une conversation ou la musique)
  setInterval(() => {
    const h = new Date().getHours(), last = tests[tests.length - 1];
    if (h < 7 || h >= 23 || running || document.body.classList.contains("claude-on") || window.radioPlaying?.()) return;
    if (!last || Date.now() - last.t > 30 * 60 * 1000) speedTest();
  }, 60 * 1000);
})();

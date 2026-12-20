// Batterie du téléphone du bureau : niveau, en charge ou non, et temps restant estimé.
// Chrome Android donne rarement le temps restant (souvent « Infinity ») : on l'estime nous-mêmes
// à partir des relevés des dernières heures, gardés sur le téléphone.
(() => {
  const $ = (id) => document.getElementById(id);
  const KEY = "dash-battery-log";
  let bat = null;

  const log = () => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
  function record() {
    const L = log(), now = Date.now(), last = L[L.length - 1];
    // un relevé toutes les 2 min au plus, ou à chaque changement de branchement ; 6 h d'historique
    if (!last || now - last.t > 120000 || last.c !== bat.charging || Math.abs(last.l - bat.level) >= 0.01) L.push({ t: now, l: bat.level, c: bat.charging });
    localStorage.setItem(KEY, JSON.stringify(L.filter((x) => now - x.t < 6 * 3600 * 1000)));
  }
  // Vitesse (fraction par heure) depuis le dernier branchement/débranchement, sur au moins 20 min
  function rate() {
    const L = log(); let i = L.length - 1;
    while (i > 0 && L[i - 1].c === bat.charging) i--;
    const a = L[i], b = L[L.length - 1];
    if (!a || b.t - a.t < 20 * 60000 || a.l === b.l) return null;
    return (b.l - a.l) / ((b.t - a.t) / 3600000);
  }
  const dur = (h) => {
    if (!isFinite(h) || h <= 0) return "";
    const m = Math.round(h * 60);
    if (m < 60) return `${m} min`;
    if (m < 48 * 60) return `${Math.floor(m / 60)} h${m % 60 ? String(m % 60).padStart(2, "0") : ""}`;
    return `${Math.round(m / 1440)} jours`;
  };
  function estimate() {
    if (bat.charging) {
      if (bat.level >= 1) return { text: "Chargé", h: 0 };
      if (isFinite(bat.chargingTime) && bat.chargingTime > 0) { const h = bat.chargingTime / 3600; return { text: `Plein dans ${dur(h)}`, h }; }
      const r = rate(); if (r > 0) { const h = (1 - bat.level) / r; return { text: `Plein dans ~${dur(h)}`, h }; }
      return { text: "En charge" };
    }
    if (isFinite(bat.dischargingTime) && bat.dischargingTime > 0) { const h = bat.dischargingTime / 3600; return { text: `Encore ${dur(h)}`, h }; }
    const r = rate(); if (r < 0) { const h = bat.level / -r; return { text: `Encore ~${dur(h)}`, h }; }
    return { text: "Estimation en cours…" };
  }

  function render() {
    if (!bat) return;
    record();
    const pct = Math.round(bat.level * 100), e = estimate();
    const low = !bat.charging && pct <= 25;
    const el = $("battery-body");
    if (el) {
      el.className = "bat " + (bat.charging ? "charging" : low ? "low" : "");
      el.innerHTML = `
        <div class="bat-gauge"><div class="bat-fill" style="width:${pct}%"></div>${bat.charging ? '<span class="bat-bolt">⚡</span>' : ""}</div>
        <div class="bat-pct"><strong>${pct}</strong><span class="muted"> %</span></div>
        <div class="bat-state">${bat.charging ? "Sur secteur" : "Sur batterie"} · <span class="muted">${e.text}</span></div>
        ${low ? '<div class="bat-advice">À brancher</div>' : bat.charging && pct >= 80 ? '<div class="bat-advice ok">Tu peux le débrancher</div>' : ""}`;
    }
    // Accueil : petit rappel seulement quand il faut le brancher
    const home = $("bat-alert");
    if (home) home.textContent = low ? `🔋 ${pct} % · à brancher` : "";
    window.DASH_BATTERY = { pct, charging: bat.charging, text: e.text };
  }

  if (!navigator.getBattery) { const el = $("battery-body"); if (el) el.textContent = "Non disponible sur ce navigateur"; return; }
  navigator.getBattery().then((b) => {
    bat = b;
    ["levelchange", "chargingchange", "chargingtimechange", "dischargingtimechange"].forEach((ev) => b.addEventListener(ev, render));
    render();
    setInterval(render, 60 * 1000);
  });
})();

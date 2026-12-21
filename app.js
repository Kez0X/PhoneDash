(() => {
  const cfg = window.DASH_CONFIG;
  const $ = (id) => document.getElementById(id);

  // ---------- Horloge ----------
  const timeFmt = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: cfg.timezone });
  const dateFmt = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: cfg.timezone });

  function tickClock() {
    const now = new Date();
    $("time").textContent = timeFmt.format(now);
    $("date").textContent = dateFmt.format(now);
  }
  tickClock();
  setInterval(tickClock, 1000);

  // ---------- Météo (Open-Meteo, gratuit, sans clé) ----------
  // Codes WMO -> [libellé, icône jour, icône nuit]
  const WMO = {
    0: ["Ciel dégagé", "☀️", "🌙"],
    1: ["Plutôt dégagé", "🌤️", "🌙"],
    2: ["Partiellement nuageux", "⛅", "☁️"],
    3: ["Couvert", "☁️", "☁️"],
    45: ["Brouillard", "🌫️", "🌫️"],
    48: ["Brouillard givrant", "🌫️", "🌫️"],
    51: ["Bruine légère", "🌦️", "🌧️"],
    53: ["Bruine", "🌦️", "🌧️"],
    55: ["Bruine forte", "🌧️", "🌧️"],
    56: ["Bruine verglaçante", "🌧️", "🌧️"],
    57: ["Bruine verglaçante", "🌧️", "🌧️"],
    61: ["Pluie faible", "🌦️", "🌧️"],
    63: ["Pluie", "🌧️", "🌧️"],
    65: ["Forte pluie", "🌧️", "🌧️"],
    66: ["Pluie verglaçante", "🌧️", "🌧️"],
    67: ["Pluie verglaçante", "🌧️", "🌧️"],
    71: ["Neige faible", "🌨️", "🌨️"],
    73: ["Neige", "🌨️", "🌨️"],
    75: ["Forte neige", "❄️", "❄️"],
    77: ["Grains de neige", "🌨️", "🌨️"],
    80: ["Averses", "🌦️", "🌧️"],
    81: ["Averses", "🌧️", "🌧️"],
    82: ["Fortes averses", "⛈️", "⛈️"],
    85: ["Averses de neige", "🌨️", "🌨️"],
    86: ["Averses de neige", "🌨️", "🌨️"],
    95: ["Orage", "⛈️", "⛈️"],
    96: ["Orage et grêle", "⛈️", "⛈️"],
    99: ["Orage et grêle", "⛈️", "⛈️"],
  };
  const wmo = (code, isDay = 1) => {
    const w = WMO[code] || ["—", "·", "·"];
    return { label: w[0], icon: isDay ? w[1] : w[2] };
  };

  const dayFmt = new Intl.DateTimeFormat("fr-FR", { weekday: "short", timeZone: cfg.timezone });

  async function loadWeather() {
    const params = new URLSearchParams({
      latitude: cfg.latitude,
      longitude: cfg.longitude,
      timezone: cfg.timezone,
      current: "temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,relative_humidity_2m",
      hourly: "temperature_2m,apparent_temperature,weather_code,precipitation_probability,is_day,wind_speed_10m",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      forecast_days: "4",
    });
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
    const d = await res.json();

    // Maintenant
    const c = d.current;
    const now = wmo(c.weather_code, c.is_day);
    $("weather-place").textContent = `Météo · ${cfg.place}`;
    $("w-icon").textContent = now.icon;
    $("w-temp").textContent = `${Math.round(c.temperature_2m)}°`;
    $("w-label").textContent = now.label;
    $("w-extra").textContent =
      `Ressenti ${Math.round(c.apparent_temperature)}° · Vent ${Math.round(c.wind_speed_10m)} km/h`;

    const h = d.hourly;
    renderOutfit(h, c.time);

    // Prochaines heures (toutes les 2 h, 6 créneaux)
    const nowIso = c.time.slice(0, 13); // "YYYY-MM-DDTHH"
    let start = h.time.findIndex((t) => t.slice(0, 13) === nowIso);
    if (start < 0) start = 0;
    const hours = [];
    for (let i = start + 1; hours.length < 6 && i < h.time.length; i += 2) {
      const w = wmo(h.weather_code[i], h.is_day[i]);
      const rain = h.precipitation_probability[i];
      hours.push(`
        <div>
          <div class="muted">${h.time[i].slice(11, 13)}h</div>
          <div class="h-icon">${w.icon}</div>
          <div>${Math.round(h.temperature_2m[i])}°</div>
          <div class="h-rain">${rain >= 20 ? rain + "%" : ""}</div>
        </div>`);
    }
    $("w-hours").innerHTML = hours.join("");

    // Jours
    const dl = d.daily;
    $("w-days").innerHTML = dl.time.map((t, i) => {
      const w = wmo(dl.weather_code[i]);
      const name = i === 0 ? "Auj." : dayFmt.format(new Date(t + "T12:00:00"));
      const rain = dl.precipitation_probability_max[i];
      return `
        <div class="day">
          <span class="d-name">${name}</span>
          <span>${w.icon}</span>
          <span class="d-rain">${rain >= 20 ? "💧" + rain + "%" : ""}</span>
          <span class="d-temps"><span class="d-min">${Math.round(dl.temperature_2m_min[i])}°</span> / ${Math.round(dl.temperature_2m_max[i])}°</span>
        </div>`;
    }).join("");
  }

  // ---------- Tenue du jour (8 h–20 h ; après 19 h, celle de demain) ----------
  function outfitFor(h, nowIso) {
    const now = new Date(nowIso);
    const tomorrow = now.getHours() >= 19;
    const day = new Date(now); if (tomorrow) day.setDate(day.getDate() + 1);
    const ymd = day.toLocaleDateString("sv-SE");
    const idx = h.time.map((t, i) => i).filter((i) => {
      if (!h.time[i].startsWith(ymd)) return false;
      const hh = +h.time[i].slice(11, 13);
      return hh >= 8 && hh <= 20 && (tomorrow || hh >= now.getHours());
    });
    if (!idx.length) return null;
    const feel = idx.map((i) => h.apparent_temperature[i]);
    const lo = Math.min(...feel), hi = Math.max(...feel);
    const rainI = idx.filter((i) => h.precipitation_probability[i] >= 50);
    const rainMax = Math.max(...idx.map((i) => h.precipitation_probability[i]));
    const snow = idx.some((i) => [71, 73, 75, 77, 85, 86].includes(h.weather_code[i]));
    const wind = Math.max(...idx.map((i) => h.wind_speed_10m[i]));

    let main, icon;
    if (lo < 2) { icon = "🧥"; main = "Doudoune, bonnet, écharpe et gants"; }
    else if (lo < 7) { icon = "🧥"; main = "Manteau chaud et écharpe"; }
    else if (lo < 12) { icon = "🧥"; main = "Manteau léger et pull"; }
    else if (lo < 17) { icon = "🧶"; main = "Pull ou veste légère"; }
    else if (lo < 22) { icon = "👕"; main = hi - lo >= 6 ? "T-shirt, petite veste pour le matin" : "T-shirt et pantalon léger"; }
    else if (hi < 28) { icon = "👕"; main = "T-shirt et short"; }
    else { icon = "🩳"; main = "Tenue très légère, casquette et eau"; }

    const extras = [];
    if (snow) extras.push("🥾 chaussures imperméables");
    if (rainI.length) {
      const from = +h.time[rainI[0]].slice(11, 13);
      extras.push(`☂️ parapluie (pluie ${rainMax} % dès ${from} h)`);
    } else if (rainMax >= 30) extras.push(`☂️ parapluie dans le sac (${rainMax} %)`);
    if (wind >= 40) extras.push("🌬️ coupe-vent");
    return { when: tomorrow ? "Demain" : "Aujourd'hui", icon, main, extras, lo: Math.round(lo), hi: Math.round(hi) };
  }
  function renderOutfit(h, nowIso) {
    const o = outfitFor(h, nowIso);
    window.DASH_OUTFIT = o; // réutilisable (widgets…)
    const el = $("w-outfit");
    if (!o) { el.innerHTML = "—"; return; }
    $("outfit-title").textContent = o.when === "Demain" ? "Tenue de demain" : "Tenue du jour";
    el.classList.remove("muted");
    el.innerHTML = `<div class="o-top"><span class="o-icon">${o.icon}</span><div class="o-main">${o.main}</div></div>` +
      `<div class="o-temps muted">Ressenti ${o.lo}° → ${o.hi}°</div>` +
      o.extras.map((x) => `<div class="o-extra">${x}</div>`).join("");
  }

  async function refreshWeather() {
    try {
      await loadWeather();
      setStatus(`Météo mise à jour à ${timeFmt.format(new Date())}`);
    } catch (e) {
      setStatus(`Météo indisponible (${e.message}), nouvel essai bientôt`);
    }
  }
  refreshWeather();
  setInterval(refreshWeather, cfg.weatherRefreshMinutes * 60 * 1000);

  function setStatus(msg) { $("status").textContent = msg; }

  // ---------- Garder l'écran allumé seulement quand quelqu'un est là ----------
  // Présent = le téléphone de Luka est sur le Wi-Fi de la maison (info Freebox, page Maison)
  // ou l'écran a été touché / réveillé dans les 10 dernières minutes.
  // Sinon on lâche l'écran : Android l'éteint après son délai de veille.
  const TOUCH_MS = 10 * 60 * 1000;
  let lock = null, lastTouch = Date.now(), ownerHome = null;
  // Jour et nuit : écran gardé si un des téléphones de la maison est là (la nuit, c'est l'affichage de nuit).
  const wanted = () => ownerHome === true || Date.now() - lastTouch < TOUCH_MS || !!window.timersActive?.(); // minuteur en cours : écran gardé
  async function syncWake() {
    if (document.visibilityState !== "visible") return;
    if (wanted() && !lock && "wakeLock" in navigator) {
      try {
        lock = await navigator.wakeLock.request("screen");
        lock.addEventListener("release", () => { lock = null; });
      } catch { /* refusé (batterie faible…) : pas grave */ }
    } else if (!wanted() && lock) {
      await lock.release().catch(() => {});
      lock = null;
    }
  }
  window.addEventListener("dash:presence", (e) => { ownerHome = e.detail; syncWake(); });
  ["pointerdown", "touchstart"].forEach((ev) => addEventListener(ev, () => { lastTouch = Date.now(); syncWake(); }, { passive: true }));
  setInterval(syncWake, 30 * 1000);
  syncWake();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { lastTouch = Date.now(); syncWake(); refreshWeather(); }
  });

  // Recharger la page une fois par jour (vers 4 h) pour récupérer les mises à jour
  setInterval(() => {
    const n = new Date();
    if (n.getHours() === 4 && n.getMinutes() === 0) location.reload();
  }, 60 * 1000);
})();

// ---------- Pages qu'on fait glisser + points de navigation ----------
(() => {
  const pager = document.getElementById("pager");
  const dots = document.getElementById("dots");
  const pages = [...pager.querySelectorAll(".page")];

  dots.innerHTML = pages
    .map((p, i) => `<button data-i="${i}" aria-label="${p.dataset.title}"><span>${p.dataset.title}</span></button>`)
    .join("");
  const buttons = [...dots.querySelectorAll("button")];

  const current = () => Math.round(pager.scrollLeft / pager.clientWidth);
  const goTo = (i, smooth = true) =>
    pager.scrollTo({ left: i * pager.clientWidth, behavior: smooth ? "smooth" : "instant" });

  function update() {
    const i = current();
    buttons.forEach((b, j) => b.classList.toggle("active", i === j));
  }
  pager.addEventListener("scroll", () => requestAnimationFrame(update), { passive: true });
  buttons.forEach((b) => b.addEventListener("click", () => goTo(+b.dataset.i)));
  addEventListener("resize", () => goTo(current(), false));
  update();

  // Défilement automatique : page suivante toutes les 30 secondes (en boucle).
  // Un geste de l'utilisateur remet le compteur à zéro.
  const ROTATE_MS = 30 * 1000;
  let rotate, auto = false;
  const scheduleRotate = () => {
    clearTimeout(rotate);
    rotate = setTimeout(() => {
      if (document.body.classList.contains("night")) return scheduleRotate();
      auto = true;
      // Page suivante, en sautant celles marquées data-skip (ex. Trafic sans alerte)
      let next = current();
      for (let n = 0; n < pages.length; n++) {
        next = (next + 1) % pages.length;
        if (pages[next].dataset.skip !== "1") break;
      }
      goTo(next);
      setTimeout(() => { auto = false; }, 1500);
      scheduleRotate();
    }, ROTATE_MS);
  };
  const onUser = () => { if (!auto) scheduleRotate(); };
  ["touchstart", "pointerdown", "wheel"].forEach((ev) => pager.addEventListener(ev, onUser, { passive: true }));
  scheduleRotate();

  // Doom peut changer de page : la page reste affichée 3 min avant de reprendre le défilement
  window.DASH_PAGES = pages.map((p) => p.dataset.title);
  window.dashCurrent = () => pages[current()]?.dataset.title;
  window.dashGoTo = (title) => {
    const i = pages.findIndex((p) => p.dataset.title.toLowerCase() === String(title).toLowerCase());
    if (i < 0) return false;
    goTo(i);
    clearTimeout(rotate); rotate = setTimeout(scheduleRotate, 3 * 60 * 1000);
    return true;
  };

  // Ouvrir directement une page : …/PhoneDash/#page=maison
  const want = new URLSearchParams(location.hash.slice(1)).get("page");
  const wanted = pages.findIndex((p) => p.dataset.title.toLowerCase() === (want || "").toLowerCase());
  if (wanted > 0) setTimeout(() => goTo(wanted, false), 300);
})();

// ---------- Ménage des journaux : tout ce qui a plus de 14 jours est effacé du téléphone ----------
// (la liste des appareils connus et l'empreinte vocale ne sont pas des journaux : on les garde)
(() => {
  const KEEP = 14 * 864e5;
  const STAMPED = ["watch-log", "speed-tests", "speed-pings", "dash-battery-log"]; // [{ t, … }]
  const DATED = ["alfred-heard", "alfred-silent"];                                // ["21/12/2026 07:42:05 · …"]
  const frDate = (s) => { const m = /^(\d\d)\/(\d\d)\/(\d{4})/.exec(s); return m ? new Date(+m[3], m[2] - 1, +m[1]).getTime() : Date.now(); };
  function clean() {
    const lim = Date.now() - KEEP;
    const edit = (k, keep) => { try { const a = JSON.parse(localStorage.getItem(k) || "null"); if (Array.isArray(a)) { const b = a.filter(keep); if (b.length !== a.length) localStorage.setItem(k, JSON.stringify(b)); } } catch {} };
    STAMPED.forEach((k) => edit(k, (x) => !(x?.t < lim)));
    DATED.forEach((k) => edit(k, (s) => frDate(String(s)) >= lim));
    edit("alfred-told", (id) => !(Date.parse(String(id).split("|")[0]) < lim));
  }
  clean();
  setInterval(clean, 6 * 3600e3);
})();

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
      hourly: "temperature_2m,weather_code,precipitation_probability,is_day",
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

    // Prochaines heures (toutes les 2 h, 6 créneaux)
    const h = d.hourly;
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
  // Présent = le téléphone de Luka est sur le Wi-Fi de la maison (info Freebox, page Maison), de 7 h à 21 h,
  // ou l'écran a été touché / réveillé dans les 10 dernières minutes.
  // Sinon on lâche l'écran : Android l'éteint après son délai de veille.
  const TOUCH_MS = 10 * 60 * 1000;
  let lock = null, lastTouch = Date.now(), ownerHome = null;
  // La présence du téléphone ne compte que de 7 h à 21 h ; la nuit, seul un toucher garde l'écran.
  const daytime = () => { const h = new Date().getHours(); return h >= 7 && h < 21; };
  const wanted = () => (ownerHome === true && daytime()) || Date.now() - lastTouch < TOUCH_MS;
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

  // Ouvrir directement une page : …/PhoneDash/#page=maison
  const want = new URLSearchParams(location.hash.slice(1)).get("page");
  const wanted = pages.findIndex((p) => p.dataset.title.toLowerCase() === (want || "").toLowerCase());
  if (wanted > 0) setTimeout(() => goTo(wanted, false), 300);
})();

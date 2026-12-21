// ============================================================
// Page Maison : anniversaires, tâches Google, Freebox (relais Supabase « dash »)
// ============================================================
(() => {
  const R = window.Repas;
  const $ = (id) => document.getElementById(id);
  if (!R) return;
  const URL = "https://gcbmaihnulhvhtfyfvfr.supabase.co/functions/v1/dash";
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const dayFmt = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short" });

  async function call(body) {
    const key = R.getKey();
    if (!key) throw new Error("Clé du foyer manquante");
    const res = await fetch(URL, {
      method: "POST",
      headers: { apikey: R.anonKey, Authorization: `Bearer ${R.anonKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ key, ...body }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok && d.error) throw new Error(d.error);
    return d;
  }

  const daysUntil = (iso) => {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((new Date(iso + "T00:00:00") - t) / 864e5);
  };
  const when = (n) => (n === 0 ? "aujourd'hui 🎉" : n === 1 ? "demain" : `dans ${n} j`);

  function renderBirthdays(r) {
    const el = $("birthdays-body");
    if (r.error) { el.innerHTML = `<span class="small muted">${esc(r.error)}</span>`; return; }
    if (!r.ok.length) { el.innerHTML = `<span class="small muted">Aucun dans l'année</span>`; return; }
    el.className = "list";
    el.innerHTML = r.ok.slice(0, 3).map((b) => {
      const n = daysUntil(b.date);
      return `<div class="row ${n <= 7 ? "soon" : ""}"><span>${esc(b.title)}</span><span class="small muted">${when(n)} · ${dayFmt.format(new Date(b.date + "T12:00:00"))}</span></div>`;
    }).join("");
  }

  function renderTasks(r) {
    const el = $("tasks-body");
    if (r.error) { el.innerHTML = `<span class="small muted">${esc(r.error)}</span>`; return; }
    el.className = "list";
    if (!r.ok.length) { el.innerHTML = `<span class="small muted">Rien à faire ✓</span>`; return; }
    el.innerHTML = r.ok.slice(0, 6).map((t) => {
      const late = t.due && daysUntil(t.due) < 0;
      return `<button class="task" data-list="${esc(t.list)}" data-id="${esc(t.id)}"><span class="box-check"></span><span>${esc(t.title)}</span>${t.due ? `<span class="small ${late ? "late" : "muted"}">${dayFmt.format(new Date(t.due + "T12:00:00"))}</span>` : ""}</button>`;
    }).join("");
  }

  const mbit = (bps) => {
    const m = (bps * 8) / 1e6;
    return m >= 100 ? Math.round(m) : m >= 10 ? m.toFixed(0) : m.toFixed(1);
  };
  // ---------- Page Réseau ----------
  const ICONS = { smartphone: "📱", workstation: "💻", laptop: "💻", tablet: "📱", television: "📺", multimedia_device: "📺", printer: "🖨️", vg_console: "🎮", ip_camera: "📷", nas: "🗄️", networking_device: "📡", ip_phone: "☎️", car: "🚗", other: "🔌" };
  const icon = (d) => /switch|nintendo|playstation|xbox/i.test(d.name + (d.vendor || "")) ? "🎮"
    : /fire ?tv|chromecast|t[ée]l[ée]vision|\btv\b/i.test(d.name) ? "📺"
    : /iphone|pixel|t[ée]l[ée]phone|galaxy|redmi|xiaomi|honor|oppo|oneplus|android/i.test(d.name) ? "📱"
    : /tablette|ipad|tab\b/i.test(d.name) ? "📱" : (ICONS[d.type] || "🔌");
  const bars = (dbm) => {
    if (dbm == null) return "";
    const n = dbm >= -55 ? 4 : dbm >= -65 ? 3 : dbm >= -75 ? 2 : 1;
    return `<span class="sig" title="${dbm} dBm">${[1, 2, 3, 4].map((i) => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</span>`;
  };
  const band = (b) => ({ "2d4g": "2,4 GHz", "5g": "5 GHz", "6g": "6 GHz" }[b] || "");
  function devList(list, empty) {
    if (!list.length) return `<span class="small">${empty}</span>`;
    return list.map((d) => `<div class="dev"><span class="ic">${icon(d)}</span>
      <span class="nm ${d.named ? "" : "unnamed"}" title="${d.named ? "" : "Pas encore renommé dans la Freebox"}">${esc(d.name)}</span>
      <span class="meta">${d.link === "wifi" ? `${band(d.band)}${d.via ? " · " + d.via : ""} ${bars(d.signal)}` : "câble"}</span></div>`).join("");
  }
  { // présence connue dès le chargement (sinon Alfred se croirait seul pendant le premier relevé)
    const last = JSON.parse(localStorage.getItem("presence-last") || "{}");
    window.DASH_HOME = (window.DASH_CONFIG?.presenceDevices || []).filter((n) => Date.now() - (last[n.toLowerCase()] || 0) < 30 * 60000);
  }
  // Luka est-il à la maison ? Alfred ne parle jamais quand il n'est pas là.
  window.lukaHome = () => (window.DASH_HOME || []).some((n) => /luka/i.test(n));
  function renderNetwork(r) {
    if (r.error || !r.ok.main) return;
    const who = (window.DASH_CONFIG?.presenceDevices || []).map((n) => n.toLowerCase());
    if (who.length) {
      // Présence lissée : les téléphones coupent leur Wi-Fi en veille (parfois 10-20 min) ; on considère
      // quelqu'un à la maison s'il a été vu sur le réseau dans les 30 dernières minutes.
      const names = [...r.ok.main, ...r.ok.guest].map((d) => d.name.toLowerCase());
      const last = JSON.parse(localStorage.getItem("presence-last") || "{}"), now = Date.now();
      for (const n of names) if (who.includes(n)) last[n] = now;
      localStorage.setItem("presence-last", JSON.stringify(last));
      window.DASH_HOME = (window.DASH_CONFIG?.presenceDevices || []).filter((n) => now - (last[n.toLowerCase()] || 0) < 30 * 60000);
      window.DASH_HOME_NOW = (window.DASH_CONFIG?.presenceDevices || []).filter((n) => names.includes(n.toLowerCase()));
      window.dispatchEvent(new CustomEvent("dash:presence", { detail: window.DASH_HOME.length > 0 }));
    }
    window.dispatchEvent(new CustomEvent("dash:network", { detail: [...r.ok.main, ...r.ok.guest] }));
    $("net-main").innerHTML = devList(r.ok.main, "Aucun appareil");
    $("net-guest").innerHTML = devList(r.ok.guest, "Aucun invité connecté");
    $("net-main-count").textContent = `· ${r.ok.main.length}`;
    $("net-guest-count").textContent = `· ${r.ok.guest.length}`;
  }

  function renderBox(r) {
    renderNetwork(r);
    if (r.ok) window.dispatchEvent(new CustomEvent("dash:box", { detail: r.ok }));
    const el = $("box-body");
    if (r.error) { el.innerHTML = `<span class="small muted">${esc(r.error)}</span>`; return; }
    const b = r.ok;
    el.className = "box-stats";
    el.innerHTML = `
      <div class="box-state ${b.state === "up" ? "up" : "down"}">${b.state === "up" ? "Connecté" : "Hors ligne"} <span class="muted small">${b.media === "ftth" ? "fibre" : esc(b.media || "")}</span></div>
      <div class="box-devices"><strong>${b.devices}</strong> <span class="muted">appareils${b.guest ? ` · ${b.guest.length} invité${b.guest.length > 1 ? "s" : ""}` : ""}</span></div>
      <div class="box-rates">
        <div><span class="muted small">↓</span><b>${mbit(b.down)}</b> <span class="small muted">Mb/s</span></div>
        <div><span class="muted small">↑</span><b>${mbit(b.up)}</b> <span class="small muted">Mb/s</span></div>
      </div>`;
  }

  // ---------- Agenda : 7 jours ----------
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const wd = new Intl.DateTimeFormat("fr-FR", { weekday: "short" });
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  let lastEvents = [];
  function renderNext() {
    const now = new Date();
    const next = lastEvents.find((e) => !e.allDay && !e.birthday && new Date(e.end) > now);
    const el = $("next-event");
    const night = $("night-next");
    if (!next) { el.innerHTML = ""; if (night) night.textContent = ""; return; }
    const s = new Date(next.start);
    const mins = Math.round((s - now) / 60000);
    const rel = s <= now ? "en cours"
      : mins < 60 ? `dans ${mins} min`
      : mins < 24 * 60 && s.getDate() === now.getDate() ? `dans ${Math.floor(mins / 60)} h${mins % 60 ? String(mins % 60).padStart(2, "0") : ""}`
      : `${wd.format(s)} ${s.getDate()} à ${hm(s)}`;
    el.innerHTML = `<span class="ne-dot" style="--c:${esc(next.color || "#7aa2ff")}"></span><span class="ne-title">${esc(next.title)}</span> <span class="muted">${rel}</span>`;
    if (night) night.textContent = `${next.title} · ${rel}`;
  }

  function renderEvents(r) {
    const el = $("agenda-week");
    if (r.error) { el.innerHTML = `<div class="small muted">${esc(r.error)}</div>`; return; }
    lastEvents = r.ok;
    window.DASH_EVENTS = r.ok; // pour les rappels d'Alfred
    renderNext();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const now = new Date();
    const days = [...Array(7)].map((_, i) => new Date(today.getTime() + i * 864e5));
    el.innerHTML = days.map((d, i) => {
      const key = ymd(d);
      const list = r.ok.filter((e) => e.allDay ? e.start <= key && e.end > key : ymd(new Date(e.start)) === key);
      list.sort((a, b) => (b.allDay - a.allDay) || String(a.start).localeCompare(String(b.start)));
      const items = list.map((e) => {
        const c = e.color ? `style="--c:${esc(e.color)}"` : "";
        const name = `${e.birthday ? "🎂 " : ""}${esc(e.title)}`;
        if (e.allDay) return `<div class="ev allday" ${c}><span class="n">${name}</span></div>`;
        const s = new Date(e.start), f = new Date(e.end);
        return `<div class="ev ${f < now ? "past" : ""}" ${c}><span class="t">${hm(s)} – ${hm(f)}</span><span class="n">${name}</span></div>`;
      }).join("") || `<div class="none">—</div>`;
      if (i === 0) {
        // Trait « maintenant » : inséré avant le premier événement horaire pas encore commencé
        const idx = list.findIndex((e) => !e.allDay && new Date(e.start) > now);
        const parts = items.startsWith("<div class=\"none\"") ? [] : items.split(/(?=<div class="ev)/);
        const line = `<div class="now-line"><span>${hm(now)}</span></div>`;
        const at = idx === -1 ? parts.length : idx;
        parts.splice(at, 0, line);
        return `<section class="agenda-day is-today"><h3>aujourd'hui<b>${d.getDate()}</b></h3>${parts.join("")}</section>`;
      }
      return `<section class="agenda-day ${i === 0 ? "is-today" : ""}"><h3>${i === 0 ? "aujourd'hui" : wd.format(d)}<b>${d.getDate()}</b></h3>${items}</section>`;
    }).join("");
  }

  function renderWifi(r) {
    const el = $("wifi-body");
    if (r.error) { el.innerHTML = `<span class="small muted">${esc(r.error)}</span>`; return; }
    if (!r.ok) { el.className = "muted small"; el.textContent = "Pas encore d'accès invité sur la Freebox"; return; }
    if (!r.ok.svg) { el.className = "muted small"; el.textContent = `Accès invité trouvé sur « ${r.ok.ssid} » : mot de passe à ajouter dans Supabase (GUEST_WIFI_PASSWORD)`; return; }
    el.className = "wifi-qr";
    el.innerHTML = `<div class="qr">${r.ok.svg}</div>
      <div><div class="muted small">Réseau</div><div>${esc(r.ok.ssid)}</div>
      <div class="muted small" style="margin-top:8px">Mot de passe</div><div class="pw">${esc(r.ok.password)}</div></div>`;
  }

  async function refreshAll() {
    try {
      const d = await call({});
      renderBirthdays(d.birthdays); renderTasks(d.tasks); renderBox(d.box); renderEvents(d.events); renderWifi(d.wifi);
    } catch (e) {
      for (const id of ["birthdays-body", "tasks-body", "box-body", "wifi-body", "agenda-week"]) $(id).innerHTML = `<span class="small muted">${esc(e.message)}</span>`;
    }
  }
  window.addEventListener("dash:refresh", () => refreshAll()); // Alfred vient de modifier l'agenda ou les tâches
  async function refreshBox() {
    if (document.visibilityState !== "visible") return;
    try { renderBox(await call({ action: "box" })); } catch { /* prochain essai */ }
  }

  $("tasks-body").addEventListener("click", async (ev) => {
    const btn = ev.target.closest(".task");
    if (!btn || btn.classList.contains("done")) return;
    btn.classList.add("done");
    try {
      const r = await call({ action: "task_done", list: btn.dataset.list, id: btn.dataset.id });
      if (r.error) throw new Error(r.error);
      setTimeout(() => { btn.remove(); if (!$("tasks-body").querySelector(".task")) $("tasks-body").innerHTML = `<span class="small muted">Rien à faire ✓</span>`; }, 800);
    } catch { btn.classList.remove("done"); }
  });

  refreshAll();
  setInterval(refreshAll, 5 * 60 * 1000);
  setInterval(() => { renderNext(); if (lastEvents.length) renderEvents({ ok: lastEvents }); }, 60 * 1000);
  setInterval(refreshBox, 20 * 1000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshAll(); });
})();

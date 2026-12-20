// ============================================================
// TCL : état des lignes + prochains passages du bus
// Données : data.grandlyon.com (compte gratuit, mot de passe défini dans le profil data)
// Les identifiants sont stockés dans localStorage, sur l'appareil.
// ============================================================
(() => {
  const cfg = window.DASH_CONFIG.tcl;
  const $ = (id) => document.getElementById(id);
  const LS = {
    get: (k) => localStorage.getItem("dash." + k) || "",
    set: (k, v) => localStorage.setItem("dash." + k, v),
  };

  const escapeHtml = (s) =>
    s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- Appels API ----------
  function authHeader() {
    const u = LS.get("glUser"), p = LS.get("glPass");
    if (!u || !p) return null;
    // btoa ne gère que le latin-1 : on encode en UTF-8 d'abord
    const bytes = new TextEncoder().encode(`${u}:${p}`);
    return "Basic " + btoa(String.fromCharCode(...bytes));
  }

  class NeedsSetup extends Error {}

  async function api(path, params = {}, base = cfg.wsUrl) {
    const auth = authHeader();
    if (!auth) throw new NeedsSetup("Identifiants manquants");
    const qs = new URLSearchParams(params).toString();
    const res = await fetch(`${base}/${path}${qs ? "?" + qs : ""}`, {
      headers: { Authorization: auth, Accept: "application/json" },
    });
    if (res.status === 401 || res.status === 403) throw new Error("Identifiant ou mot de passe refusé par data.grandlyon");
    if (!res.ok) throw new Error(`Erreur ${res.status}`);
    return res.json();
  }

  // ---------- Alertes trafic ----------
  // Jeu de données "Alertes trafic TCL (v2)" : tcl_sytral.tclalertetrafic_2
  // Champs : type, cause, debut, fin ("YYYY-MM-DD HH:MM:SS", heure de Paris),
  //          mode, ligne_cli (B, T1, 63...), titre, message, niveauseverite
  const parseParis = (s) => (s ? new Date(s.replace(" ", "T")) : null); // le téléphone est à l'heure de Paris

  function parseAlerts(json) {
    const now = Date.now();
    const wanted = new Set(cfg.lines.map((l) => l.id.toUpperCase()));
    const seen = new Set();
    return (json.values || [])
      .filter((a) => wanted.has(String(a.ligne_cli || "").toUpperCase()))
      .filter((a) => {
        const start = parseParis(a.debut), end = parseParis(a.fin);
        return (!start || start <= now) && (!end || now <= end);
      })
      .filter((a) => {
        const key = a.ligne_cli + "|" + a.titre + "|" + a.message;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((a) => ({
        lines: [String(a.ligne_cli).toUpperCase()],
        summary: a.titre || a.type,
        description: a.message || "",
        type: a.type || "",
        severity: Number(a.niveauseverite) || 0,
        end: a.fin ? parseParis(a.fin).toISOString() : null,
      }))
      .sort((a, b) => b.severity - a.severity);
  }

  const dateFmt = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

  function renderLines(alerts) {
    $("tcl-lines").innerHTML = cfg.lines.map((l) => {
      const n = alerts ? alerts.filter((a) => a.lines.includes(l.id)).length : null;
      const state = n == null ? "unknown" : n ? "warn" : "ok";
      const label = n == null ? "?" : n ? `${n} info${n > 1 ? "s" : ""}` : "OK";
      return `<div class="line-pill ${state}"><span class="badge ${l.kind}">${l.label}</span><span>${label}</span></div>`;
    }).join("");
  }

  function renderAlerts(alerts) {
    // Le défilement automatique saute la page Trafic quand tout roule
    const page = document.querySelector('.page[data-title="Trafic"]');
    if (page) page.dataset.skip = alerts.length ? "" : "1";
    if (!alerts.length) {
      $("tcl-alerts").innerHTML = `<div class="ok-big">✓ Trafic normal sur ${cfg.lines.map((l) => l.label).join(", ")}</div>`;
      return;
    }
    $("tcl-alerts").innerHTML = alerts.map((a) => `
      <article class="alert">
        <div class="alert-head">
          ${a.lines.map((id) => {
            const l = cfg.lines.find((x) => x.id.toUpperCase() === id) || { kind: "bus", label: id };
            return `<span class="badge ${l.kind}">${l.label}</span>`;
          }).join("")}
          <strong>${escapeHtml(a.summary || "Perturbation")}</strong>
          ${a.end ? `<span class="muted small">jusqu'au ${dateFmt.format(new Date(a.end))}</span>` : ""}
        </div>
        ${a.description && a.description !== a.summary ? `<p>${escapeHtml(a.description)}</p>` : ""}
      </article>`).join("");
  }

  async function refreshAlerts() {
    try {
      const json = await api("tcl_sytral.tclalertetrafic_2/all.json", { maxfeatures: 1000 }, cfg.wsUrl);
      const alerts = parseAlerts(json);
      renderLines(alerts);
      renderAlerts(alerts);
    } catch (e) {
      renderLines(null);
      $("tcl-alerts").innerHTML = setupMessage(e);
    }
  }

  // ---------- Prochains passages du bus ----------
  // Jeu de données "tcl_sytral.tclpassagearret" filtré sur l'arrêt.
  // Champs : id (arrêt), ligne, direction, delaipassage, heurepassage, type (E = temps réel, T = théorique)
  async function refreshBus() {
    try {
      const stopId = LS.get("stopRefs") || String(cfg.bus.stopId);
      const json = await api("tcl_sytral.tclpassagearret/all.json",
        { field: "id", value: stopId, maxfeatures: 50 }, cfg.wsUrl);
      const now = Date.now();
      const visits = (json.values || [])
        .filter((v) => String(v.ligne).toUpperCase() === cfg.bus.line)
        .map((v) => ({ time: parseParis(v.heurepassage), destination: v.direction, realtime: v.type === "E" }))
        .filter((v) => v.time && v.time - now > -60_000)
        .sort((a, b) => a.time - b.time)
        .slice(0, cfg.bus.count);

      window.DASH_BUS = visits.map((v) => ({ time: v.time, dest: v.destination, live: v.realtime }));
      if (!visits.length) {
        $("bus-next").innerHTML = `<span class="muted">Aucun passage annoncé</span>`;
        return;
      }
      $("bus-stop-label").textContent = `${cfg.bus.stopName} → ${visits[0].destination}`;
      $("bus-next").innerHTML = visits.map((v) => {
        const min = Math.round((v.time - now) / 60000);
        return `<span class="eta ${v.realtime ? "live" : ""}">${min <= 0 ? "Proche" : min + "<small> min</small>"}</span>`;
      }).join("");
    } catch (e) {
      $("bus-next").innerHTML = `<span class="muted small">${escapeHtml(e instanceof NeedsSetup ? "Réglages TCL à faire (page Trafic ⚙)" : e.message)}</span>`;
    }
  }

  function setupMessage(e) {
    if (e instanceof NeedsSetup) {
      return `<div class="setup">Pour afficher le trafic TCL, renseigne ton compte data.grandlyon.com avec le bouton ⚙.</div>`;
    }
    return `<div class="setup">TCL indisponible : ${escapeHtml(e.message)}</div>`;
  }

  // ---------- Réglages ----------
  const dlg = $("settings");
  const form = $("settings-form");
  $("open-settings").addEventListener("click", () => {
    form.glUser.value = LS.get("glUser");
    form.glPass.value = LS.get("glPass");
    form.stopRefs.value = LS.get("stopRefs");
    dlg.showModal();
  });
  dlg.addEventListener("close", () => {
    if (dlg.returnValue !== "save") return;
    LS.set("glUser", form.glUser.value.trim());
    LS.set("glPass", form.glPass.value);
    LS.set("stopRefs", form.stopRefs.value.trim());
        refreshAll();
  });

  // ---------- Boucle ----------
  function refreshAll() { refreshAlerts(); refreshBus(); }
  refreshAll();
  setInterval(refreshAlerts, cfg.alertsRefreshMinutes * 60 * 1000);
  setInterval(refreshBus, cfg.busRefreshSeconds * 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshAll();
  });
})();

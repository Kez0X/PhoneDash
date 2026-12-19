// ============================================================
// TCL : état des lignes + prochains passages du bus (SIRI Lite)
// Données : data.grandlyon.com (compte gratuit, accès TCL requis)
// Les identifiants sont stockés dans localStorage, sur l'appareil.
// ============================================================
(() => {
  const cfg = window.DASH_CONFIG.tcl;
  const $ = (id) => document.getElementById(id);
  const LS = {
    get: (k) => localStorage.getItem("dash." + k) || "",
    set: (k, v) => localStorage.setItem("dash." + k, v),
  };

  // ---------- Petits utilitaires SIRI ----------
  // Les textes SIRI Lite sont soit "x", soit {value:"x"}, soit [{value:"x"}]
  const txt = (x) => {
    if (x == null) return "";
    if (typeof x === "string") return x;
    if (Array.isArray(x)) return x.map(txt).filter(Boolean).join(" ");
    if (typeof x === "object" && "value" in x) return String(x.value);
    return "";
  };
  const arr = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

  // Récupère toutes les chaînes d'un objet (pour trouver les lignes concernées)
  function collectStrings(obj, out = []) {
    if (obj == null) return out;
    if (typeof obj === "string") out.push(obj);
    else if (Array.isArray(obj)) obj.forEach((o) => collectStrings(o, out));
    else if (typeof obj === "object") Object.values(obj).forEach((o) => collectStrings(o, out));
    return out;
  }

  // "B" doit matcher "SYTRAL:Line::B:" mais pas "BUS" ; "T1" pas "T10"
  const lineRegex = (id) => new RegExp(`(^|[^A-Za-z0-9])${id}([^A-Za-z0-9]|$)`, "i");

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

  async function api(path, params = {}, base = cfg.baseUrl) {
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
  // Trouve les codes de l'arrêt (détection auto par le nom, mise en cache)
  async function getStopRefs() {
    const manual = LS.get("stopRefs");
    if (manual) return manual.split(",").map((s) => s.trim()).filter(Boolean);
    const cached = LS.get("autoStopRefs");
    if (cached) return JSON.parse(cached);

    const json = await api("stop-points-discovery.json");
    const points = arr(json?.Siri?.StopPointsDelivery?.AnnotatedStopPointRef ?? json?.StopPointsDelivery?.AnnotatedStopPointRef);
    const refs = points
      .filter((p) => cfg.bus.stopName.test(txt(p.StopName)))
      .filter((p) => {
        const lines = collectStrings(p.Lines);
        return !lines.length || lines.some((s) => lineRegex(cfg.bus.line).test(s));
      })
      .map((p) => txt(p.StopPointRef));
    if (refs.length) LS.set("autoStopRefs", JSON.stringify(refs));
    return refs;
  }

  function parseVisits(json) {
    const deliveries = arr(json?.Siri?.ServiceDelivery?.StopMonitoringDelivery);
    return deliveries
      .flatMap((d) => arr(d.MonitoredStopVisit))
      .map((v) => {
        const j = v.MonitoredVehicleJourney || {};
        const call = j.MonitoredCall || {};
        const time = call.ExpectedDepartureTime || call.ExpectedArrivalTime || call.AimedDepartureTime || call.AimedArrivalTime;
        return {
          line: txt(j.LineRef) + " " + txt(j.PublishedLineName),
          destination: txt(j.DestinationName) || txt(j.DirectionName),
          time: time ? new Date(time) : null,
          realtime: Boolean(call.ExpectedDepartureTime || call.ExpectedArrivalTime),
        };
      })
      .filter((v) => v.time && lineRegex(cfg.bus.line).test(v.line))
      .filter((v) => !cfg.bus.excludeDestination.test(v.destination))
      .sort((a, b) => a.time - b.time);
  }

  async function refreshBus() {
    try {
      const refs = await getStopRefs();
      if (!refs.length) throw new Error("Arrêt Mont-Louis introuvable : renseigne son code dans les réglages");
      const results = await Promise.all(refs.map((ref) => api("stop-monitoring.json", { MonitoringRef: ref })));
      const now = Date.now();
      const visits = results.flatMap(parseVisits).filter((v) => v.time - now > -60_000).slice(0, cfg.bus.count);

      if (!visits.length) {
        $("bus-next").innerHTML = `<span class="muted">Aucun passage annoncé</span>`;
        return;
      }
      $("bus-stop-label").textContent = `Mont-Louis → ${visits[0].destination || "Perrache"}`;
      $("bus-next").innerHTML = visits.map((v) => {
        const min = Math.max(0, Math.round((v.time - now) / 60000));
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
    localStorage.removeItem("dash.autoStopRefs");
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

// ============================================================
// Sport : séances Pingo de la semaine (fonction dash_pingo, clé du foyer)
// ============================================================
(() => {
  const R = window.Repas;
  const $ = (id) => document.getElementById(id);
  if (!R) return;
  const URL = "https://gcbmaihnulhvhtfyfvfr.supabase.co/rest/v1/rpc/dash_pingo";
  const dayFmt = new Intl.DateTimeFormat("fr-FR", { weekday: "short" });
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  async function refresh() {
    const key = R.getKey();
    if (!key) { $("sport-body").innerHTML = `<span class="small">Clé du foyer manquante</span>`; return; }
    try {
      const anon = R.anonKey;
      const res = await fetch(URL, {
        method: "POST",
        headers: { apikey: anon, Authorization: `Bearer ${anon}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_key: key, p_week: R.weekStart() }),
      });
      if (!res.ok) throw new Error(`Erreur ${res.status}`);
      render(await res.json());
    } catch (e) {
      $("sport-body").innerHTML = `<span class="small">${esc(e.message)}</span>`;
    }
  }

  function render(d) {
    const target = d.program?.per_week || null;
    const n = d.done.length;
    const max = Math.max(1, ...d.weeks.map((w) => w.count), target || 0);
    const bars = d.weeks.map((w, i) => `<div class="bar ${i === d.weeks.length - 1 ? "now" : ""}" style="height:${Math.max(4, (w.count / max) * 100)}%" title="${w.count}"></div>`).join("");
    $("sport-body").innerHTML = `
      <div class="sport-count"><strong>${n}</strong>${target ? `<span class="muted"> / ${target}</span>` : ""} <span class="muted small">séance${n > 1 ? "s" : ""} cette semaine</span></div>
      <div class="sport-list">${d.done.map((w) => `<div class="small"><span class="muted">${dayFmt.format(new Date(w.day + "T12:00:00"))}</span> ${esc(w.title)} · ${w.minutes || "?"} min${w.volume ? ` · ${Number(w.volume).toLocaleString("fr-FR")} kg` : ""}</div>`).join("")}</div>
      ${d.program?.next ? `<div class="small sport-next">Prochaine : <b>${esc(d.program.next.name)}</b>${d.program.next.minutes ? ` · ${d.program.next.minutes} min` : ""}</div>` : ""}
      <div class="bars" aria-label="Séances des 6 dernières semaines">${bars}</div>`;
  }

  refresh();
  setInterval(refresh, 10 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });
})();

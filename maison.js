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
    el.innerHTML = r.ok.slice(0, 4).map((b) => {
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
  function renderBox(r) {
    const el = $("box-body");
    if (r.error) { el.innerHTML = `<span class="small muted">${esc(r.error)}</span>`; return; }
    const b = r.ok;
    el.className = "box-stats";
    el.innerHTML = `
      <div class="box-state ${b.state === "up" ? "up" : "down"}">${b.state === "up" ? "Connecté" : "Hors ligne"} <span class="muted small">${b.media === "ftth" ? "fibre" : esc(b.media || "")}</span></div>
      <div class="box-devices"><strong>${b.devices}</strong> <span class="muted">appareils connectés</span></div>
      <div class="box-rates">
        <div><span class="muted small">↓ Descendant</span><b>${mbit(b.down)}</b> <span class="small muted">Mb/s</span></div>
        <div><span class="muted small">↑ Montant</span><b>${mbit(b.up)}</b> <span class="small muted">Mb/s</span></div>
      </div>`;
  }

  async function refreshAll() {
    try {
      const d = await call({});
      renderBirthdays(d.birthdays); renderTasks(d.tasks); renderBox(d.box);
    } catch (e) {
      for (const id of ["birthdays-body", "tasks-body", "box-body"]) $(id).innerHTML = `<span class="small muted">${esc(e.message)}</span>`;
    }
  }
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
  setInterval(refreshBox, 20 * 1000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshAll(); });
})();

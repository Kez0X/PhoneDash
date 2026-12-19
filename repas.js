// ============================================================
// Repas : plat du soir (accueil) + menu et courses (page Repas)
// Données : PrepMyMeal (même origine kez0x.github.io, même clé du foyer)
// ============================================================
(() => {
  const R = window.Repas;
  const $ = (id) => document.getElementById(id);
  if (!R) { $("today-meal").textContent = "PrepMyMeal indisponible"; return; }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const APP = "https://kez0x.github.io/PrepMyMeal/";
  let week, state;

  async function refresh() {
    week = R.weekStart();
    try {
      state = await R.api.state(week);
      render();
    } catch (e) {
      const msg = e instanceof R.KeyError
        ? `Ouvre une fois <b>PrepMyMeal</b> sur ce téléphone avec le lien du foyer.`
        : esc(e.message);
      $("today-meal").innerHTML = `<span class="small">${msg}</span>`;
      $("week-menu").innerHTML = `<div class="setup">${msg}</div>`;
    }
  }

  function render() {
    const { ing, rec } = R.index(state);
    const byDay = Object.fromEntries(state.plan.map((p) => [p.day, rec[p.slug]]));
    const t = R.todayIndex();

    // Accueil : ce soir
    const tonight = byDay[t];
    if (tonight) {
      const n = R.nutrition(tonight, ing);
      $("today-meal").innerHTML = `<div class="tm-name">${esc(tonight.name)}</div>
        <div class="muted small">${tonight.minutes ? tonight.minutes + " min · " : ""}${Math.round(n.kcal)} kcal · ${Math.round(n.protein)} g prot</div>
        ${byDay[t + 1] ? `<div class="muted small tm-next">Demain : ${esc(byDay[t + 1].name)}</div>` : ""}`;
    } else {
      $("today-meal").innerHTML = state.plan.length
        ? `<span class="muted">Soir libre 🍕</span>`
        : `<span class="muted small">Pas encore de menu cette semaine</span>`;
    }

    // Page Repas : menu
    $("week-menu").innerHTML = state.plan.length
      ? R.DAYS.map((d, i) => `<div class="wm-row ${i === t ? "today" : ""}"><span class="wm-day">${d.slice(0, 3)}</span><span>${byDay[i] ? esc(byDay[i].name) : '<span class="muted">libre</span>'}</span></div>`).join("")
      : `<div class="setup">Aucun menu pour cette semaine.<br>Choisis les plats dans PrepMyMeal.</div>`;

    // Page Repas : courses restantes (touchables pour cocher)
    const { groups } = R.shoppingList(state);
    const items = groups.filter((g) => g.aisle !== "Placard").flatMap((g) => g.items);
    const custom = state.custom.map((c) => ({ id: c.id, name: c.label, qty: "", checked: c.checked }));
    const all = [...items, ...custom];
    const left = all.filter((i) => !i.checked);
    $("shop-title").textContent = all.length ? `Courses · ${left.length} restant${left.length > 1 ? "s" : ""}` : "Courses";
    $("shop-list").innerHTML = all.length
      ? all.map((i) => `<li class="${i.checked ? "done" : ""}" ${i.key ? `data-key="${i.key}"` : `data-id="${i.id}"`}>
          <span class="box">${i.checked ? "✓" : ""}</span><span class="label">${esc(i.name)}</span><span class="qty">${i.qty}</span></li>`).join("")
      : `<li class="muted">La liste se remplit quand le menu est choisi.</li>`;
  }

  $("shop-list").addEventListener("click", async (ev) => {
    const li = ev.target.closest("li[data-key], li[data-id]");
    if (!li || !state) return;
    try {
      if (li.dataset.key) {
        const k = li.dataset.key;
        state.checks[k] = !state.checks[k];
        render();
        await R.api.check(week, k, state.checks[k]);
      } else {
        const c = state.custom.find((x) => x.id === li.dataset.id);
        c.checked = !c.checked;
        render();
        await R.api.setItem(c.id, c.checked);
      }
    } catch { refresh(); }
  });

  refresh();
  setInterval(refresh, 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });
})();

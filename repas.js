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
  let week, state, shopWeek, shop; // menu : semaine en cours ; courses : semaine prochaine

  async function refresh() {
    week = R.weekStart();
    try {
      shopWeek = R.weekStart(new Date(), 1);
      [state, shop] = await Promise.all([R.api.state(week), R.api.state(shopWeek)]);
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
    const { groups } = R.shoppingList(shop);
    const items = groups.filter((g) => g.aisle !== "Placard").flatMap((g) => g.items);
    const custom = shop.custom.map((c) => ({ id: c.id, name: c.label, qty: "", checked: c.checked }));
    const all = [...items, ...custom];
    const left = all.filter((i) => !i.checked);
    $("shop-title").textContent = all.length ? `Courses semaine prochaine · ${left.length} restant${left.length > 1 ? "s" : ""}` : "Courses semaine prochaine";
    $("shop-list").innerHTML = all.length
      ? all.map((i) => `<li class="${i.checked ? "done" : ""}" ${i.key ? `data-key="${i.key}"` : `data-id="${i.id}"`}>
          <span class="box">${i.checked ? "✓" : ""}</span><span class="label">${esc(i.name)}</span><span class="qty">${i.qty}</span></li>`).join("")
      : `<li class="muted">${shop.plan.length ? "Rien à acheter." : "Pas encore de menu pour la semaine prochaine : choisis les plats dans PrepMyMeal."}</li>`;
  }

  $("shop-list").addEventListener("click", async (ev) => {
    const li = ev.target.closest("li[data-key], li[data-id]");
    if (!li || !shop) return;
    try {
      if (li.dataset.key) {
        const k = li.dataset.key;
        shop.checks[k] = !shop.checks[k];
        render();
        await R.api.check(shopWeek, k, shop.checks[k]);
      } else {
        const c = shop.custom.find((x) => x.id === li.dataset.id);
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

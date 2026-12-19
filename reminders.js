// ============================================================
// Rappels de la maison (sous l'horloge)
// ============================================================
(() => {
  const RENT_DAY = 7;     // loyer le 7 du mois
  const NOTICE_DAYS = 4;  // prévenir 4 jours avant

  function render() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let rent = new Date(today.getFullYear(), today.getMonth(), RENT_DAY);
    if (rent < today) rent = new Date(today.getFullYear(), today.getMonth() + 1, RENT_DAY);
    const days = Math.round((rent - today) / 86400000);

    const items = [];
    if (days === 0) items.push({ icon: "🏠", text: "Loyer aujourd'hui", urgent: true });
    else if (days <= NOTICE_DAYS) items.push({ icon: "🏠", text: `Loyer dans ${days} jour${days > 1 ? "s" : ""}` });

    document.getElementById("reminders").innerHTML = items
      .map((r) => `<div class="reminder ${r.urgent ? "urgent" : ""}">${r.icon} ${r.text}</div>`).join("");
  }
  render();
  setInterval(render, 10 * 60 * 1000);
})();

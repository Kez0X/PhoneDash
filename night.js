// ============================================================
// Mode nuit : de 22 h à 7 h, écran noir avec l'heure en gris doux.
// Toucher l'écran réveille le tableau de bord pendant 2 minutes.
// ============================================================
(() => {
  const START = 22, END = 7, PEEK_MS = 2 * 60 * 1000;
  const el = document.getElementById("night");
  const t = document.getElementById("night-time");
  let peekUntil = 0;
  const force = /nuit/.test(location.hash); // aperçu : …/PhoneDash/#nuit
  const isNight = (d = new Date()) => force || d.getHours() >= START || d.getHours() < END;
  function tick() {
    const now = new Date();
    const on = isNight(now) && Date.now() > peekUntil;
    document.body.classList.toggle("night", on);
    t.textContent = now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }
  // Déplacer légèrement l'heure chaque minute pour ne pas marquer l'écran
  setInterval(() => {
    el.style.setProperty("--dx", `${Math.round(Math.random() * 40 - 20)}vw`);
    el.style.setProperty("--dy", `${Math.round(Math.random() * 30 - 15)}vh`);
  }, 60 * 1000);
  el.addEventListener("pointerdown", () => { peekUntil = Date.now() + PEEK_MS; tick(); });
  tick();
  setInterval(tick, 10 * 1000);
})();

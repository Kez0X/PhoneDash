// Minuteurs à la voix (« Alfred, minuteur 12 minutes pour les pâtes ») et rappels parlés avant les rendez-vous.
// Tout tourne sur le téléphone : pas de quota, pas de réseau.
(() => {
  const KEY = "alfred-timers", TOLD = "alfred-told";
  let timers = JSON.parse(localStorage.getItem(KEY) || "[]"); // { id, end, label }
  const save = () => localStorage.setItem(KEY, JSON.stringify(timers));

  // ---------- Compréhension de la durée ----------
  const NUM = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12,
    treize: 13, quatorze: 14, quinze: 15, seize: 16, "dix-sept": 17, "dix-huit": 18, "dix-neuf": 19, vingt: 20, "vingt-cinq": 25,
    trente: 30, quarante: 40, "quarante-cinq": 45, cinquante: 50, soixante: 60, "quatre-vingt-dix": 90 };
  function duration(t) {
    t = t.toLowerCase().replace(/(\d+)\s*h\s*(\d+)/, "$1 heures $2 minutes");
    let s = 0;
    if (/demi[- ]heure/.test(t)) s += 1800;
    if (/quart d'heure/.test(t)) s += /trois quarts/.test(t) ? 2700 : 900;
    for (const m of t.matchAll(/(\d+(?:[.,]\d+)?|[a-zé]+(?:-[a-zé]+)*)\s*(heures?|h|minutes?|min|mn|secondes?|sec|s)(?![a-zé])/g)) { // (?!…) : « minuteur » n'est pas « minute »
      const n = /\d/.test(m[1]) ? parseFloat(m[1].replace(",", ".")) : NUM[m[1]];
      if (!n) continue;
      s += n * (m[2][0] === "h" ? 3600 : m[2][0] === "m" ? 60 : 1);
    }
    if (/heures? et demie/.test(t)) s += 1800;
    if (/minutes? et demie/.test(t)) s += 30;
    const sec = t.match(/minutes? (?:et )?(\d+)(?=\s*(?:$|pour|[.!?,]))/); if (sec) s += +sec[1];      // « 2 minutes 30 »
    return Math.round(s);
  }
  const labelOf = (t) => (t.match(/\bpour (.+?)[.!?]*$/i)?.[1] || t.match(/rappelle[- ]moi dans .+? (?:de |d')(.+?)[.!?]*$/i)?.[1] || "").trim(); // « les pâtes », « sortir le linge »
  const cancelLabel = (t) => (t.match(/(?:minuteur|timer|chrono)s? (?:des |du |de la |de l'|pour (?:les |la |le |l')?)(.+?)[.!?]*$/i)?.[1] || "").trim();
  const human = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return [h && `${h} heure${h > 1 ? "s" : ""}`, m && `${m} minute${m > 1 ? "s" : ""}`, !h && m < 10 && sec && `${sec} seconde${sec > 1 ? "s" : ""}`].filter(Boolean).join(" ");
  };

  // ---------- Commandes vocales (appelé par Alfred avant Gemini) ----------
  window.alfredLocal = (q) => {
    const t = q.toLowerCase();
    const about = /minuteur|timer|chrono|compte à rebours|rappelle[- ]moi dans|sonne dans|préviens[- ]moi dans/.test(t)
      || (timers.length && /combien de temps (il )?reste|il reste combien/.test(t));
    if (!about) return null;
    if (/annule|arrête|arrete|stoppe|supprime|enlève|coupe/.test(t)) {
      if (!timers.length) return "Il n'y a aucun minuteur en cours.";
      const lab = cancelLabel(t);
      const keep = lab ? timers.filter((x) => !x.label.toLowerCase().includes(lab.toLowerCase())) : [];
      const n = timers.length - keep.length;
      timers = keep; save(); render();
      return n > 1 ? "Les minuteurs sont annulés." : "Minuteur annulé.";
    }
    if (/combien|reste|où en est|ou en est/.test(t) && !duration(t)) {
      if (!timers.length) return "Il n'y a aucun minuteur en cours.";
      return timers.map((x) => `Il reste ${human(Math.max(1, Math.round((x.end - Date.now()) / 1000)))}${x.label ? " pour " + x.label : ""}.`).join(" ");
    }
    const s = duration(t);
    if (!s) return "Pour combien de temps, le minuteur ?";
    const x = { id: Date.now(), end: Date.now() + s * 1000, label: labelOf(t) };
    timers.push(x); save(); render();
    return `C'est parti pour ${human(s)}${x.label ? " pour " + x.label : ""}.`;
  };
  window.timersActive = () => timers.length > 0 || ringing;
  // Actions demandées par Gemini (action_telephone)
  window.alfredTimerAt = (end, label, alarm) => {
    if (!(end > Date.now())) return "Cette heure est déjà passée.";
    timers.push({ id: Date.now(), end, label: label || "", alarm: !!alarm }); save(); render();
    const d = new Date(end), hm = `${d.getHours()} h ${String(d.getMinutes()).padStart(2, "0")}`;
    return alarm ? `C'est noté, je sonne à ${hm}${label ? " pour " + label : ""}.` : `C'est parti pour ${human(Math.round((end - Date.now()) / 1000))}${label ? " pour " + label : ""}.`;
  };
  window.alfredTimersClear = () => { const n = timers.length; timers = []; save(); render(); return n ? "Les minuteurs sont annulés." : "Il n'y avait aucun minuteur."; };
  window.alfredTimersText = () => timers.map((x) => { const d = new Date(x.end); return `${x.alarm ? "alarme" : "minuteur"}${x.label ? " « " + x.label + " »" : ""} à ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; }).join(", ");

  // ---------- Affichage ----------
  const box = document.createElement("div");
  box.id = "timers";
  document.body.appendChild(box);
  const fmt = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };
  function render() {
    box.innerHTML = timers.map((x) => {
      const left = Math.max(0, Math.round((x.end - Date.now()) / 1000));
      return `<div class="tm${left === 0 ? " done" : ""}"><span class="tm-i">⏱</span>${x.label ? `<span class="tm-l">${x.label.replace(/[<>&]/g, "")}</span>` : ""}<b>${fmt(left)}</b></div>`;
    }).join("");
    document.body.classList.toggle("has-timers", timers.length > 0);
  }

  // ---------- Sonnerie ----------
  let ringing = null;
  function ring(x) {
    stopAlarm();
    if (!window.lukaHome?.()) { (window.__silentLog ??= []).push(`${new Date().toLocaleTimeString()} sonnerie ignorée (Luka absent) : ${x.label || "minuteur"}`); timers = timers.filter((y) => y !== x); save(); render(); return; }
    const ac = new AudioContext();
    const beep = () => {
      for (const d of [0, 0.25, 0.5]) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = 880; o.type = "square";
        g.gain.setValueAtTime(0.0001, ac.currentTime + d); g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + d + 0.18);
        o.connect(g).connect(ac.destination); o.start(ac.currentTime + d); o.stop(ac.currentTime + d + 0.2);
      }
    };
    beep();
    ringing = { ac, iv: setInterval(beep, 1500), stop: setTimeout(stopAlarm, 10 * 1000) }; // petite sonnerie : 10 s max
    document.body.classList.add("timer-ring");
    setTimeout(() => { if (ringing) window.alfredAnnounce?.(x.alarm ? `C'est l'heure${x.label ? " : " + x.label : ""} !` : `Le minuteur${x.label ? " pour " + x.label : ""} est terminé.`); }, 3000);
  }
  function stopAlarm() {
    if (!ringing) return false;
    clearInterval(ringing.iv); clearTimeout(ringing.stop); ringing.ac.close().catch(() => {});
    ringing = null;
    document.body.classList.remove("timer-ring");
    timers = timers.filter((x) => x.end > Date.now()); save(); render();
    return true;
  }
  window.stopAlarm = stopAlarm;
  window.alarmRinging = () => !!ringing;
  addEventListener("pointerdown", () => stopAlarm(), { capture: true });

  setInterval(() => {
    if (!timers.length) return;
    render();
    for (const x of timers) if (x.end <= Date.now() && !x.rang) { x.rang = true; save(); ring(x); }
  }, 1000);
  render();

  // ---------- Rappels parlés 30 min avant un rendez-vous ----------
  const told = JSON.parse(localStorage.getItem(TOLD) || "[]");
  setInterval(() => {
    const h = new Date().getHours();
    if (h >= 22 || h < 7) return;                         // jamais la nuit
    if (localStorage.getItem("alfred-rdv-reminders") !== "on") return; // règle de Luka : Alfred ne parle que si on le lui a demandé
    if (!window.lukaHome?.()) return;                     // jamais quand Luka n'est pas là
    for (const e of window.DASH_EVENTS || []) {
      if (e.allDay || e.birthday) continue;
      const mins = (new Date(e.start) - Date.now()) / 60000;
      const id = e.start + "|" + e.title;
      if (mins > 25 && mins <= 30 && !told.includes(id)) {
        told.push(id); localStorage.setItem(TOLD, JSON.stringify(told.slice(-50)));
        window.alfredAnnounce?.(`Petit rappel : ${e.title}, dans ${Math.round(mins)} minutes.`);
      }
    }
  }, 30 * 1000);
})();

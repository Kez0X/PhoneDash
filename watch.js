// Surveillance de la maison, à partir des appareils connectés à la Freebox (relevés toutes les 20 s).
// - Journal des arrivées et départs de Luka et Alexandrine (Alfred peut dire « Alexandrine est rentrée à 12 h 41 »).
// - Prévient Luka sur son téléphone (appli ntfy, canal secret) :
//   · quand quelqu'un rentre alors que Luka n'est pas là ;
//   · quand la maison est vide : tout appareil qui se connecte (sauf télés, box…) ;
//   · à tout moment : un appareil jamais vu sur le réseau.
// Le canal ntfy est rangé dans localStorage « ntfy-topic » (rien n'est envoyé tant qu'il n'existe pas).
(() => {
  const PRESENCE = (window.DASH_CONFIG?.presenceDevices || []).map((n) => n.toLowerCase());
  const SHORT = { "téléphone portable luka": "Luka", "iphone alexandrine": "Alexandrine" };
  const who = (name) => SHORT[name.toLowerCase()] || name;
  const QUIET = /fire ?tv|chromecast|t[ée]l[ée]|\btv\b|freebox|r[ée]p[ée]teur|player|imprimante|printer|thinkpad/i; // appareils qui vont et viennent seuls
  const ARRIVE_AFTER = 20 * 60000; // absent au moins 20 min avant de compter un retour (les téléphones coupent le Wi-Fi en veille)
  const LEAVE_AFTER = 10 * 60000;  // parti si absent depuis 10 min
  const ls = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const put = (k, v) => localStorage.setItem(k, JSON.stringify(v));

  let known = ls("watch-known", null);        // ids déjà vus un jour
  const seen = ls("watch-seen", {});          // id → { name, last: dernier relevé présent, here: bool }
  let log = ls("watch-log", []);              // { t, who, ev: "arrive" | "part" | "nouveau" | "connecte" }
  let manual = ls("watch-manual", false);     // surveillance demandée à la voix

  const hm = (t) => { const d = new Date(t); return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, "0")}`; };
  function note(ev, name) { log.push({ t: Date.now(), who: name, ev }); log = log.slice(-80); put("watch-log", log); }
  async function notify(title, msg, high) {
    const topic = localStorage.getItem("ntfy-topic");
    (window.__watchLog ??= []).push(`${new Date().toLocaleTimeString()} ${title} — ${msg}${topic ? "" : " (pas de canal ntfy)"}`);
    if (!topic) return;
    try {
      const R = window.Repas;
      const d = await fetch("https://gcbmaihnulhvhtfyfvfr.supabase.co/functions/v1/dash", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${R.anonKey}`, apikey: R.anonKey },
        body: JSON.stringify({ key: R.getKey(), action: "notify", topic, title, msg, tags: high ? "rotating_light" : "house", priority: high ? "high" : "default" }),
      }).then((r) => r.json());
      return d;
    } catch (e) { return { error: String(e) }; }
  }

  window.addEventListener("dash:network", (e) => {
    const list = e.detail || [], now = Date.now();
    const present = new Set();
    const firstRun = !known;
    known ??= [];
    const people = (window.DASH_HOME || []).map(who); // présence lissée (30 min) : un téléphone en veille ne vide pas la maison
    const lukaHome = people.includes("Luka");
    const empty = !people.length;
    const armed = manual || empty;

    for (const d of list) {
      const id = d.id || d.name; present.add(id);
      const s = seen[id];
      const isPerson = PRESENCE.includes(d.name.toLowerCase());
      if (!known.includes(id) && known.includes(d.name)) known.push(id); // ancien relevé par nom → même appareil
      if (!known.includes(id)) {
        known.push(id);
        if (!firstRun && !isPerson) { note("nouveau", d.name); notify("Nouvel appareil sur le Wi-Fi", `${d.name}${d.guest ? " (réseau invité)" : ""}, jamais vu jusqu'ici, à ${hm(now)}.`, true); }
      } else if (s && !s.here && now - s.last > ARRIVE_AFTER) {
        if (isPerson) {
          note("arrive", who(d.name));
          if (!lukaHome || manual) notify(`${who(d.name)} est rentré${who(d.name) === "Alexandrine" ? "e" : ""}`, `${who(d.name)} vient d'arriver à la maison (${hm(now)}).`);
        } else if (armed && !QUIET.test(d.name)) {
          // on attend 5 min : si l'un de nous rentre entre-temps (téléphone qui se reconnecte après l'ordi), pas d'alerte
          const name = d.name, t0 = now;
          setTimeout(() => {
            if ((window.DASH_HOME || []).length && !manual) return;
            note("connecte", name); notify("Un appareil s'est connecté", `${name} s'est connecté alors que personne n'est à la maison (${hm(t0)}).`, true);
          }, 5 * 60000);
        }
      }
      seen[id] = { name: d.name, last: now, here: true };
    }
    for (const [id, s] of Object.entries(seen)) {
      if (present.has(id) || !s.here) continue;
      if (now - s.last > LEAVE_AFTER) { s.here = false; if (PRESENCE.includes(s.name.toLowerCase())) note("part", who(s.name)); }
    }
    for (const [id, s] of Object.entries(seen)) if (now - s.last > 30 * 864e5) delete seen[id]; // on oublie après 30 jours
    put("watch-known", known.slice(-500)); put("watch-seen", seen);
    window.DASH_WATCH = { armed, manual, empty };
  });

  // ---------- Pour Alfred ----------
  window.watchContext = () => {
    const today = new Date().toDateString();
    const ev = log.filter((x) => new Date(x.t).toDateString() === today && (x.ev === "arrive" || x.ev === "part"));
    const txt = ev.map((x) => `${x.who} ${x.ev === "arrive" ? "est arrivé(e)" : "est parti(e)"} à ${hm(x.t)}`).join(", ");
    const w = window.DASH_WATCH;
    return [txt ? `Allées et venues aujourd'hui (d'après le Wi-Fi) : ${txt}.` : "",
      w ? `Surveillance de la maison : ${w.armed ? "active" + (w.manual ? " (demandée)" : " (maison vide)") : "en veille (quelqu'un est là)"}${localStorage.getItem("ntfy-topic") ? "" : ", mais les notifications ne sont pas encore reliées au téléphone de Luka"}.` : ""].filter(Boolean).join(" ");
  };
  window.watchLocal = (q) => {
    const t = q.toLowerCase();
    if (!/surveill|garde la maison|monte la garde/.test(t)) return null;
    if (/arr[eê]te|stop|coupe|d[ée]sactive|plus besoin|enl[eè]ve/.test(t)) { manual = false; put("watch-manual", false); return "D'accord, j'arrête de surveiller. Je reprendrai tout seul quand la maison sera vide."; }
    if (/est-ce que|tu surveilles|c'est activ|en cours/.test(t) && !/surveille la|surveiller la/.test(t)) return null; // une question : Gemini répond avec le contexte
    manual = true; put("watch-manual", true);
    return localStorage.getItem("ntfy-topic") ? "Compris, je surveille la maison et je te préviens sur ton téléphone si quelqu'un arrive." : "Je surveille, mais je ne peux pas encore te prévenir : il faut relier l'appli ntfy de ton téléphone.";
  };
  window.watchTest = () => notify("Test PhoneDash", "Les notifications de la maison arrivent bien sur ton téléphone.");
})();

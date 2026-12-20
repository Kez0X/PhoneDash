// Radios sans publicité, à la voix : FIP (et ses thématiques), France Musique, Radio Paradise.
// Volume selon l'heure (plus bas le soir), baisse automatique quand Alfred parle ou qu'un minuteur sonne.
(() => {
  const RF = (id) => `https://icecast.radiofrance.fr/${id}-hifi.aac`;
  const RP = (id) => `https://stream.radioparadise.com/${id}-320`;
  // meta : id Radio France (livemeta) ou canal Radio Paradise
  // L'ordre compte : les demandes précises (« Radio Paradise rock ») avant les générales (« rock »)
  const STATIONS = [
    { key: "rprock", name: "Radio Paradise Rock", url: RP("rock"), rp: 2, re: /paradise rock/ },
    { key: "rpglobal", name: "Radio Paradise Global", url: RP("global"), rp: 3, re: /paradise global/ },
    { key: "rpmellow", name: "Radio Paradise Mellow", url: RP("mellow"), rp: 1, re: /calme|d[ée]tente|doux|douce|chill|tranquille|bosser|travailler|concentr|lire|lecture|mellow/ },
    { key: "rpmain", name: "Radio Paradise", url: "https://stream.radioparadise.com/aac-320", rp: 0, re: /paradise/ },
    { key: "fipjazz", name: "FIP Jazz", url: RF("fipjazz"), rf: 65, re: /jazz|swing|blues/ },
    { key: "fiprock", name: "FIP Rock", url: RF("fiprock"), rf: 64, re: /\brock\b/ },
    { key: "fipgroove", name: "FIP Groove", url: RF("fipgroove"), rf: 66, re: /groove|funk|soul|disco/ },
    { key: "fipelectro", name: "FIP Electro", url: RF("fipelectro"), rf: 74, re: /[ée]lectro|techno|house/ },
    { key: "fipreggae", name: "FIP Reggae", url: RF("fipreggae"), rf: 71, re: /reggae|dub/ },
    { key: "fipworld", name: "FIP Monde", url: RF("fipworld"), rf: 69, re: /monde|world|africain|latin/ },
    { key: "fippop", name: "FIP Pop", url: RF("fippop"), rf: 78, re: /\bpop\b/ },
    { key: "fipnouveautes", name: "FIP Nouveautés", url: RF("fipnouveautes"), rf: 70, re: /nouveaut|nouvelles? (chansons|musiques)|r[ée]cent/ },
    { key: "fiphiphop", name: "FIP Hip-Hop", url: RF("fiphiphop"), rf: 95, re: /hip[- ]?hop|\brap\b/ },
    { key: "fipmetal", name: "FIP Metal", url: RF("fipmetal"), rf: 77, re: /m[ée]tal/ },
    { key: "francemusique", name: "France Musique", url: RF("francemusique"), rf: 5, re: /classique|france musique|piano|orchestre/ },
    { key: "fip", name: "FIP", url: RF("fip"), rf: 7, re: /\bfip\b/ },
  ];

  // ---------- Volume selon l'heure ----------
  // Le réglage « plus fort / moins fort » s'ajoute à ce niveau de base pour la session d'écoute.
  function baseVolume(h = new Date().getHours()) {
    if (h >= 7 && h < 9) return 0.45;   // réveil en douceur
    if (h >= 9 && h < 19) return 0.65;  // journée (pas trop fort : le micro est juste à côté)
    if (h >= 19 && h < 21) return 0.55; // soirée
    if (h >= 21 && h < 23) return 0.35; // fin de soirée
    return 0.2;                         // nuit
  }
  let offset = 0;
  const audio = new Audio();
  audio.preload = "none";
  let current = null, meta = "", metaTimer = null;
  const ducked = () => document.body.classList.contains("claude-on") || document.body.classList.contains("timer-ring");
  function applyVolume() {
    const v = Math.min(1, Math.max(0.05, baseVolume() + offset));
    // Alfred réveillé : la radio est coupée net (pas juste baissée), sinon elle brouille l'enregistrement de la voix ;
    // le flux continue en silence, la musique revient instantanément quand il se rendort
    audio.volume = v; audio.muted = ducked();
  }
  new MutationObserver(applyVolume).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  setInterval(applyVolume, 60 * 1000); // suit l'heure qui tourne

  // ---------- Bulle « ♪ » ----------
  const bub = document.createElement("div");
  bub.id = "radio";
  bub.addEventListener("pointerdown", (e) => { e.stopPropagation(); stop(); });
  document.body.appendChild(bub);
  function render() {
    bub.innerHTML = current ? `<span class="r-n">♪ ${current.name}</span>${meta ? `<span class="r-m">${meta.replace(/[<>&]/g, "")}</span>` : ""}` : "";
    document.body.classList.toggle("has-radio", !!current);
  }

  // ---------- Titre en cours ----------
  async function fetchMeta() {
    if (!current) return;
    try {
      if (current.rf != null) {
        const d = await fetch(`https://api.radiofrance.fr/livemeta/pull/${current.rf}`).then((r) => r.json());
        const now = Date.now() / 1000;
        const s = Object.values(d.steps || {}).find((x) => x.start <= now && now <= x.end && x.embedType === "song");
        meta = s ? `${s.authors || ""}${s.authors && s.title ? " — " : ""}${s.title || ""}` : "";
      } else {
        const d = await fetch(`https://api.radioparadise.com/api/now_playing?chan=${current.rp}`).then((r) => r.json());
        meta = d.artist ? `${d.artist} — ${d.title}` : "";
      }
    } catch { meta = ""; }
    render();
  }

  // ---------- Lecture ----------
  async function play(st) {
    current = st; meta = ""; offset = 0;
    audio.src = st.url; applyVolume();
    render();
    clearInterval(metaTimer); fetchMeta(); metaTimer = setInterval(fetchMeta, 30 * 1000);
    window.alfredSyncMic?.();
    localStorage.setItem("radio-on", JSON.stringify({ key: st.key, t: Date.now() }));
    try { await audio.play(); return true; }
    catch (e) { console.warn("radio", e); return false; }
  }
  function stop() {
    if (!current) return false;
    audio.pause(); audio.removeAttribute("src"); audio.load();
    current = null; meta = ""; clearInterval(metaTimer); render();
    localStorage.removeItem("radio-on");
    window.alfredSyncMic?.();
    return true;
  }
  window.radioStop = stop;
  window.radioPlaying = () => !!current;
  window.radioState = () => ({ station: current?.name, paused: audio.paused, volume: +audio.volume.toFixed(2), base: baseVolume(), meta });
  audio.addEventListener("error", () => { if (current) { const st = current; setTimeout(() => current === st && play(st), 5000); } }); // coupure réseau : on relance

  // ---------- Commandes vocales (appelé par Alfred avant Gemini) ----------
  window.radioLocal = async (q) => {
    const t = q.toLowerCase();
    if (/(coupe|arr[eê]te|stoppe|stop|[ée]tein|enl[eè]ve).*(musique|radio|son\b|fip)|^(stop|arr[eê]te)[ .!]*$/.test(t)) {
      if (!current) return /musique|radio/.test(t) ? "Il n'y a pas de musique en cours." : null;
      stop(); return "OK, j'arrête la musique.";
    }
    if (current && !/parle|ta voix|tu parles/.test(t)) { // volume de la musique (la voix d'Alfred se règle dans claude.js)
      const set = (v) => { offset = Math.min(1, Math.max(0.05, v)) - baseVolume(); applyVolume(); return `Je mets la musique à ${Math.round((baseVolume() + offset) * 100)} %.`; };
      const now = baseVolume() + offset;
      const n = /volume|son|musique|radio|%|pour ?cent/.test(t) && t.match(/(\d{1,3})\s*(%|pour ?cent|sur 10)?/);
      if (n) return set(n[2] === "sur 10" || (!n[2] && +n[1] <= 10) ? +n[1] / 10 : +n[1] / 100);
      if (/(volume|son).*(normal|d'habitude|par d[ée]faut)|remets? (le )?(volume|son)/.test(t)) { offset = 0; applyVolume(); return "Volume normal."; }
      if (/à fond|au max/.test(t)) return set(1);
      if (/(volume|son).*(moiti[ée])|à moiti[ée]/.test(t)) return set(0.5);
      if (/au minimum|tout (bas|doucement)|tr[eè]s bas/.test(t)) return set(0.1);
      if (/plus fort|monte|augmente|on n'entend rien|j'entends pas/.test(t)) return set(now + (/beaucoup|bien plus/.test(t) ? 0.3 : /un peu|un poil|l[ée]g[eè]rement/.test(t) ? 0.08 : 0.15));
      if (/moins fort|baisse|diminue|trop fort/.test(t)) return set(now - (/beaucoup|bien moins/.test(t) ? 0.3 : /un peu|un poil|l[ée]g[eè]rement/.test(t) ? 0.08 : 0.15));
    }
    if (current && /(c'est quoi|quel est|qu'est-ce que c'est).*(morceau|chanson|titre|musique)|qui chante/.test(t)) {
      await fetchMeta();
      return meta ? `C'est ${meta.replace(" — ", ", avec ")}.`.replace(/^C'est (.+), avec (.+)\.$/, "C'est $2, de $1.") : "Je n'ai pas le titre pour l'instant.";
    }
    // régler le son alors que rien ne joue : on le dit, plutôt que de faire semblant
    if (!current && /(baisse|monte|r[eè]gle|augmente|diminue|mets?).{0,20}(\bson\b|volume)|(\bson\b|volume).{0,15}\d/.test(t) && !/parle|ta voix/.test(t))
      return "Il n'y a pas de musique en ce moment. Si c'est ma voix, dis-moi de parler plus fort ou moins fort.";
    const wantsMusic = /musique|radio|\bfip\b|paradise|france musique|mets (du|de la|un peu de)|joue|écouter|ecouter|ambiance/.test(t);
    if (!wantsMusic) return null;
    if (/^(qu'est-ce|c'est quoi|quelle|quel)/.test(t) && !/mets|joue|lance/.test(t)) return null; // une question sur la musique, pas un ordre
    const st = STATIONS.find((s) => s.re.test(t)) || STATIONS.find((s) => s.key === "fip");
    const ok = await play(st);
    return ok ? `Je mets ${st.name}.` : "Touche l'écran une fois, puis redemande-moi : le téléphone bloque le son tant qu'on ne l'a pas touché.";
  };

  // Reprise après un rechargement de la page (mise à jour, rechargement de 4 h…) : la radio repart,
  // sauf la nuit. Si le navigateur bloque le son sans geste, elle repart au premier toucher.
  try {
    const saved = JSON.parse(localStorage.getItem("radio-on") || "null"), h = new Date().getHours();
    const st = saved && STATIONS.find((x) => x.key === saved.key);
    if (st && h >= 7 && h < 23) {
      play(st).then((ok) => { if (!ok) addEventListener("pointerdown", () => { if (current === st && audio.paused) audio.play().catch(() => {}); }, { once: true, capture: true }); });
    } else localStorage.removeItem("radio-on");
  } catch {}
})();

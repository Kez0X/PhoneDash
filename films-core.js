// Nos films : cœur commun au tableau de bord (disque.js) et à l'appli des téléphones (films.html).
// Catalogue du disque branché sur la Freebox (« DD Alexandrine », dossiers Film et Film Luka), lu par le relais en
// LECTURE SEULE (aucune écriture, aucune suppression), gardé dans le téléphone (localStorage « disque-cat ») et relu une
// fois par jour pour ne pas réveiller le disque sans arrêt. Rangement : catégories → rayons (une collection par rayon),
// séries en une seule tuile avec leurs saisons/arcs, reprise de l'épisode suivant. Affiches : JustWatch via le relais.
// Lecture : « ici » (VLC du téléphone, partage Windows de la Freebox), PC portable (agent alfred-pc → mpv).
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const RELAY = "https://gcbmaihnulhvhtfyfvfr.supabase.co/functions/v1/dash";
  const ROOT = "/DD Alexandrine/";
  const post = (body) => {
    const R = window.Repas;
    return fetch(RELAY, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${R.anonKey}`, apikey: R.anonKey },
      body: JSON.stringify({ key: R.getKey(), ...body }),
    }).then((r) => r.json());
  };
  const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const cleanTitle = (f) => {
    let t = f.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[._]+/g, " ").replace(/\[[^\]]*\]|\{[^}]*\}/g, " ");
    t = t.replace(/\b(19[3-9]\d|20[0-4]\d)\b.*$/, (m, y, off) => (off > 2 ? "" : m));
    t = t.replace(/\b(1080p|720p|2160p|4k|x264|x265|h264|h265|hevc|bluray|brrip|bdrip|dvdrip|webrip|web dl|web|hdtv|hdrip|truefrench|french|vff|vfq|vf|vostfr|multi|subfrench|ac3|aac|dts|10bit)\b.*$/i, "");
    return t.replace(/\(\s*\)/g, "").replace(/\s+/g, " ").replace(/[\s-]+$/, "").trim() || f;
  };
  const EPI = /\bs\d{1,2}\s?e\d{1,3}\b|\b\d{1,2}x\d{2}\b|[ée]pisode|\bep\s?\d|\be\d{2,3}\b|^\d{1,3}\s*[-.]\s|\b(saison|season)\b/i;
  const SEASON_DIR = /^(saison|season|s)\s*\d+|^(saison|season)\b/i;

  // ---------- catalogue ----------
  function build(files) {
    const vids = files.filter((f) => !f.sous_titre).map((f) => ({ ...f, rel: f.path.slice(ROOT.length) }));
    const byDir = new Map();
    for (const v of vids) { const d = v.rel.slice(0, v.rel.lastIndexOf("/")); (byDir.get(d) ?? byDir.set(d, []).get(d)).push(v); }
    let coll0 = "";
    // titre lisible : « 1 », « chapitre 3 » → préfixé du nom du dossier ; « 1 Aladdin » → « Aladdin »
    const nice = (nom, folder) => {
      let t = cleanTitle(nom);
      if (/^\d{1,2}\s*[-.]?\s*\D{3,}/.test(t)) t = t.replace(/^\d{1,2}\s*[-.]?\s*/, "");
      t = t.replace(/\s*\($/, "");
      if (!/\s/.test(t) && /-/.test(t)) t = t.replace(/-/g, " ");
      if (!/[a-zà-ÿ]{3,}/i.test(t) || /^(chapitre|chap|film|partie|part|tome|volume|vol)\b/i.test(t)) {
        const f = /^films?$/i.test(folder) ? (ROW_NAME[coll0] ?? coll0) : (ROW_NAME[folder] ?? folder);
        t = `${f} ${t.replace(/^films?\s+(?=films?\b)/i, "")}`;
      }
      return t.charAt(0).toUpperCase() + t.slice(1);
    };
    const items = [], series = new Map();

    for (const [dir, L] of byDir) {
      const parts = dir.split("/");
      const coll = parts[0] === "Film" ? (parts[1] || "Divers") : parts[0];
      coll0 = coll;
      const epiCount = L.filter((v) => EPI.test(v.nom)).length;
      const episodic = L.length >= 30 || epiCount >= Math.max(2, L.length / 2) || SEASON_DIR.test(parts.at(-1)) || (parts.length > 3 && L.length >= 3);
      if (episodic && parts.length >= 2) {
        // la série = le dossier juste sous la collection (Film/Manga/Fairy Tail/12. Arc … → « Fairy Tail », arc = saison)
        let depth = parts[0] === "Film" ? Math.min(parts.length, 3) : Math.min(parts.length, 2);
        if (depth > 1 && SEASON_DIR.test(parts[depth - 1])) depth--; // Film/Lucifer/Saison 1 → « Lucifer »
        const sdir = parts.slice(0, depth).join("/");
        const name = parts[depth - 1] === "Film" ? coll : parts[depth - 1];
        const s = series.get(sdir) ?? { type: "serie", titre: name, coll, dir: sdir, eps: [], taille: 0, modif: 0 };
        const saison = parts.slice(depth).join(" · ");
        for (const v of L) { s.eps.push({ chemin: v.rel, nom: nice(v.nom, parts.at(-1)), saison }); s.taille += v.taille; s.modif = Math.max(s.modif, v.modif || 0); }
        series.set(sdir, s);
      } else {
        for (const v of L) items.push({ type: "film", titre: nice(v.nom, parts.at(-1)), coll, chemin: v.rel, taille: v.taille, modif: v.modif || 0 });
      }
    }
    const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
    for (const s of series.values()) { s.eps.sort((a, b) => collator.compare(a.chemin, b.chemin)); items.push(s); }
    items.sort((a, b) => collator.compare(a.titre, b.titre));
    return items;
  }

  // ---------- rangement : catégories → rayons (une collection par rayon, films dans l'ordre 1, 2, 3…) ----------
  const CATS = [
    ["Animés", ["Manga"]],
    ["Séries", ["Lucifer", "Teen Wolf", "La Casa de Papel", "Les Chroniques de Bridgerton", "Loki"]],
    ["Dessins animés", ["Disney", "Dessin animé", "Astérix", "Winx", "Alvin et les chipmunks", "Les Schtroumpfs", "Garfield", "Film barbie", "film totaly spies", "Descendants"]],
    ["Marvel", ["Marvel Avengers"]],
    ["Sagas", ["Harry Potter", "Les Animaux Fantastiques", "Twilight", "Le Monde de Narnia", "Divergente", "Mission Impossible", "Jumanji"]],
    ["Comédies", ["Dany Boon", "Film drôle", "Les Tuches", "Ducobu", "Tamara", "films bande à Fifi", "Aladin films", "Sketch"]],
    ["Comédies musicales", ["Comédies musicales", "Mamma Mia", "High School Musical"]],
    ["Les classiques de Maman", ["Maman"]],
    ["Films de Luka", ["Film Luka"]],
  ];
  const ROW_NAME = { "Dessin animé": "Dessins animés", "Film drôle": "Films drôles", "Film barbie": "Barbie", "film totaly spies": "Totally Spies", "films bande à Fifi": "La bande à Fifi", "Aladin films": "Aladin (Kev Adams)", "Marvel Avengers": "Marvel", "Maman": "Les classiques de Maman", "Film Luka": "Films de Luka", "Sketch": "Spectacles" };
  const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
  function organize(items) {
    const catOf = (c) => CATS.find(([, L]) => L.includes(c))?.[0] ?? "Autres films";
    const cats = new Map([...CATS.map(([n]) => [n, new Map()]), ["Autres films", new Map()]]);
    for (const it of items) {
      const cat = cats.get(catOf(it.coll));
      (cat.get(it.coll) ?? cat.set(it.coll, []).get(it.coll)).push(it);
    }
    const out = [];
    for (const [name, rows] of cats) {
      const R = [];
      for (const [coll, L] of rows) {
        // dans un rayon : les séries d'abord, puis les films dans l'ordre naturel (Aladdin 1, 2, 3)
        L.sort((a, b) => (a.type === b.type ? collator.compare(a.chemin ?? a.titre, b.chemin ?? b.titre) : a.type === "serie" ? -1 : 1));
        R.push({ titre: ROW_NAME[coll] ?? coll, items: L });
      }
      // les rayons d'un seul titre (ex. une série par dossier) sont réunis en un seul rayon
      const solo = R.filter((r) => r.items.length === 1);
      if (solo.length > 1) { for (const r of solo) R.splice(R.indexOf(r), 1); R.push({ titre: name, items: solo.flatMap((r) => r.items).sort((a, b) => collator.compare(a.titre, b.titre)) }); }
      R.sort((a, b) => b.items.length - a.items.length || collator.compare(a.titre, b.titre));
      if (R.length) out.push({ titre: name, rayons: R });
    }
    return out;
  }

  // ---------- catalogue (lu une fois par jour) ----------
  let cat = null;
  try { cat = JSON.parse(localStorage.getItem("disque-cat") || "null"); } catch {}
  if (cat && cat.v !== 2) cat.t = 0; // ancien catalogue (sans dates d'ajout) : relu au prochain passage
  async function scan() {
    const res = []; // l'un après l'autre : la Freebox n'aime pas les requêtes en parallèle
    for (const d of ["Film", "Film Luka"]) res.push(await post({ action: "disque", path: ROOT + d, scan: true }));
    const err = res.find((r) => r.error);
    if (err) throw new Error(err.error);
    cat = { v: 2, t: Date.now(), items: build(res.flatMap((r) => r.ok.fichiers)) };
    try { localStorage.setItem("disque-cat", JSON.stringify(cat)); } catch { /* trop gros : gardé en mémoire */ }
    window.DASH_DISQUE = cat.items;
    return cat;
  }
  window.DASH_DISQUE = cat?.items ?? [];

  // ---------- affiches (JustWatch, une fois par titre, seulement si le titre correspond) ----------
  if (localStorage.getItem("disque-posters-v") !== "3") { localStorage.removeItem("disque-posters"); localStorage.setItem("disque-posters-v", "3"); }
  const posters = JSON.parse(localStorage.getItem("disque-posters") || "{}");
  const miss = JSON.parse(localStorage.getItem("disque-posters-miss") || "{}"); // titre → date du « pas trouvé »
  for (const t in posters) if (!posters[t] && !(Date.now() - (miss[t] || 0) < 7 * 864e5)) delete posters[t];
  const errs = (window.__posterErr = []);
  const queue = []; let active = 0;
  const words = (x) => norm(x).split(" ").filter((w) => w.length > 2 && !/^(les|des|une|the|and|film)$/.test(w));
  function setPoster(titre) {
    document.querySelectorAll(`img[data-poster="${CSS.escape(titre)}"]`).forEach((i) => { if (posters[titre]) i.src = posters[titre]; });
  }
  function pump() {
    while (active < 2 && queue.length) {
      const titre = queue.shift();
      if (titre in posters) { setPoster(titre); continue; }
      active++;
      post({ action: "cine", q: titre }).then((d) => {
        if (d.error || !Array.isArray(d.ok)) { errs.push(titre + " : " + (d.error || "réponse vide")); return; } // pas retenu : on réessaiera
        const want = words(titre);
        const sim = (f) => { const got = new Set(words(f.titre)); const hit = want.filter((w) => got.has(w)).length; return want.length ? hit / Math.max(want.length, got.size) : 0; };
        const L = (Array.isArray(d.ok) ? d.ok : d.ok?.films ?? []).filter((f) => f.affiche).map((f) => [sim(f), f]).sort((a, b) => b[0] - a[0]);
        posters[titre] = L[0] && L[0][0] >= 0.5 ? L[0][1].affiche : "";
        if (!posters[titre]) { miss[titre] = Date.now(); localStorage.setItem("disque-posters-miss", JSON.stringify(miss)); }
        localStorage.setItem("disque-posters", JSON.stringify(posters));
        setPoster(titre);
      }).catch((e) => errs.push(titre + " : " + e.message)).finally(() => { active--; setTimeout(pump, 300); });
    }
  }
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    const t = e.target.dataset.poster;
    if (t in posters) { if (posters[t]) e.target.src = posters[t]; } else { queue.push(t); pump(); }
  }), { rootMargin: "300px" });

  // ---------- reprise des séries ----------
  let watched = JSON.parse(localStorage.getItem("disque-vus") || "{}"); // dossier de la série → { chemin, t }
  for (const k in watched) if (typeof watched[k] === "string") watched[k] = { chemin: watched[k], t: 0 };
  const saveWatched = () => localStorage.setItem("disque-vus", JSON.stringify(watched));
  // reprise PARTAGÉE entre tous les appareils du foyer (base Supabase, fonctions dash_vus_*), le local sert de secours
  const rpcVus = (fn, args) => window.Repas?.getKey() ? fetch(`https://gcbmaihnulhvhtfyfvfr.supabase.co/rest/v1/rpc/${fn}`, {
    method: "POST", headers: { apikey: window.Repas.anonKey, Authorization: `Bearer ${window.Repas.anonKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_key: window.Repas.getKey(), ...args }) }).then((r) => (r.ok ? r.text().then((t) => (t ? JSON.parse(t) : null)) : null)).catch(() => null) : Promise.resolve(null);
  function markWatched(dir, chemin, t = Date.now()) {
    if ((watched[dir]?.t || 0) > t) return false;
    watched[dir] = { chemin, t }; saveWatched();
    rpcVus("dash_vus_set", { p_dir: dir, p_chemin: chemin, p_t: t });
    return true;
  }
  async function syncWatched() {
    const remote = await rpcVus("dash_vus_get", {});
    if (!remote || typeof remote !== "object") return false;
    let changed = false;
    for (const [dir, w] of Object.entries(remote)) if ((watched[dir]?.t || 0) < w.t) { watched[dir] = { chemin: w.chemin, t: w.t }; changed = true; }
    for (const [dir, w] of Object.entries(watched)) if (!remote[dir] || remote[dir].t < w.t) rpcVus("dash_vus_set", { p_dir: dir, p_chemin: w.chemin, p_t: w.t || Date.now() });
    if (changed) saveWatched();
    return changed;
  }
  function nextEp(s) {
    const w = watched[s.dir], i = s.eps.findIndex((e) => e.chemin === w?.chemin);
    // lancé il y a moins de 20 min : on n'a sans doute pas fini (essai, coupure) → on reprend le même épisode
    if (i >= 0 && Date.now() - (w.t || 0) < 20 * 60 * 1000) return s.eps[i];
    return s.eps[i >= 0 && i + 1 < s.eps.length ? i + 1 : Math.max(i, 0)];
  }

  // ---------- lecture ----------
  const PCS = { portable: { mac: "ba:b5:82:a8:b4:74", nom: "le PC portable" }, fixe: { mac: "a8:6d:aa:52:7a:42", nom: "le PC fixe" } };
  async function playOn(cible, chemin, titre, suite = []) {
    if (cible === "ici") { // ce téléphone : VLC lit le fichier sur le partage Windows de la Freebox
      const path = ("DD Alexandrine/" + chemin).split("/").map(encodeURIComponent).join("/");
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
      if (ios) { // VLC pour iPhone (App Store) : schéma x-callback officiel
        location.href = `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent("smb://192.168.1.254/" + path)}`;
        return "J'ouvre VLC… (à la maison seulement ; installe VLC depuis l'App Store si rien ne s'ouvre)";
      }
      location.href = `intent://192.168.1.254/${path}#Intent;scheme=smb;package=org.videolan.vlc;type=video/*;S.title=${encodeURIComponent(titre)};S.browser_fallback_url=${encodeURIComponent("https://play.google.com/store/apps/details?id=org.videolan.vlc")};end`;
      return "J'ouvre VLC… (à la maison seulement)";
    }
    // salon : le téléphone du tableau de bord (Termux, hub/salon.py) pilote la Fire TV ; même canal signé que les PC
    if (cible === "fixe") return "Le PC fixe ne sait pas encore lire les films du disque.";
    if (window.alfredPc) return window.alfredPc({ type: "film_disque", chemin, titre, cible, suite }); // tableau de bord
    const pc = PCS[cible] ?? { nom: "la télé du salon", mac: "" };
    const d = await post({ action: "pc", topic: localStorage.getItem("pc-topic") || "", cible, cmd: "lire", chemin, suite, title: titre, mac: pc.mac }).catch((e) => ({ error: e.message }));
    if (d.error) return /commande invalide|PC non reli/.test(d.error) ? "Ce téléphone n'est pas encore relié aux ordinateurs." : `Je n'ai pas réussi à joindre ${pc.nom}.`;
    return d.ok.online === false ? `${pc.nom[0].toUpperCase() + pc.nom.slice(1)} a l'air éteint : j'essaie de le réveiller, « ${titre} » partira s'il se réveille dans la minute.` : `C'est parti sur ${pc.nom} : « ${titre} ».`;
  }
  // télécommande : pause, 10 s, volume, fermer (sur le PC ou la télé du salon)
  async function remote(cible, cmd) {
    if (window.alfredPc) return window.alfredPc({ type: "ordi", commande: cmd, cible }); // tableau de bord
    const pc = PCS[cible] ?? { nom: "la télé du salon", mac: "" };
    const d = await post({ action: "pc", topic: localStorage.getItem("pc-topic") || "", cible, cmd, mac: pc.mac }).catch((e) => ({ error: e.message }));
    return d.error ? `Je n'ai pas réussi à joindre ${pc.nom}.` : "";
  }
  // une offre d'une plateforme (Arte, france.tv, TF1+, M6+, Netflix) : sur le PC en plein écran, ou ici dans l'appli/le site
  async function openOffer(cible, lien, titre) {
    if (cible === "ici") { window.open(lien, "_blank", "noopener"); return `J'ouvre « ${titre} »…`; }
    if (cible === "salon") return "La télé du salon n'est pas encore reliée.";
    if (cible === "fixe") return "Le PC fixe n'est pas encore relié.";
    if (window.alfredPc) return window.alfredPc({ type: "film_ordi", lien, titre, cible });
    const pc = PCS[cible] ?? PCS.portable;
    const d = await post({ action: "pc", topic: localStorage.getItem("pc-topic") || "", cible, cmd: "ouvrir", url: lien, title: titre, mac: pc.mac }).catch((e) => ({ error: e.message }));
    if (d.error) return /commande invalide|PC non reli/.test(d.error) ? "Ce téléphone n'est pas encore relié aux ordinateurs." : `Je n'ai pas réussi à joindre ${pc.nom}.`;
    return d.ok.online === false ? `${pc.nom[0].toUpperCase() + pc.nom.slice(1)} a l'air éteint : j'essaie de le réveiller.` : `C'est parti sur ${pc.nom} : « ${titre} ».`;
  }
  const nowAll = () => JSON.parse(localStorage.getItem("films-now") || "{}"); // appareil → { k, chemin, titre, t }
  const setNow = (cible, v) => { const n = nowAll(); if (v) n[cible] = v; else delete n[cible]; localStorage.setItem("films-now", JSON.stringify(n)); };
  async function playItem(it, cible, ep) {
    if (cible !== "ici") setNow(cible, { k: it.type === "serie" ? "s:" + it.dir : "f:" + it.chemin, chemin: it.type === "serie" ? (ep ?? nextEp(it)).chemin : it.chemin, titre: it.titre, t: Date.now() });
    if (it.type === "serie") {
      ep ??= nextEp(it);
      markWatched(it.dir, ep.chemin);
      const i = it.eps.indexOf(ep), suite = cible === "ici" ? [] : it.eps.slice(i + 1, i + 10).map((e) => e.chemin); // les 9 suivants s'enchaînent
      return playOn(cible, ep.chemin, `${it.titre} — ${ep.nom}`, suite);
    }
    return playOn(cible, it.chemin, it.titre);
  }

  // ---------- affichage (commun au tableau de bord et à l'appli) ----------
  const go = (s) => (s / 1e9).toFixed(s > 1e10 ? 0 : 1) + " Go";
  function mount(root, opts) {
    const devices = opts.devices;
    let device = localStorage.getItem(opts.deviceKey) || devices[0].id, q = "", catF = "Tout";
    root.innerHTML = `
      <div class="nf-top">
        <input class="nf-q" placeholder="Chercher un film, une série…" autocomplete="off" enterkeyhint="search">
        <div class="nf-dev"><span>Regarder sur</span>${devices.map((d) => `<button data-dev="${d.id}" class="${d.ok ? "" : "off"}">${esc(d.nom)}</button>`).join("")}</div>
        <div class="nf-cats"></div>
      </div>
      <div class="nf-info muted small"></div>
      <div class="nf-body"></div>
      <div class="nf-remote" hidden></div>
      <div class="nf-panel" hidden></div>
      <div class="nf-toast" hidden></div>`;
    const $$ = (s) => root.querySelector(s);
    let toastT;
    const toast = (t) => { const n = $$(".nf-toast"); n.textContent = t; n.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (n.hidden = true), 5000); };
    const tile = (it) => `
      <button class="nf-tile" data-k="${esc(it.type === "serie" ? "s:" + it.dir : "f:" + it.chemin)}">
        <div class="nf-poster"><img data-poster="${esc(it.titre)}" alt=""><span>${esc(it.titre)}</span>${it.type === "serie" && watched[it.dir] ? `<i class="nf-badge">En cours</i>` : ""}</div>
        <b>${esc(it.titre)}</b><small>${it.type === "serie" ? `${it.eps.length} épisodes` : go(it.taille)}</small>
      </button>`;
    const byKey = () => new Map((cat?.items ?? []).map((it) => [it.type === "serie" ? "s:" + it.dir : "f:" + it.chemin, it]));
    const RBTN = [["prev", "⏮", "Épisode précédent"], ["reculer", "⏪", "Reculer de 10 s"], ["pause", "⏯", "Pause / lecture"], ["avancer", "⏩", "Avancer de 10 s"], ["next", "⏭", "Épisode suivant"],
      ["moins_fort", "🔉", "Moins fort"], ["plus_fort", "🔊", "Plus fort"], ["couper_son", "🔇", "Couper / remettre le son"], ["fermer", "⏹", "Fermer"]];
    function renderRemote() {
      const r = $$(".nf-remote");
      if (device === "ici" || !devices.find((d) => d.id === device)?.ok) { r.hidden = true; root.classList.remove("nf-hasremote"); return; }
      const n = nowAll()[device], it = n && byKey().get(n.k), ep = it?.type === "serie" ? it.eps.find((e) => e.chemin === n.chemin) : null;
      const i = ep ? it.eps.indexOf(ep) : -1;
      r.innerHTML = `<div class="nf-rnow">${n ? `<b>${esc(n.titre)}</b>${ep ? ` · ${esc(ep.nom)}` : ""}` : `<span class="muted">Télécommande · ${esc(devices.find((d) => d.id === device).nom)}</span>`}</div>
        <div class="nf-rbtns">${RBTN.map(([c, ic, lb]) => `<button data-rc="${c}" title="${lb}" aria-label="${lb}" ${(c === "prev" && i < 1) || (c === "next" && (i < 0 || i + 1 >= it.eps.length)) ? "disabled" : ""}>${ic}</button>`).join("")}</div>`;
      r.hidden = false; root.classList.add("nf-hasremote");
    }
    let muted = false;
    async function onRemote(c) {
      if (c === "prev" || c === "next") {
        const n = nowAll()[device], it = n && byKey().get(n.k);
        if (!it || it.type !== "serie") return;
        const ep = it.eps[it.eps.findIndex((e) => e.chemin === n.chemin) + (c === "next" ? 1 : -1)];
        if (!ep) return;
        toast(await playItem(it, device, ep)); render(); return;
      }
      if (c === "couper_son") { c = muted ? "remettre_son" : "couper_son"; muted = !muted; }
      if (c === "fermer") setNow(device, null);
      const msg = await remote(device, c);
      if (msg && !/^(Pause|C'est reparti|J'avance|Je recule|Je monte|Je baisse|Je coupe|Je remets|Je ferme|C'est fait)/.test(msg)) toast(msg);
      renderRemote();
    }
    function render() {
      renderRemote();
      const items = cat?.items ?? [];
      root.querySelectorAll("[data-dev]").forEach((b) => b.classList.toggle("on", b.dataset.dev === device));
      const org = organize(items);
      $$(".nf-cats").innerHTML = ["Tout", ...org.map((c) => c.titre)].map((c) => `<button data-cat="${esc(c)}" class="${c === catF ? "on" : ""}">${esc(c)}</button>`).join("");
      const nF = items.filter((i) => i.type === "film").length;
      $$(".nf-info").textContent = cat ? `${nF} films · ${items.length - nF} séries · catalogue du ${new Date(cat.t).toLocaleDateString("fr-FR")}` : "Lecture du disque…";
      let html = "";
      const nq = norm(q);
      if (nq) {
        const L = items.filter((i) => norm(i.titre).includes(nq) || norm(i.coll).includes(nq) || (i.type === "serie" && i.eps.some((e) => norm(e.nom).includes(nq))));
        html = `<section class="nf-cat"><h2>Sur notre disque</h2><div class="nf-grid">${L.map(tile).join("") || `<p class="muted">Pas sur le disque.</p>`}</div></section>`
          + (nq.length >= 3 ? `<section class="nf-cat"><h2>Sur nos plateformes <small>Arte, france.tv, TF1+, M6+, Netflix</small></h2><div class="nf-web">${webHtml(q)}</div></section>` : "");
      } else {
        // « Reprendre » : les séries en cours, la plus récente d'abord
        const enCours = items.filter((i) => i.type === "serie" && watched[i.dir]).sort((a, b) => watched[b.dir].t - watched[a.dir].t);
        if (enCours.length && catF === "Tout") html += `<section class="nf-cat"><h2>Reprendre</h2><div class="nf-row">${enCours.map(tile).join("")}</div></section>`;
        // « Ajoutés récemment » : les derniers arrivés sur le disque (date du fichier, ou du dernier épisode d'une série)
        const recents = items.filter((i) => i.modif).sort((a, b) => b.modif - a.modif).slice(0, 15);
        if (recents.length >= 3 && catF === "Tout") html += `<section class="nf-cat"><h2>Ajoutés récemment</h2><div class="nf-row">${recents.map(tile).join("")}</div></section>`;
        for (const c of org) {
          if (catF !== "Tout" && c.titre !== catF) continue;
          html += `<section class="nf-cat"><h2>${esc(c.titre)}</h2>${c.rayons.map((r) => `
            ${c.rayons.length > 1 ? `<h3>${esc(r.titre)} <small>${r.items.length}</small></h3>` : ""}
            <div class="${catF === "Tout" ? "nf-row" : "nf-grid"}">${r.items.map(tile).join("")}</div>`).join("")}</section>`;
        }
      }
      $$(".nf-body").innerHTML = html;
      root.querySelectorAll("img[data-poster]").forEach((img) => { img.onload = () => img.parentElement.classList.add("has"); img.onerror = () => errs.push("image " + img.dataset.poster); io.observe(img); });
    }
    // ---------- recherche sur nos plateformes (JustWatch via le relais), en plus du disque ----------
    const web = {}; let webT;
    const own = () => JSON.parse(localStorage.getItem("dash-services") || '["Netflix"]').map((n) => n.toLowerCase());
    function webHtml(query) {
      const r = web[norm(query)];
      if (!r) return `<p class="muted">Recherche…</p>`;
      if (r.error) return `<p class="muted">Recherche impossible pour l'instant.</p>`;
      const L = r.list.map((f) => ({ ...f, offres: [...f.gratuit.map((o) => ({ ...o, g: 1 })), ...own().map((n) => f.abonnement.find((o) => o.nom.toLowerCase().startsWith(n))).filter(Boolean).map((o) => ({ ...o, nom: o.nom.replace(/ (Standard|Basic|Premium).*$/i, "") }))] })) /* un seul bouton par abonnement (« Netflix », pas « Netflix Standard with Ads ») */.filter((f) => f.offres.length);
      if (!L.length) return `<p class="muted">Pas disponible sur nos plateformes.</p>`;
      return L.map((f, i) => `<div class="nf-wcard">${f.affiche ? `<img src="${esc(f.affiche)}" alt="">` : `<div class="nf-wnone"></div>`}
        <div><b>${esc(f.titre)}</b><small>${esc(f.type)}${f.annee ? " · " + f.annee : ""}</small>
        <div class="nf-woffers">${f.offres.map((o) => `<button data-offer="${esc(o.lien)}" data-otitre="${esc(f.titre)}">${esc(o.nom)}${o.g ? "" : " ★"}</button>`).join("")}</div></div></div>`).join("");
    }
    function webSearch(query) {
      const k = norm(query);
      clearTimeout(webT);
      if (k.length < 3 || web[k]) return;
      webT = setTimeout(async () => {
        const d = await post({ action: "cine", q: query.trim() }).catch((e) => ({ error: e.message }));
        web[k] = d.error || !Array.isArray(d.ok) ? { error: true } : { list: d.ok };
        if (d.error) setTimeout(() => delete web[k], 30000);
        if (norm(q) === k) { const n = $$(".nf-web"); if (n) n.innerHTML = webHtml(q); }
      }, 600);
    }
    function openSerie(it) {
      const p = $$(".nf-panel"), nx = nextEp(it), seasons = {};
      for (const e of it.eps) (seasons[e.saison || "Épisodes"] ??= []).push(e);
      p.innerHTML = `<div class="nf-sheet"><header><b>${esc(it.titre)}</b><button data-close>✕</button></header>
        <button class="nf-resume" data-ep="${esc(nx.chemin)}">▶ ${watched[it.dir] ? "Reprendre" : "Commencer"} : ${esc(nx.nom)}</button>
        ${Object.entries(seasons).map(([s, L]) => `<details ${L.some((e) => e.chemin === nx.chemin) ? "open" : ""}><summary>${esc(s)} <small>${L.length}</small></summary>${L.map((e) => `<button class="nf-ep${e.chemin === watched[it.dir]?.chemin ? " vu" : ""}" data-ep="${esc(e.chemin)}">${esc(e.nom)}</button>`).join("")}</details>`).join("")}</div>`;
      p.hidden = false; p.dataset.k = "s:" + it.dir;
    }
    root.addEventListener("click", async (e) => {
      const dv = e.target.closest("[data-dev]"), c = e.target.closest("[data-cat]"), t = e.target.closest(".nf-tile"), ep = e.target.closest("[data-ep]");
      const of = e.target.closest("[data-offer]"), rc = e.target.closest("[data-rc]");
      if (rc) { rc.classList.add("hit"); setTimeout(() => rc.classList.remove("hit"), 250); return onRemote(rc.dataset.rc); }
      if (of) return toast(await openOffer(device, of.dataset.offer, of.dataset.otitre));
      if (dv) { device = dv.dataset.dev; localStorage.setItem(opts.deviceKey, device); const d = devices.find((x) => x.id === device); if (!d.ok) toast(d.pourquoi); render(); }
      else if (c) { catF = c.dataset.cat; render(); root.scrollTop = 0; }
      else if (e.target.closest("[data-close]") || e.target.classList.contains("nf-panel")) $$(".nf-panel").hidden = true;
      else if (ep) { const it = byKey().get($$(".nf-panel").dataset.k); $$(".nf-panel").hidden = true; toast(await playItem(it, device, it.eps.find((y) => y.chemin === ep.dataset.ep))); render(); }
      else if (t) { const it = byKey().get(t.dataset.k); if (it.type === "serie") openSerie(it); else toast(await playItem(it, device)); }
    });
    $$(".nf-q").addEventListener("input", (e) => { q = e.target.value; render(); webSearch(q); });
    async function refresh(force) {
      if (!force && cat && Date.now() - cat.t < 24 * 3600e3) return render();
      if (!window.Repas?.getKey()) {
        const box = $$(".nf-info");
        box.innerHTML = `Ce téléphone n'a pas encore la clé du foyer. Colle-la ici (ou le lien du foyer en entier) :
          <div style="display:flex;gap:6px;margin-top:6px"><input class="nf-key" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Clé du foyer" style="flex:1;min-width:0;padding:8px;border-radius:8px;border:1px solid #444;background:#151922;color:inherit">
          <button class="nf-keyok" style="padding:8px 14px;border-radius:8px">OK</button></div>`;
        box.querySelector(".nf-keyok").onclick = () => {
          let v = box.querySelector(".nf-key").value.trim();
          const m = v.match(/cle=([^&\s]+)/); if (m) v = decodeURIComponent(m[1]);
          if (!v) return;
          localStorage.setItem("repas.key", v); refresh(true);
        };
        return;
      }
      $$(".nf-info").textContent = "Lecture du disque… (une trentaine de secondes)";
      try { await scan(); } catch (e) { $$(".nf-info").textContent = "Disque injoignable : " + e.message; return; }
      render();
    }
    // ce qui passe sur les PC et la télé (les épisodes s'enchaînent tout seuls) + reprise partagée entre appareils
    async function syncEtat() {
      if (!window.Repas?.getKey() || document.hidden) return;
      let changed = await syncWatched();
      const d = await post({ action: "etat" }).catch(() => null);
      const now = nowAll();
      for (const [cible, s] of Object.entries(d?.ok ?? {})) {
        if (!s.chemin) { if (now[cible] && (now[cible].t || 0) < s.t) { setNow(cible, null); changed = true; } continue; }
        const it = (cat?.items ?? []).find((x) => x.type === "serie" ? x.eps.some((e) => e.chemin === s.chemin) : x.chemin === s.chemin);
        if (!it) continue;
        if (it.type === "serie") changed = markWatched(it.dir, s.chemin, s.t) || changed;
        if ((now[cible]?.t || 0) <= s.t && now[cible]?.chemin !== s.chemin) { setNow(cible, { k: it.type === "serie" ? "s:" + it.dir : "f:" + it.chemin, chemin: s.chemin, titre: it.titre, t: s.t }); changed = true; }
      }
      if (changed) render();
    }
    render();
    setTimeout(syncEtat, (opts.delay ?? 0) + 1500);
    setInterval(syncEtat, 60e3);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) syncEtat(); });
    setTimeout(() => refresh(false), opts.delay ?? 0);
    setInterval(() => refresh(false), 3600e3);
    return { refresh: () => refresh(true), render };
  }

  // ---------- pour Alfred ----------
  // retrouver un titre du catalogue (« Spider-Man 3 » = « SpiderMan 3 ») : score 3 exact, 2 contenu, 1 tous les mots
  function find(q) {
    const items = cat?.items ?? [];
    const qn = norm(q), qc = qn.replace(/ /g, "");
    if (!qn) return null;
    const score = (it) => {
      const t = norm(it.titre), tc = t.replace(/ /g, "");
      if (t === qn || tc === qc) return 3;
      if (t.length > 3 && (tc.includes(qc) || qc.includes(tc))) return 2;
      const w = qn.split(" ").filter((x) => x.length > 2);
      return w.length && w.every((x) => tc.includes(x)) ? 1 : 0;
    };
    const best = items.map((it) => [score(it), it]).filter(([n]) => n > 0).sort((x, y) => y[0] - x[0] || x[1].titre.length - y[1].titre.length)[0];
    return best ? { score: best[0], item: best[1] } : null;
  }
  async function lancerTitre(a) {
    const items = cat?.items ?? [];
    if (!items.length) return "Je n'ai pas encore le catalogue du disque.";
    if (!norm(a.titre)) return "Quel film veux-tu regarder ?";
    const best = find(a.titre)?.item;
    if (!best) return `Je ne trouve pas « ${a.titre} » sur le disque.`;
    return playItem(best, a.cible === "fixe" ? "fixe" : a.cible === "salon" ? "salon" : "portable");
  }
  function contexte() {
    const items = cat?.items ?? [];
    if (!items.length) return "";
    const s = "Nos films et séries sur le disque de la maison (pour les lancer : action_telephone type film_disque avec le titre exact) : "
      + organize(items).map((c) => `${c.titre} : ${c.rayons.flatMap((r) => r.items.map((it) => it.type === "serie" ? `${it.titre} (série)` : it.titre)).join(", ")}`).join(" ; ");
    return s.length > 6000 ? s.slice(0, 6000) + "…" : s;
  }

  window.Films = { mount, scan, organize, lancerTitre, contexte, find, get items() { return cat?.items ?? []; } };
  window.disqueLancer = lancerTitre;
  window.disqueContexte = contexte;
})();

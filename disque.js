// Page « Nos films » : le catalogue du disque branché sur la Freebox (« DD Alexandrine », dossiers Film et Film Luka).
// Le relais ne fait que LIRE la liste des fichiers (aucune écriture, aucune suppression). Le catalogue est gardé
// dans le téléphone (localStorage « disque-cat ») et relu une fois par jour, pour ne pas réveiller le disque sans arrêt.
// Les films sont regroupés par collection (le dossier sous « Film »), les séries (dossiers d'épisodes) en une seule tuile.
// Affiches : JustWatch via le relais, une seule fois par titre (cache « disque-posters »).
// Lecture : sur le PC portable (agent alfred-pc → partage Windows de la Freebox → lecteur mpv en plein écran).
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
  let cat = null; // { t, items: [...] }
  function build(files) {
    const vids = files.filter((f) => !f.sous_titre).map((f) => ({ ...f, rel: f.path.slice(ROOT.length) }));
    const byDir = new Map();
    for (const v of vids) { const d = v.rel.slice(0, v.rel.lastIndexOf("/")); (byDir.get(d) ?? byDir.set(d, []).get(d)).push(v); }
    // titre lisible : « 1 », « chapitre 3 » → préfixé du nom du dossier ; « 1 Aladdin » → « Aladdin »
    const nice = (nom, folder) => {
      let t = cleanTitle(nom);
      if (/^\d{1,2}\s*[-.]?\s*\D{3,}/.test(t)) t = t.replace(/^\d{1,2}\s*[-.]?\s*/, "");
      t = t.replace(/\s*\($/, "");
      if (!/[a-zà-ÿ]{3,}/i.test(t) || /^(chapitre|chap|film|partie|part|tome|volume|vol)\b/i.test(t)) t = `${folder} ${t}`;
      return t;
    };
    const items = [], series = new Map();
    for (const [dir, L] of byDir) {
      const parts = dir.split("/");
      const coll = parts[0] === "Film" ? (parts[1] || "Divers") : parts[0];
      const epiCount = L.filter((v) => EPI.test(v.nom)).length;
      const episodic = L.length >= 30 || epiCount >= Math.max(2, L.length / 2) || SEASON_DIR.test(parts.at(-1)) || (parts.length > 3 && L.length >= 3);
      if (episodic && parts.length >= 2) {
        // la série = le dossier juste sous la collection (Film/Manga/Fairy Tail/12. Arc … → « Fairy Tail », arc = saison)
        let depth = parts[0] === "Film" ? Math.min(parts.length, 3) : Math.min(parts.length, 2);
        if (depth > 1 && SEASON_DIR.test(parts[depth - 1])) depth--; // Film/Lucifer/Saison 1 → « Lucifer »
        const sdir = parts.slice(0, depth).join("/");
        const name = parts[depth - 1] === "Film" ? coll : parts[depth - 1];
        const s = series.get(sdir) ?? { type: "serie", titre: name, coll, dir: sdir, eps: [], taille: 0 };
        const saison = parts.slice(depth).join(" · ");
        for (const v of L) { s.eps.push({ chemin: v.rel, nom: nice(v.nom, parts.at(-1)), saison }); s.taille += v.taille; }
        series.set(sdir, s);
      } else {
        for (const v of L) items.push({ type: "film", titre: nice(v.nom, parts.at(-1)), coll, chemin: v.rel, taille: v.taille });
      }
    }
    const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
    for (const s of series.values()) { s.eps.sort((a, b) => collator.compare(a.chemin, b.chemin)); items.push(s); }
    items.sort((a, b) => collator.compare(a.titre, b.titre));
    return items;
  }
  async function scan() {
    const res = []; // l'un après l'autre : la Freebox n'aime pas les requêtes en parallèle
    for (const d of ["Film", "Film Luka"]) res.push(await post({ action: "disque", path: ROOT + d, scan: true }));
    const err = res.find((r) => r.error);
    if (err) throw new Error(err.error);
    const files = res.flatMap((r) => r.ok.fichiers);
    cat = { t: Date.now(), items: build(files) };
    try { localStorage.setItem("disque-cat", JSON.stringify(cat)); } catch { /* trop gros : on garde en mémoire */ }
    window.DASH_DISQUE = cat.items;
    return cat;
  }
  try { cat = JSON.parse(localStorage.getItem("disque-cat") || "null"); } catch {}
  window.DASH_DISQUE = cat?.items ?? [];

  // ---------- affiches (JustWatch, une fois par titre) ----------
  if (localStorage.getItem("disque-posters-v") !== "2") { localStorage.removeItem("disque-posters"); localStorage.setItem("disque-posters-v", "2"); }
  const posters = JSON.parse(localStorage.getItem("disque-posters") || "{}");
  const queue = []; let active = 0;
  function wantPoster(titre, img) {
    if (titre in posters) { if (posters[titre]) img.src = posters[titre]; return; }
    queue.push([titre, img]); pump();
  }
  function pump() {
    while (active < 2 && queue.length) {
      const [titre, img] = queue.shift();
      if (titre in posters) { if (posters[titre]) img.src = posters[titre]; continue; }
      active++;
      post({ action: "cine", q: titre }).then((d) => {
        // on ne garde l'affiche que si le titre trouvé ressemble vraiment au nôtre (sinon : tuile sans affiche)
        const words = (x) => norm(x).split(" ").filter((w) => w.length > 2 && !/^(les|des|une|the|and|film)$/.test(w));
        const want = words(titre);
        const sim = (f) => { const got = new Set(words(f.titre)); const hit = want.filter((w) => got.has(w)).length; return want.length ? hit / Math.max(want.length, got.size) : 0; };
        const L = (Array.isArray(d.ok) ? d.ok : d.ok?.films ?? []).filter((f) => f.affiche).map((f) => [sim(f), f]).sort((a, b) => b[0] - a[0]);
        posters[titre] = L[0] && L[0][0] >= 0.5 ? L[0][1].affiche : "";
        localStorage.setItem("disque-posters", JSON.stringify(posters));
        document.querySelectorAll(`img[data-poster="${CSS.escape(titre)}"]`).forEach((i) => { if (posters[titre]) i.src = posters[titre]; });
      }).catch(() => {}).finally(() => { active--; setTimeout(pump, 300); });
    }
  }
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); wantPoster(e.target.dataset.poster, e.target); } }), { rootMargin: "200px" });

  // ---------- lecture ----------
  const DEVICES = [
    { id: "portable", nom: "PC portable", ok: true },
    { id: "fixe", nom: "PC fixe", ok: false, pourquoi: "Le PC fixe ne sait pas encore lire les films du disque." },
    { id: "salon", nom: "Télé du salon", ok: false, pourquoi: "La télé du salon n'est pas encore reliée (il me faut le modèle de la Fire TV)." },
  ];
  let device = localStorage.getItem("disque-device") || "portable";
  const watched = JSON.parse(localStorage.getItem("disque-vus") || "{}"); // série → dernier épisode lancé
  async function play(chemin, titre, cible = device) {
    const dev = DEVICES.find((d) => d.id === cible) ?? DEVICES[0];
    if (!dev.ok) return dev.pourquoi;
    if (!window.alfredPc) return "Alfred n'est pas prêt.";
    return window.alfredPc({ type: "film_disque", chemin, titre, cible });
  }
  function nextEp(s) {
    const last = watched[s.dir];
    const i = s.eps.findIndex((e) => e.chemin === last);
    return s.eps[i >= 0 && i + 1 < s.eps.length ? i + 1 : i >= 0 ? i : 0];
  }
  async function playItem(it, ep) {
    if (it.type === "serie") { ep ??= nextEp(it); watched[it.dir] = ep.chemin; localStorage.setItem("disque-vus", JSON.stringify(watched)); return play(ep.chemin, `${it.titre} — ${ep.nom}`); }
    return play(it.chemin, it.titre);
  }
  // pour Alfred : retrouver un titre dans le catalogue et le lancer
  window.disqueLancer = async (a) => {
    const items = window.DASH_DISQUE || [];
    if (!items.length) return "Je n'ai pas encore le catalogue du disque.";
    const q = norm(a.titre);
    if (!q) return "Quel film veux-tu regarder ?";
    const score = (it) => { const t = norm(it.titre); if (t === q) return 3; if (t.includes(q) || q.includes(t)) return 2; const w = q.split(" ").filter((x) => x.length > 2); return w.length && w.every((x) => t.includes(x)) ? 1 : 0; };
    const best = items.map((it) => [score(it), it]).filter(([s]) => s > 0).sort((x, y) => y[0] - x[0])[0]?.[1];
    if (!best) return `Je ne trouve pas « ${a.titre} » sur le disque.`;
    const old = device; device = a.cible === "fixe" ? "fixe" : a.cible === "salon" ? "salon" : "portable";
    try { return await playItem(best); } finally { device = old; }
  };
  window.disqueContexte = () => {
    const items = window.DASH_DISQUE || [];
    if (!items.length) return "";
    let s = "Nos films et séries sur le disque de la maison (pour les lancer : action_telephone type film_disque avec le titre exact) : ";
    const byColl = {};
    for (const it of items) (byColl[it.coll] ??= []).push(it.type === "serie" ? `${it.titre} (série)` : it.titre);
    s += Object.entries(byColl).map(([c, L]) => `${c} : ${L.join(", ")}`).join(" ; ");
    return s.length > 6000 ? s.slice(0, 6000) + "…" : s;
  };

  // ---------- page ----------
  const page = document.createElement("main");
  page.className = "page disque";
  page.dataset.title = "Nos films";
  page.dataset.skip = "1";
  page.innerHTML = `
    <section class="card dq-top">
      <div class="dq-bar">
        <input id="dq-q" placeholder="Chercher dans nos films…" autocomplete="off">
        <div class="dq-dev">${DEVICES.map((d) => `<button data-dev="${d.id}" class="${d.ok ? "" : "off"}">${esc(d.nom)}</button>`).join("")}</div>
      </div>
      <div id="dq-colls" class="dq-colls"></div>
      <div id="dq-info" class="muted small"></div>
    </section>
    <section id="dq-grid" class="dq-grid"></section>
    <div id="dq-panel" class="dq-panel" hidden></div>`;
  (document.querySelector(".page[data-title='Cinéma']") ?? document.querySelector(".page[data-title='Repas']"))?.after(page);
  let coll = "Tout", q = "";
  const info = (t) => { $("dq-info").textContent = t; };
  const toast = (t) => { const n = document.createElement("div"); n.className = "dq-toast"; n.textContent = t; page.append(n); setTimeout(() => n.remove(), 5000); };
  const go = (s) => (s / 1e9).toFixed(s > 1e10 ? 0 : 1) + " Go";

  function render() {
    const items = cat?.items ?? [];
    page.querySelectorAll("[data-dev]").forEach((b) => b.classList.toggle("on", b.dataset.dev === device));
    const colls = ["Tout", ...[...new Set(items.map((i) => i.coll))].sort((a, b) => a.localeCompare(b, "fr"))];
    $("dq-colls").innerHTML = colls.map((c) => `<button data-coll="${esc(c)}" class="${c === coll ? "on" : ""}">${esc(c)}</button>`).join("");
    const nq = norm(q);
    const L = items.filter((i) => (coll === "Tout" || i.coll === coll) && (!nq || norm(i.titre).includes(nq) || norm(i.coll).includes(nq)));
    const nF = items.filter((i) => i.type === "film").length, nS = items.length - nF;
    info(cat ? `${nF} films et ${nS} séries · catalogue du ${new Date(cat.t).toLocaleDateString("fr-FR")} · touche pour lancer sur : ${DEVICES.find((d) => d.id === device).nom}` : "Lecture du disque…");
    $("dq-grid").innerHTML = L.slice(0, 400).map((it, i) => `
      <button class="dq-tile" data-i="${items.indexOf(it)}">
        <div class="dq-poster"><img data-poster="${esc(it.titre)}" alt=""><span>${esc(it.titre)}</span></div>
        <b>${esc(it.titre)}</b><small>${it.type === "serie" ? `${it.eps.length} épisodes` : go(it.taille)}</small>
      </button>`).join("") || `<p class="muted">Rien trouvé.</p>`;
    $("dq-grid").querySelectorAll("img[data-poster]").forEach((img) => {
      img.onload = () => img.parentElement.classList.add("has");
      io.observe(img);
    });
  }
  function openSerie(it) {
    const p = $("dq-panel"), nx = nextEp(it);
    const seasons = {};
    for (const e of it.eps) (seasons[e.saison || "Épisodes"] ??= []).push(e);
    p.innerHTML = `<div class="dq-sheet"><header><b>${esc(it.titre)}</b><button data-close>✕</button></header>
      <button class="dq-resume" data-ep="${esc(nx.chemin)}">▶ ${watched[it.dir] ? "Reprendre" : "Commencer"} : ${esc(nx.nom)}</button>
      ${Object.entries(seasons).map(([s, L]) => `<h4>${esc(s)}</h4>${L.map((e) => `<button class="dq-ep${e.chemin === watched[it.dir] ? " vu" : ""}" data-ep="${esc(e.chemin)}">${esc(e.nom)}</button>`).join("")}`).join("")}</div>`;
    p.hidden = false; p.dataset.i = String(cat.items.indexOf(it));
  }

  page.addEventListener("click", async (e) => {
    const dv = e.target.closest("[data-dev]"), c = e.target.closest("[data-coll]"), t = e.target.closest(".dq-tile"), ep = e.target.closest("[data-ep]");
    if (dv) { device = dv.dataset.dev; localStorage.setItem("disque-device", device); const d = DEVICES.find((x) => x.id === device); if (!d.ok) toast(d.pourquoi); render(); }
    else if (c) { coll = c.dataset.coll; render(); }
    else if (e.target.closest("[data-close]") || e.target.id === "dq-panel") $("dq-panel").hidden = true;
    else if (ep) { const it = cat.items[+$("dq-panel").dataset.i]; const x = it.eps.find((y) => y.chemin === ep.dataset.ep); $("dq-panel").hidden = true; toast(await playItem(it, x)); }
    else if (t) { const it = cat.items[+t.dataset.i]; if (it.type === "serie") openSerie(it); else toast(await playItem(it)); }
  });
  $("dq-q").addEventListener("input", (e) => { q = e.target.value; render(); });

  async function refresh(force) {
    if (!force && cat && Date.now() - cat.t < 24 * 3600e3) return render();
    try { await scan(); } catch (e) { info("Disque injoignable : " + e.message); return; }
    render();
  }
  window.disqueRefresh = () => refresh(true);
  render();
  setTimeout(() => refresh(false), 8000);
  setInterval(() => refresh(false), 3600e3);
})();

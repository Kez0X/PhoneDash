// Page « Cinéma » : les plateformes GRATUITES et légales réunies au même endroit, et une recherche
// « où regarder ce film / cette série / cet animé » (catalogues français, via le relais → JustWatch).
// Chaque offre peut être lancée en plein écran sur le PC portable (agent alfred-pc, liste de sites autorisés).
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // Plateformes gratuites (avec pub ou compte gratuit)
  const FREE = [
    { nom: "Arte", url: "https://www.arte.tv/fr/videos/cinema/", note: "films, documentaires" },
    { nom: "france.tv", url: "https://www.france.tv/films/", note: "films, séries" },
    { nom: "TF1+", url: "https://www.tf1.fr/", note: "films, séries, compte gratuit" },
    { nom: "M6+", url: "https://www.m6.fr/", note: "films, séries, compte gratuit" },
    { nom: "Pluto TV", url: "https://pluto.tv/fr/on-demand", note: "films et chaînes en continu" },
    { nom: "Rakuten TV", url: "https://www.rakuten.tv/fr", note: "films gratuits avec pub" },
    { nom: "Crunchyroll", url: "https://www.crunchyroll.com/fr/", note: "animés, une partie gratuite" },
    { nom: "ADN", url: "https://animationdigitalnetwork.com/", note: "animés, épisodes gratuits" },
    { nom: "YouTube films", url: "https://www.youtube.com/feed/storefront", note: "films gratuits avec pub" },
    { nom: "Netflix", url: "https://www.netflix.com/browse", note: "notre abonnement", sub: true },
  ];

  const page = document.createElement("main");
  page.className = "page cine";
  page.dataset.title = "Cinéma";
  page.dataset.skip = "1"; // pas dans le défilement automatique
  page.innerHTML = `
    <section class="card cine-free">
      <header class="card-title">Gratuit + Netflix · touche pour lancer sur le PC</header>
      <div class="cine-tiles">${FREE.map((f, i) => `<button class="cine-tile${f.sub ? " sub" : ""}" data-free="${i}"><b>${esc(f.nom)}</b><span>${esc(f.note)}</span></button>`).join("")}</div>
    </section>
    <section class="card cine-search">
      <header class="card-title">Où regarder ?</header>
      <form id="cine-form"><input id="cine-q" placeholder="Un film, une série, un animé…" autocomplete="off"><button>Chercher</button></form>
      <div id="cine-res" class="cine-res muted small">Ou demande à Alfred : « je veux regarder Le Voyage de Chihiro ».</div>
    </section>`;
  document.querySelector(".page[data-title='Repas']")?.after(page);

  const toast = (t) => { const r = $("cine-res"); const n = document.createElement("div"); n.className = "cine-toast"; n.textContent = t; r.prepend(n); setTimeout(() => n.remove(), 6000); };
  async function onPc(url, title) {
    if (!window.alfredPc) return toast("Alfred n'est pas prêt.");
    toast(await window.alfredPc({ type: "film_ordi", lien: url, titre: title }));
  }
  page.addEventListener("click", (e) => {
    const t = e.target.closest("[data-free]"), o = e.target.closest("[data-url]");
    if (t) onPc(FREE[+t.dataset.free].url, FREE[+t.dataset.free].nom);
    if (o) onPc(o.dataset.url, o.dataset.title);
  });

  function offers(list, cls, title) {
    return list.map((o) => `<button class="cine-offer ${cls}" data-url="${esc(o.lien)}" data-title="${esc(title)}">${esc(o.nom)} ▶</button>`).join("");
  }
  // abonnements du foyer (localStorage dash-services, ex. ["Netflix"]) : les autres plateformes payantes ne sont pas proposées
  const mine = (f) => { const own = JSON.parse(localStorage.getItem("dash-services") || '["Netflix"]').map((n) => n.toLowerCase()); return f.abonnement.filter((o) => own.some((n) => o.nom.toLowerCase().startsWith(n))); };
  window.cineRender = function render(films) {
    window.DASH_FILMS = films || [];
    const r = $("cine-res");
    if (!films?.length) { r.innerHTML = `<span class="muted">Rien trouvé.</span>`; return; }
    r.className = "cine-res";
    r.innerHTML = films.slice(0, 4).map((f) => `<div class="cine-film">
      ${f.affiche ? `<img src="${esc(f.affiche)}" alt="" loading="lazy">` : `<div class="cine-noimg">🎬</div>`}
      <div class="cine-info"><b>${esc(f.titre)}</b> <span class="muted small">${esc(f.type)} · ${esc(f.annee ?? "")}</span>
        <div class="cine-offers">${f.gratuit.length ? offers(f.gratuit, "free", f.titre) : (mine(f).length ? "" : `<span class="muted small">Pas disponible sur nos services en ce moment.</span>`)}
        ${mine(f).length ? `<span class="muted small">Nos abonnements :</span>${offers(mine(f), "sub", f.titre)}` : ""}</div></div></div>`).join("");
  };
  $("cine-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = $("cine-q").value.trim(); if (!q) return;
    $("cine-res").innerHTML = `<span class="muted">Je cherche…</span>`;
    try {
      const R = window.Repas;
      const d = await fetch("https://gcbmaihnulhvhtfyfvfr.supabase.co/functions/v1/dash", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${R.anonKey}`, apikey: R.anonKey },
        body: JSON.stringify({ key: R.getKey(), action: "cine", q }),
      }).then((r) => r.json());
      if (d.error) throw new Error(d.error);
      window.cineRender(d.ok);
    } catch (err) { $("cine-res").innerHTML = `<span class="muted">Recherche impossible (${esc(err.message)}).</span>`; }
  });
})();

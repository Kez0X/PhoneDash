// Page « Réglages » du tableau de bord : le son et l'écoute d'Alfred, réglables au doigt, et son journal (claude.js : window.alfredSettings / alfredJournal).
(() => {
  const page = document.createElement("main");
  page.className = "page reglages";
  page.dataset.title = "Réglages";
  page.dataset.skip = "1"; // pas dans le défilement automatique
  const last = [...document.querySelectorAll(".page")].pop();
  last ? last.after(page) : document.body.append(page);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const pct = (v) => Math.round(v * 100) + " %";
  const h = (v) => v + " h";
  const F = [ // clé, libellé, aide, min, max, pas, affichage
    ["vol", "Volume de sa voix", "La journée", 0.25, 1.8, 0.05, pct],
    ["soir", "Volume le soir", "Part du volume de journée", 0.2, 1, 0.05, pct],
    ["soirDebut", "Le soir commence à", "", 16, 23, 1, h],
    ["nuitDebut", "Silence complet à partir de", "Il n'écoute plus son nom (minuteurs et alarmes sonnent quand même)", 20, 24, 1, (v) => (v % 24) + " h"],
    ["nuitFin", "… jusqu'à", "", 4, 10, 1, h],
    ["micGain", "Sensibilité du micro", "Pour entendre « Alfred » de loin ; trop haut = faux réveils", 1, 10, 0.5, (v) => "× " + v],
    ["patience", "Patience en fin de phrase", "Temps de silence avant qu'il réponde : plus long = il te laisse finir", 0.8, 2.5, 0.1, (v) => v.toFixed(1).replace(".", ",") + " s"],
  ];
  page.innerHTML = `
    <section class="card rg-set"><header class="card-title row"><span>Réglages d'Alfred</span><span class="rg-ok"></span></header><div class="rg-list"></div>
      <div class="rg-btns"><button data-rg="test">🔊 Tester sa voix</button><button data-rg="reset">Valeurs d'origine</button></div></section>
    <section class="card rg-log"><header class="card-title row"><span>Journal d'Alfred</span><span class="muted rg-n"></span></header><div class="rg-j"></div></section>`;
  const $ = (s) => page.querySelector(s);
  let okT;
  function render() {
    const A = window.alfredSettings; if (!A) return setTimeout(render, 1000);
    const S = A.get();
    $(".rg-list").innerHTML = F.map(([k, lb, help, mn, mx, st, fmt]) => `<label class="rg-row"><span class="rg-lb"><b>${lb}</b>${help ? `<small>${help}</small>` : ""}</span>
        <input type="range" data-k="${k}" min="${mn}" max="${mx}" step="${st}" value="${k === "nuitDebut" && S[k] < 12 ? S[k] + 24 : S[k]}"><output>${fmt(k === "nuitDebut" && S[k] < 12 ? S[k] + 24 : S[k])}</output></label>`).join("")
      + `<label class="rg-row"><span class="rg-lb"><b>Adapter le volume à la distance</b><small>Un peu plus fort si tu es loin, un peu moins si tu es près (± 20 %)</small></span><input type="checkbox" data-k="distance" ${S.distance ? "checked" : ""}><output></output></label>`;
    journal();
  }
  function journal() {
    const L = (window.alfredJournal?.() ?? []).slice(-40).reverse();
    $(".rg-n").textContent = L.length ? `${L.length} derniers échanges` : "";
    $(".rg-j").innerHTML = L.map((e) => `<div class="rg-e"><div class="rg-t">${esc(e.t?.slice(0, 16).replace(/:\d\d$/, ""))}${e.fin ? ` · fin : ${esc(e.fin)}${e.duree ? ` (${String(e.duree).replace(".", ",")} s)` : ""}` : ""}${e.volume ? ` · voix ×${String(e.volume).replace(".", ",")}` : ""}${e.style && e.style !== "normal" ? ` · ${esc(e.style)}` : ""}</div>
      <div class="rg-q">${esc(e.q)}</div>${e.rep ? `<div class="rg-r${/^\[/.test(e.rep) ? " sys" : ""}">${esc(e.rep)}</div>` : ""}</div>`).join("") || `<p class="muted">Rien pour l'instant.</p>`;
  }
  page.addEventListener("input", (e) => {
    const i = e.target.closest("[data-k]"); if (!i || !window.alfredSettings) return;
    const k = i.dataset.k, f = F.find((x) => x[0] === k);
    let v = i.type === "checkbox" ? i.checked : +i.value;
    if (f) i.nextElementSibling.textContent = f[6](v);
    if (k === "nuitDebut") v = v % 24;
    window.alfredSettings.save({ [k]: v });
    $(".rg-ok").textContent = "Enregistré ✓"; clearTimeout(okT); okT = setTimeout(() => ($(".rg-ok").textContent = ""), 1500);
  });
  page.addEventListener("click", (e) => {
    const b = e.target.closest("[data-rg]"); if (!b) return;
    if (b.dataset.rg === "test") window.alfredTestVoice?.();
    if (b.dataset.rg === "reset" && window.alfredSettings) { window.alfredSettings.save(window.alfredSettings.defaults()); render(); }
  });
  render();
  setInterval(() => { if (window.dashCurrent?.() === "Réglages") journal(); }, 10000);
})();

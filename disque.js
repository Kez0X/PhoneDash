// Page « Nos films » du tableau de bord : le catalogue rangé du disque de la Freebox (voir films-core.js).
(() => {
  const page = document.createElement("main");
  page.className = "page disque";
  page.dataset.title = "Nos films";
  page.dataset.skip = "1"; // pas dans le défilement automatique
  (document.querySelector(".page[data-title='Cinéma']") ?? document.querySelector(".page[data-title='Repas']"))?.after(page);
  const ui = window.Films.mount(page, {
    deviceKey: "disque-device", delay: 8000,
    // PC fixe retiré (23/12) : pas de sortie son pour l'instant — à remettre s'il a des enceintes
    devices: [
      { id: "portable", nom: "PC portable", ok: true },
      { id: "salon", nom: "Télé du salon", ok: true },
    ],
  });
  window.disqueRefresh = ui.refresh;
})();

// Page « Nos films » du tableau de bord : le catalogue rangé du disque de la Freebox (voir films-core.js).
(() => {
  const page = document.createElement("main");
  page.className = "page disque";
  page.dataset.title = "Nos films";
  page.dataset.skip = "1"; // pas dans le défilement automatique
  (document.querySelector(".page[data-title='Cinéma']") ?? document.querySelector(".page[data-title='Repas']"))?.after(page);
  const ui = window.Films.mount(page, {
    deviceKey: "disque-device", delay: 8000,
    devices: [
      { id: "portable", nom: "PC portable", ok: true },
      { id: "fixe", nom: "PC fixe", ok: false, pourquoi: "Le PC fixe ne sait pas encore lire les films du disque." },
      { id: "salon", nom: "Télé du salon", ok: false, pourquoi: "La télé du salon n'est pas encore reliée (il me faut le modèle de la Fire TV)." },
    ],
  });
  window.disqueRefresh = ui.refresh;
})();

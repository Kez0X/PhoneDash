// Réglages du tableau de bord (publics : ne JAMAIS mettre d'identifiant ici)
window.DASH_CONFIG = {
  place: "Oullins-Pierre-Bénite",
  latitude: 45.71404,
  longitude: 4.80755,
  timezone: "Europe/Paris",
  weatherRefreshMinutes: 15,

  // Noms (dans la Freebox) des téléphones qui signalent « quelqu'un est à la maison »
  presenceDevices: ["Téléphone portable Luka", "iPhone Alexandrine"],

  tcl: {
    wsUrl: "https://data.grandlyon.com/fr/datapusher/ws/rdata",   // alertes trafic + prochains passages
    // Lignes dont on surveille l'état
    lines: [
      { id: "B", label: "B", kind: "metro" },
      { id: "T1", label: "T1", kind: "tram" },
      { id: "T4", label: "T4", kind: "tram" },
      { id: "63", label: "63", kind: "bus" },
    ],
    // Prochains passages
    bus: {
      line: "63",
      stopId: 2024,            // Mont-Louis, sens Perrache / Claudius Collonge (2023 = sens Oullins Le Golf)
      stopName: "Mont-Louis",
      count: 3,
    },
    alertsRefreshMinutes: 5,
    busRefreshSeconds: 30,
  },
};

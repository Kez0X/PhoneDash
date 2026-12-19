// Réglages du tableau de bord (publics : ne JAMAIS mettre d'identifiant ici)
window.DASH_CONFIG = {
  place: "Oullins-Pierre-Bénite",
  latitude: 45.71404,
  longitude: 4.80755,
  timezone: "Europe/Paris",
  weatherRefreshMinutes: 15,

  tcl: {
    baseUrl: "https://data.grandlyon.com/siri-lite/2.0",          // temps réel bus (SIRI Lite)
    wsUrl: "https://data.grandlyon.com/fr/datapusher/ws/rdata",   // alertes trafic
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
      stopName: /mont[\s-]?louis/i,       // nom de l'arrêt dans les données TCL
      excludeDestination: /golf|oullins/i, // on garde la direction Perrache (centre)
      count: 3,
    },
    alertsRefreshMinutes: 5,
    busRefreshSeconds: 30,
  },
};

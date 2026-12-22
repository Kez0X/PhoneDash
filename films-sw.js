// Service worker de l'appli « Nos films » : la rend installable et garde l'interface pour un démarrage rapide.
// Le réseau passe toujours en premier (catalogue et lecture : à jour) ; le cache ne sert qu'en secours.
const CACHE = "nos-films-v1";
self.addEventListener("install", (e) => { self.skipWaiting(); });
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return; // relais, affiches : pas de cache
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((k) => k.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request)));
});

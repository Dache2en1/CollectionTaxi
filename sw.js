// Garde l'application et les photos déjà vues disponibles hors connexion.
const APP = "taxi-app-1", PHOTOS = "taxi-photos-1";
const BASE = ["./", "style.css", "app.js", "manifest.webmanifest", "images/anton.woff", "images/fond.svg", "images/icone-192.png", "donnees/collection.json"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(BASE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  if (/\/(photos|vignettes)\//.test(u.pathname)) {
    // Une photo ne change jamais sous le même nom : on la relit depuis l'appareil.
    e.respondWith(caches.open(PHOTOS).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone()).catch(() => {});
      return r;
    }));
    return;
  }
  // Le reste : toujours la dernière version en ligne, sinon la copie locale.
  e.respondWith(caches.open(APP).then(async c => {
    try {
      const r = await fetch(e.request.url, { cache: "no-cache" });
      if (r.ok) c.put(u.origin + u.pathname, r.clone()).catch(() => {});
      return r;
    } catch (x) {
      const hit = await c.match(u.origin + u.pathname);
      if (hit) return hit;
      throw x;
    }
  }));
});

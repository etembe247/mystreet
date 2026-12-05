/* MY STREET offline map cache.
 * Map tiles, glyphs and the map style are cached after they have loaded once,
 * so a saved area stays readable without a connection. Community data (posts,
 * chat, reports) is never cached: it always comes from the authenticated API.
 */
const MAP_CACHE = "my-street-map-v1";
const MAP_HOSTS = ["tiles.openfreemap.org", "tile.openstreetmap.org", "fonts.openmaptiles.org"];

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

const isMapRequest = (request) => {
  if (request.method !== "GET") return false;
  try {
    const url = new URL(request.url);
    if (!MAP_HOSTS.includes(url.hostname)) return false;
    return /\.(pbf|png|webp|woff2?)$/i.test(url.pathname) || url.pathname.includes("/styles/") || url.pathname.includes("/planet/");
  } catch {
    return false;
  }
};

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (!isMapRequest(request)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(MAP_CACHE);
      const cached = await cache.match(request, { ignoreVary: true });
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response && response.status === 200 && response.type !== "opaque") {
          await cache.put(request, response.clone());
        }
        return response;
      } catch (error) {
        const fallback = await cache.match(request, { ignoreVary: true });
        if (fallback) return fallback;
        throw error;
      }
    })(),
  );
});

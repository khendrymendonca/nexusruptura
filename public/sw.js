const CACHE_NAME = "nexus-ruptura-pwa-v20261223s";

const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/styles.css",
  "/board-data.js",
  "/fx-engine.js",
  "/app.js",
  "/manifest.webmanifest",
  "/favicon.ico",
  "/assets/logo.png",
  "/assets/icon-192.png",
  "/assets/icon-512.png",
  "/assets/bg_multiverso_clean.jpg",
  "/assets/zone1_alerta.jpg",
  "/assets/zone2_ablon.jpg",
  "/assets/zone3_praga.jpg",
  "/assets/zone4_ruptura.jpg",
  "/assets/zone5_code404.jpg",
  "/assets/zone6_elisia.jpg",
  "/assets/tile0_inicio.png",
  "/assets/tile30_convergencia.png",
  "/assets/tile79_incursao.png",
  "/assets/tile80_fim.png",
  "/assets/avatar_orion.jpg",
  "/assets/avatar_nyx.jpg",
  "/assets/avatar_altair.jpg",
  "/assets/avatar_lyra.jpg",
  "/assets/avatar_firestar.jpg",
  "/assets/avatar_nebula.jpg",
  "/assets/avatar_paradox.jpg",
  "/assets/avatar_venus.jpg",
  "/assets/card_orion.jpg",
  "/assets/card_nyx.jpg",
  "/assets/card_altair.jpg",
  "/assets/card_lyra.jpg",
  "/assets/card_firestar.jpg",
  "/assets/card_nebula.jpg",
  "/assets/card_paradox.jpg",
  "/assets/card_venus.jpg",
  "/assets/cards/front_orion.png",
  "/assets/cards/front_venus.png",
  "/assets/cards/front_paradox.png",
  "/assets/cards/front_nebula.png",
  "/assets/cards/front_firestar.png",
  "/assets/cards/front_lyra.png",
  "/assets/cards/front_altair.png",
  "/assets/cards/front_nyx.png",
  "/assets/cards/back_personagens.png",
  "/assets/Rosa_semfundo.png",
  "/assets/paradoxo_semfundo.png",
  "/assets/nebula_semfundo.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_URLS.map((url) =>
          cache.add(new Request(url, { cache: "reload" })).catch(() => {})
        )
      );
      self.skipWaiting();
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // APIs e SSE nunca passam pelo cache offline
  if (url.pathname.startsWith("/api/")) return;

  const isAsset =
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/personagens/") ||
    url.pathname.startsWith("/Iradegaia/") ||
    url.pathname.startsWith("/audio/");

  if (isAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // HTML / CSS / JS: Network-first com fallback instantâneo ao cache offline
  event.respondWith(
    fetch(req)
      .then(async (res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          return res;
        }
        if (res && [502, 503, 504].includes(res.status)) {
          const cached = await caches.match(req, { ignoreSearch: true });
          if (cached) return cached;
          if (req.mode === "navigate") {
            const fallback = await caches.match("/index.html", { ignoreSearch: true });
            if (fallback) return fallback;
          }
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === "navigate") {
          const fallback = await caches.match("/index.html", { ignoreSearch: true });
          if (fallback) return fallback;
        }
        return new Response("Offline", { status: 503, statusText: "Offline" });
      })
  );
});

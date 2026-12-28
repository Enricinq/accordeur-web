// Fonctionnement hors ligne. À chaque publication, changer VERSION : le nouveau jeu de fichiers est
// téléchargé en entier puis utilisé à l'ouverture suivante.
const VERSION = 'accordeur-web-1.0';
const FILES = [
  './', 'style.css', 'app.js', 'tuner-core.js', 'audio-input.js', 'capture-worklet.js',
  'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Ne supprimer que nos propres caches : l'origine peut être partagée avec d'autres sites.
    for (const key of await caches.keys()) {
      if (key.startsWith('accordeur-web-') && key !== VERSION) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const key = event.request.mode === 'navigate' ? './' : event.request;
    return (await cache.match(key, { ignoreSearch: true })) ?? fetch(event.request);
  })());
});

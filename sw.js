// İlk açılıştan sonra internetsiz çalışır. Yeni sürüm arka planda iner, sonraki açılışta görünür.
const CACHE = 'hgb-7d982eecd6'
const FILES = ['./', 'app.js', 'moves.bin', 'female.jpg', 'rubik-latin.woff2', 'rubik-latin-ext.woff2', 'manifest.webmanifest', 'icon-192.png']
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())))
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('hgb-') && n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(e.request, { ignoreSearch: true })) || fetch(e.request)))
})

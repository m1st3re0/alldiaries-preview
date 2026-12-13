const scope = self.registration.scope;
const cachePrefix = `amethyst-dnevnik:${scope}:`;
const cacheName = `${cachePrefix}v2`;
const index = new URL('index.html', scope).href;
const film = new URL('assets/amethyst-motion.mp4', scope).href;
const assets = new Set([
  'manifest.webmanifest',
  'assets/amethyst.css',
  'assets/dashboard.css',
  'assets/glass.css',
  'assets/planner.css',
  'assets/tasks.css',
  'assets/transfer.css',
  'assets/wave-navigation.css',
  'assets/backup.js',
  'assets/glass.js?v=4',
  'assets/install.js',
  'assets/vault.js',
  'assets/privacy.js',
  'assets/privacy.css',
  'assets/overview.js',
  'assets/planner.js',
  'assets/tasks.js',
  'assets/transfer.js',
  'assets/amethyst-frost.jpg',
  'assets/amethyst-motion.mp4',
  'assets/icon-192.png',
  'assets/icon-512.png',
  'assets/apple-touch-icon.png'
].map(path => new URL(path, scope).href));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const resources = [index, ...assets].map(url => new Request(url, { cache: 'reload' }));
    await cache.addAll(resources);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(cachePrefix) && key !== cacheName)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(request, fallback) {
  try {
    const response = await fetch(request);
    if (response.status === 200 && !response.redirected) {
      try {
        const cache = await caches.open(cacheName);
        await cache.put(fallback, response.clone());
      } catch {
        // A storage error must not discard a valid network response.
      }
    }
    if (response.status < 500) return response;
    const cache = await caches.open(cacheName);
    return await cache.match(fallback) || response;
  } catch (error) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(fallback);
    if (cached) return cached;
    throw error;
  }
}

async function filmRange(request) {
  const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('range'));
  if (!range || !(range[1] || range[2])) return fetch(request);

  const cache = await caches.open(cacheName);
  const cached = await cache.match(film);
  if (!cached) return fetch(request);

  const video = await cached.blob();
  const start = range[1] ? Number(range[1]) : Math.max(0, video.size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), video.size - 1) : video.size - 1;
  if (start >= video.size || start > end) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${video.size}` }
    });
  }

  return new Response(video.slice(start, end + 1), {
    status: 206,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${video.size}`,
      'Content-Type': cached.headers.get('Content-Type') || 'video/mp4'
    }
  });
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (request.mode === 'navigate') {
    url.search = '';
    url.hash = '';
    if (url.href === scope || url.href === index) {
      event.respondWith(networkFirst(request, index));
    }
    return;
  }

  if (!assets.has(url.href)) return;
  if (request.headers.has('range')) {
    if (url.href === film) event.respondWith(filmRange(request));
    return;
  }
  event.respondWith(networkFirst(request, url.href));
});

/* Rainbow Cinema — Service Worker v7 (MEGA : import au démarrage + repli passerelle + logs) */
const CACHE_SHELL = 'rainbow-shell-v7';
const CACHE_IMGS  = 'rainbow-img-v5';
const PRECACHE = [
  './', './index.html', './style.css', './app.js', './videos.json',
  './manifest.webmanifest', './vendor/megajs.umd.js',
  './icons/icon-48.png', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];

/* Chargement de megajs AU DÉMARRAGE du SW (pas dans le handler) + repli CDN */
try {
  importScripts('./vendor/megajs.umd.js');
} catch (e) {
  try { importScripts('https://unpkg.com/megajs@1.3.10/dist/main.browser-umd.js'); }
  catch (e2) { console.error('[MEGA] impossible de charger megajs :', e2); }
}

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_SHELL).then(c => Promise.allSettled(PRECACHE.map(u => c.add(u)))));
});
self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(ks => Promise.all(
      ks.filter(k => k !== CACHE_SHELL && k !== CACHE_IMGS).map(k => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});
async function trimCache(cache, max) {
  const keys = await cache.keys();
  if (keys.length <= max) return;
  await Promise.all(keys.slice(0, keys.length - max).map(k => cache.delete(k)));
}

/* ===================== MEGA ===================== */
const megaFiles = new Map();
const MEGA_GATEWAYS = ['https://g.api.mega.co.nz/', 'https://eu.api.mega.co.nz/'];

async function getMegaFile(id, key) {
  if (!self.mega) {
    try { importScripts('./vendor/megajs.umd.js'); }
    catch { importScripts('https://unpkg.com/megajs@1.3.10/dist/main.browser-umd.js'); }
  }
  const k = id + '#' + key;
  if (megaFiles.has(k)) return megaFiles.get(k);

  const url = `https://mega.nz/file/${id}#${key}`;
  let lastErr;
  for (const gateway of MEGA_GATEWAYS) {
    try {
      const api = new self.mega.API(false, { gateway });
      api.userAgent = null;
      const f = self.mega.File.fromURL(url, { api });
      await f.loadAttributes();
      megaFiles.set(k, f);
      console.log('[MEGA] fichier prêt via', gateway, ':', f.name, f.size, 'octets');
      return f;
    } catch (e) {
      lastErr = e;
      console.warn('[MEGA] échec passerelle', gateway, ':', e.message);
    }
  }
  throw lastErr;
}

function megaType(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  return ({
    mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm',
    mov: 'video/quicktime', mkv: 'video/x-matroska', mp3: 'audio/mpeg'
  })[ext] || 'video/mp4';
}

async function handleMega(req, url) {
  const parts = url.pathname.split('/mega/')[1].split('/');
  const id = parts[0], key = parts[1];
  if (!id || !key) return new Response('URL MEGA invalide', { status: 400 });

  let file;
  try { file = await getMegaFile(id, key); }
  catch (e) {
    console.error('[MEGA] erreur :', e);
    return new Response('MEGA : ' + e.message, { status: 502 });
  }

  const size = file.size;
  let start = 0, end = size - 1, partial = false;
  const range = req.headers.get('range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      partial = true;
      if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); }
      else if (m[2]) { start = Math.max(0, size - +m[2]); }
    }
  }
  if (start >= size || start > end)
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });

  const nodeStream = file.download({ start, end, maxConnections: 1, forceHttps: true });
  const body = new ReadableStream({
    start(ctrl) {
      nodeStream.on('data', chunk => {
        try {
          ctrl.enqueue(new Uint8Array(chunk));
          if (ctrl.desiredSize !== null && ctrl.desiredSize <= 0) nodeStream.pause();
        } catch {}
      });
      nodeStream.on('end',   () => { try { ctrl.close(); } catch {} });
      nodeStream.on('error', err => { try { ctrl.error(err); } catch {} });
    },
    pull() { nodeStream.resume(); },
    cancel() { try { nodeStream.destroy(); } catch {} }
  });

  const headers = {
    'Content-Type': megaType(file.name),
    'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1),
    'Cache-Control': 'no-store'
  };
  if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return new Response(body, { status: partial ? 206 : 200, headers });
}
/* =================== fin MEGA =================== */

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  /* 1) NAVIGATION */
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE_SHELL).then(c => c.put('./', copy));
        return res;
      }).catch(() => caches.match('./').then(hit => hit || caches.match('./index.html')))
    );
    return;
  }

  /* 2) MEGA */
  if (url.origin === location.origin && url.pathname.includes('/mega/')) {
    e.respondWith(handleMega(req, url));
    return;
  }

  /* 3) MÊME ORIGINE : stale-while-revalidate */
  if (url.origin === location.origin) {
    e.respondWith(
      caches.match(req).then(hit => {
        const network = fetch(req).then(res => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE_SHELL).then(c => c.put(req, copy)); }
          return res;
        });
        return hit || network.catch(() => Response.error());
      })
    );
    return;
  }

  /* 4) IMAGES ARCHIVE.ORG */
  if (url.hostname.endsWith('archive.org') &&
      (/\.(png|jpe?g|webp)$/i.test(url.pathname) || url.pathname.includes('/services/img/'))) {
    e.respondWith(
      caches.open(CACHE_IMGS).then(async c => {
        const hit = await c.match(req, { ignoreSearch: true });
        if (hit) return hit;
        try {
          const res = await fetch(req);
          if (res.ok || res.type === 'opaque') { c.put(req, res.clone()); trimCache(c, 400); }
          return res;
        } catch { return hit || Response.error(); }
      })
    );
    return;
  }

  /* 5) TOUT LE RESTE : aucune interception */
});

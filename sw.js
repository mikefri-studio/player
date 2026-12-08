/* Rainbow Cinema — Service Worker v11 (MEGA vidéo + images cachées + alerte quota) */
const CACHE_SHELL = 'rainbow-shell-v11';
const CACHE_MEGA_IMG = 'rainbow-mega-img-v1';
const PRECACHE = [
  './', './index.html', './style.css', './app.js', './videos.json',
  './manifest.webmanifest', './vendor/megajs.umd.js',
  './icons/icon-48.png', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];

try { importScripts('./vendor/megajs.umd.js'); }
catch (e) { try { importScripts('https://unpkg.com/megajs@1.3.10/dist/main.browser-umd.js'); } catch (e2) { console.error('[MEGA] chargement impossible :', e2); } }

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_SHELL).then(c => Promise.allSettled(PRECACHE.map(u => c.add(u)))));
});
self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(
    ks.filter(k => k !== CACHE_SHELL && k !== CACHE_MEGA_IMG).map(k => caches.delete(k))
  )).then(() => self.clients.claim()));
});

/* ===================== MEGA ===================== */
const megaFiles = new Map();
const MEGA_GATEWAYS = ['https://g.api.mega.co.nz/', 'https://eu.api.mega.co.nz/'];

function broadcast(msg) {
  self.clients.matchAll({ includeUncontrolled: true, type: 'window' })
    .then(cs => cs.forEach(c => c.postMessage(msg)));
}
function classify(err) {
  const m = String(err && err.message || err);
  if (/Bandwidth limit|509/i.test(m)) return { kind: 'quota', message: m, seconds: (err && err.timeLimit) || null };
  if (/Failed to fetch|NetworkError|load failed/i.test(m)) return { kind: 'network', message: m, seconds: null };
  return { kind: 'error', message: m, seconds: null };
}

async function getMegaFile(id, key) {
  if (!self.mega) { try { importScripts('./vendor/megajs.umd.js'); } catch { importScripts('https://unpkg.com/megajs@1.3.10/dist/main.browser-umd.js'); } }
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
    } catch (e) { lastErr = e; console.warn('[MEGA] échec passerelle', gateway, ':', e.message); }
  }
  throw lastErr;
}

function megaType(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  return ({
    mp4:'video/mp4', m4v:'video/mp4', webm:'video/webm', mov:'video/quicktime', mkv:'video/x-matroska',
    mp3:'audio/mpeg', m4a:'audio/mp4', aac:'audio/aac',
    png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp',
    gif:'image/gif', avif:'image/avif', bmp:'image/bmp', svg:'image/svg+xml'
  })[ext] || 'application/octet-stream';
}

async function handleMega(req, url) {
  const parts = url.pathname.split('/mega/')[1].split('/');
  const id = parts[0], key = parts[1];
  if (!id || !key) return new Response('URL MEGA invalide', { status: 400 });

  let file;
  try { file = await getMegaFile(id, key); }
  catch (e) { const c = classify(e); broadcast({ type: 'MEGA_ERROR', ...c }); return new Response('MEGA : ' + c.message, { status: 502 }); }

  const type = megaType(file.name);
  const size = file.size;

  /* IMAGES : téléchargées une fois, mises en cache → plus jamais de 404/quota pour la vignette */
  if (type.startsWith('image/')) {
    const cache = await caches.open(CACHE_MEGA_IMG);
    const hit = await cache.match(url.href);
    if (hit) return hit;
    try {
      const buf = await file.downloadBuffer({ maxConnections: 2, forceHttps: true });
      const u8 = new Uint8Array(buf);
      const resp = new Response(u8, { status: 200, headers: {
        'Content-Type': type, 'Content-Length': String(u8.byteLength),
        'Cache-Control': 'public, max-age=31536000, immutable'
      }});
      await cache.put(url.href, resp.clone());
      return resp;
    } catch (e) { const c = classify(e); broadcast({ type: 'MEGA_ERROR', ...c }); return new Response('MEGA image : ' + c.message, { status: 502 }); }
  }

  /* VIDÉO / AUDIO : streaming avec ranges */
  let start = 0, end = size - 1;
  const range = req.headers.get('range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); }
      else if (m[2]) { start = Math.max(0, size - +m[2]); }
    }
  }
  if (start >= size || start > end)
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });

  const isFull = (start === 0 && end === size - 1);
  const nodeStream = file.download({ start, end, maxConnections: 1, forceHttps: true });
  const body = new ReadableStream({
    start(ctrl) {
      nodeStream.on('data', chunk => { try { ctrl.enqueue(new Uint8Array(chunk)); if (ctrl.desiredSize !== null && ctrl.desiredSize <= 0) nodeStream.pause(); } catch {} });
      nodeStream.on('end', () => { try { ctrl.close(); } catch {} });
      nodeStream.on('error', err => {
        const c = classify(err);
        console.error('[MEGA] erreur flux :', c.message);
        broadcast({ type: 'MEGA_ERROR', ...c });
        try { ctrl.error(err); } catch {}
      });
    },
    pull() { nodeStream.resume(); },
    cancel() { try { nodeStream.destroy(); } catch {} }
  });

  const headers = {
    'Content-Type': type, 'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1), 'Cache-Control': 'no-store'
  };
  if (!isFull) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return new Response(body, { status: isFull ? 200 : 206, headers });
}
/* =================== fin MEGA =================== */

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(res => { const copy = res.clone(); caches.open(CACHE_SHELL).then(c => c.put('./', copy)); return res; })
      .catch(() => caches.match('./').then(hit => hit || caches.match('./index.html'))));
    return;
  }
  if (url.origin === location.origin && url.pathname.includes('/mega/')) { e.respondWith(handleMega(req, url)); return; }
  if (url.origin === location.origin) {
    e.respondWith(caches.match(req).then(hit => {
      const network = fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE_SHELL).then(c => c.put(req, copy)); } return res; });
      return hit || network.catch(() => Response.error());
    }));
    return;
  }
});

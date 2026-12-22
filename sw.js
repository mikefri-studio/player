/* Rainbow Cinema — service worker.
   Relaie /drive/ID vers ton proxy (clé côté serveur). Aucun secret ici. */
const PROXY = "https://red-wave-0d6e.mikefri-app.workers.dev/"; // ou https://xxx.vercel.app/api/drive
const DRIVE_PATH = /\/drive\/([A-Za-z0-9_-]{20,})\/?$/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const m = url.pathname.match(DRIVE_PATH);
  if (!m) return;
  event.respondWith(streamDrive(req, m[1]));
});

async function streamDrive(request, fileId) {
  const headers = new Headers();
  const range = request.headers.get("range");
  if (range) headers.set("Range", range);
  let response;
  try {
    response = await fetch(PROXY + "?id=" + fileId, { method: "GET", headers, redirect: "follow", cache: "no-store" });
  } catch (err) {
    return plainText(502, "Proxy injoignable : " + err.message);
  }
  if (!response.ok) {
    let detail = "";
    try { const b = await response.clone().json(); detail = (b.error && b.error.message) || ""; } catch (_) {}
    return plainText(response.status, messageErreurDrive(response.status, detail));
  }
  return response;
}

function plainText(status, text) {
  return new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Drive-Error": "1" } });
}
function messageErreurDrive(status, detail) {
  const d = (detail || "").toLowerCase();
  if (status === 400 || d.includes("api key not valid")) return "Clé API invalide côté proxy (DRIVE_KEY).";
  if (status === 404) return "Fichier introuvable — vérifie l'ID.";
  if (status === 403) {
    if (d.includes("quota")) return "Quota Google dépassé — réessaie plus tard.";
    if (d.includes("referer") || d.includes("referrer")) return "Clé refusée pour ce site — ajuste les restrictions de la clé.";
    return "Accès refusé — fichier à partager « Tous les utilisateurs disposant du lien ».";
  }
  return "Erreur Drive (" + status + ") " + detail;
}

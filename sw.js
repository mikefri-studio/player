/* ============================================================
   RAINBOW CINEMA — sw.js
   Drive via API (optionnel, si une clé est collée ci-dessous).
   Sans clé : l'app lit Drive en direct (usercontent), le SW
   ne bloque rien et renvoie une erreur claire.
   ============================================================ */

// Optionnel : colle ta clé API Google Cloud ici (Drive API activée).
const DRIVE_API_KEY = "AIzaSyCtprMnGsoCRfqOuZLqxCCts-CdiRDkK4o";

const DRIVE_PATH = /\/drive\/([A-Za-z0-9_-]{20,})\/?$/;
const hasKey = () => DRIVE_API_KEY && !/COLLE_TA_CLE/i.test(DRIVE_API_KEY);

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
  if (!hasKey()) {
    return plainText(503, "Pas de clé API dans sw.js — la lecture directe prend le relais automatiquement.");
  }
  const api = "https://www.googleapis.com/drive/v3/files/" + fileId +
    "?alt=media&supportsAllDrives=true&key=" + encodeURIComponent(DRIVE_API_KEY);
  const headers = new Headers();
  const range = request.headers.get("range");
  if (range) headers.set("Range", range);

  let response;
  try {
    response = await fetch(api, {
      method: "GET", headers,
      referrer: self.registration.scope,
      redirect: "follow", cache: "no-store"
    });
  } catch (err) {
    return plainText(502, "Réseau indisponible : " + err.message);
  }
  if (!response.ok) {
    let detail = "";
    try { const b = await response.clone().json(); detail = (b.error && b.error.message) || ""; } catch (_) {}
    return plainText(response.status, messageErreurDrive(response.status, detail));
  }
  return response; // 200/206 tel quel : Content-Range conservé, seek OK
}

function plainText(status, text) {
  return new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Drive-Error": "1" } });
}

function messageErreurDrive(status, detail) {
  const d = (detail || "").toLowerCase();
  if (status === 400 || d.includes("api key not valid")) return "Clé API invalide — vérifie DRIVE_API_KEY dans sw.js.";
  if (status === 404) return "Fichier introuvable — vérifie l'ID.";
  if (status === 403) {
    if (d.includes("quota")) return "Quota Google dépassé — réessaie plus tard.";
    if (d.includes("referer") || d.includes("referrer")) return "Clé refusée pour ce site — ajoute https://mikefri-studio.github.io/* dans les restrictions de la clé.";
    return "Accès refusé — le fichier doit être partagé « Tous les utilisateurs disposant du lien ».";
  }
  return "Erreur Google Drive (" + status + ") " + detail;
}

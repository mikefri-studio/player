/* ============================================================
   RAINBOW CINEMA — sw.js
   Flux Google Drive + ancien worker (MEGA, cache…).
   L'ordre est important : le handler Drive est enregistré
   AVANT importScripts pour rester prioritaire sur /drive/.
   ============================================================ */

// ① Colle ta clé API Google Cloud ici (Identifiants → Clé API)
const DRIVE_API_KEY = "AIzaSyCtprMnGsoCRfqOuZLqxCCts-CdiRDkK4o";

// Capture /drive/ID quel que soit le sous-dossier du site
const DRIVE_PATH = /\/drive\/([A-Za-z0-9_-]{20,})\/?$/;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const match = url.pathname.match(DRIVE_PATH);
  if (!match) return;

  event.respondWith(streamDrive(req, match[1]));
});

async function streamDrive(request, fileId) {
  const api =
    "https://www.googleapis.com/drive/v3/files/" + fileId +
    "?alt=media&supportsAllDrives=true&key=" + encodeURIComponent(DRIVE_API_KEY);

  const headers = new Headers();
  const range = request.headers.get("range");
  if (range) headers.set("Range", range);

  let response;
  try {
    response = await fetch(api, {
      method: "GET",
      headers,
      referrer: self.registration.scope,
      redirect: "follow",
      cache: "no-store"
    });
  } catch (err) {
    return plainText(502, "Réseau indisponible : " + err.message);
  }

  if (!response.ok) {
    let detail = "";
    try {
      const body = await response.clone().json();
      detail = (body.error && body.error.message) || "";
    } catch (_) {}
    return plainText(response.status, messageErreurDrive(response.status, detail));
  }

  // 200/206 renvoyé tel quel : Content-Range + Accept-Ranges conservés,
  // donc avance/retour dans la timeline fonctionnels.
  return response;
}

function plainText(status, text) {
  return new Response(text, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Drive-Error": "1"
    }
  });
}

function messageErreurDrive(status, detail) {
  const d = (detail || "").toLowerCase();
  if (status === 400 || d.includes("api key not valid")) {
    return "Clé API invalide — vérifie DRIVE_API_KEY dans sw.js.";
  }
  if (status === 404) {
    return "Fichier introuvable — vérifie l'ID et que le fichier existe toujours.";
  }
  if (status === 403) {
    if (d.includes("quota")) return "Quota Google dépassé — réessaie plus tard.";
    if (d.includes("referer") || d.includes("referrer")) {
      return "Clé refusée pour ce site — ajoute https://mikefri-studio.github.io/* dans les restrictions de la clé.";
    }
    return "Accès refusé — le fichier doit être partagé « Tous les utilisateurs disposant du lien ».";
  }
  return "Erreur Google Drive (" + status + ") " + detail;
}

/* ② Ton ancien service worker renommé sw-mega.js.
   Importé APRÈS : ses handlers (MEGA, cache) restent actifs,
   Drive garde la priorité. S'il est absent, Drive fonctionne quand même. */
try {
  importScripts("./sw-mega.js");
} catch (err) {
  console.warn("[sw] sw-mega.js absent ou incompatible — legacy désactivé.", err);
}

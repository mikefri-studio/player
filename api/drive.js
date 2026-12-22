export const config = { runtime: "edge" };
export default async function handler(req) {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Range",
    "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length"
  };
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const u = new URL(req.url);
  const id = u.searchParams.get("id");
  if (!id) return new Response("id requis", { status: 400, headers: cors });
  const base = "https://www.googleapis.com/drive/v3/files/" + id;
  const key = process.env.DRIVE_KEY;
  if (u.searchParams.get("meta")) {
    const up = await fetch(base + "?fields=name,size,videoMediaMetadata&supportsAllDrives=true&key=" + key);
    return new Response(await up.text(), { status: up.status, headers: { ...cors, "Content-Type": "application/json" } });
  }
  const h = {}; const r = req.headers.get("range"); if (r) h.Range = r;
  const up = await fetch(base + "?alt=media&supportsAllDrives=true&key=" + key, { headers: h, redirect: "follow" });
  const out = new Headers(up.headers);
  for (const [k, v] of Object.entries(cors)) out.set(k, v);
  return new Response(up.body, { status: up.status, headers: out });
}

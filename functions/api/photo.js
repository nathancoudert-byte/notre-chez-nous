import { json, autorise, preflight } from "../../lib/commun.js";

// Photos ajoutées à la main, rangées dans le stockage KV de Cloudflare.
export async function onRequest({ request: req, env }) {
  if (req.method === "OPTIONS") return preflight();
  const url = new URL(req.url);
  if (req.method === "GET") {
    const id = url.searchParams.get("id") || "";
    if (!/^[a-z0-9]{10,40}$/.test(id)) return new Response("", { status: 404 });
    const r = await env.DB.getWithMetadata("photo:" + id, { type: "arrayBuffer" });
    if (!r || !r.value) return new Response("", { status: 404 });
    return new Response(r.value, {
      headers: { "content-type": (r.metadata && r.metadata.type) || "image/jpeg", "cache-control": "public, max-age=31536000, immutable" },
    });
  }
  if (req.method !== "POST") return json({ error: "methode" }, 405);
  if (!autorise(req, env)) return json({ error: "code" }, 401);
  const type = (req.headers.get("content-type") || "").split(";")[0].trim();
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return json({ error: "type" }, 415);
  const buf = await req.arrayBuffer();
  if (buf.byteLength > 3000000) return json({ error: "trop lourd" }, 413);
  const voulu = url.searchParams.get("id") || "";
  const id = /^[a-z0-9]{10,40}$/.test(voulu) ? voulu : crypto.randomUUID().replace(/-/g, "");
  await env.DB.put("photo:" + id, buf, { metadata: { type } });
  return json({ url: "/api/photo?id=" + id });
}

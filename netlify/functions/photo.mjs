import { getStore } from "@netlify/blobs";
import { json, autorise } from "./_commun.mjs";

export const config = { path: "/api/photo" };

export default async (req) => {
  const store = getStore({ name: "photos" });
  if (req.method === "GET") {
    const id = new URL(req.url).searchParams.get("id") || "";
    if (!/^[a-z0-9]{10,40}$/.test(id)) return new Response("", { status: 404 });
    const r = await store.getWithMetadata(id, { type: "arrayBuffer" });
    if (!r) return new Response("", { status: 404 });
    return new Response(r.data, {
      headers: { "content-type": r.metadata?.type || "image/jpeg", "cache-control": "public, max-age=31536000, immutable" },
    });
  }
  if (req.method !== "POST") return json({ error: "methode" }, 405);
  if (!autorise(req)) return json({ error: "code" }, 401);
  const type = (req.headers.get("content-type") || "").split(";")[0].trim();
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return json({ error: "type" }, 415);
  const buf = await req.arrayBuffer();
  if (buf.byteLength > 3_000_000) return json({ error: "trop lourd" }, 413);
  const id = crypto.randomUUID().replace(/-/g, "");
  await store.set(id, buf, { metadata: { type } });
  return json({ url: "/api/photo?id=" + id });
};

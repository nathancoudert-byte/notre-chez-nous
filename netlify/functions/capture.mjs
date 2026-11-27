import { json, autorise } from "./_commun.mjs";

export const config = { path: "/api/capture" };

// Lit une capture d'écran de page produit (envoyée par l'appli) avec l'IA de Netlify :
// renvoie le nom, le prix et le cadre de la photo du produit dans l'image.
const MODELES = ["claude-sonnet-4-5", "claude-haiku-4-5", "claude-3-5-haiku-latest"];

function tailleJpeg(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc3) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

function consigne(t) {
  const dim = t ? "L'image fait " + t.w + " pixels de large et " + t.h + " pixels de haut. " : "";
  return (
    "Voici une capture d'écran d'une page produit d'un site marchand (téléphone ou ordinateur), ou une simple photo de produit. " + dim +
    "Repère le produit PRINCIPAL de la page. Ignore les encarts sponsorisés, publicités, bandeaux, produits recommandés ou similaires. " +
    'Réponds uniquement par un objet JSON avec les clés : "name" (nom court du produit principal, ou null), ' +
    '"price" (prix actuel du produit principal en euros, nombre, ou null s\'il n\'est pas visible ; s\'il y a un prix barré et un prix réduit, prends le réduit ; jamais le prix d\'un encart sponsorisé), ' +
    '"box" (rectangle en PIXELS {"x":..,"y":..,"w":..,"h":..}, coin haut-gauche, qui entoure UNIQUEMENT la grande photo du produit principal, au plus serré : ' +
    "aucun texte, titre, prix, note, bouton, logo ni autre image dedans ; null si cette photo n'est pas visible). Rien d'autre."
  );
}

export default async (req) => {
  const cle = process.env.ANTHROPIC_API_KEY;
  const base = (process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/$/, "");
  if (req.method === "GET") return json({ disponible: !!cle });
  if (!autorise(req)) return json({ error: "code" }, 401);
  if (req.method !== "POST") return json({ error: "methode" }, 405);
  if (!cle) return json({ error: "lecture des captures indisponible" }, 503);

  const type = (req.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return json({ error: "type" }, 415);
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length > 4_000_000) return json({ error: "image trop lourde" }, 413);
  const t = type === "image/jpeg" ? tailleJpeg(buf) : null;

  let dernier = "";
  for (const model of MODELES) {
    const r = await fetch(base + "/v1/messages", {
      method: "POST",
      headers: { "x-api-key": cle, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model,
        max_tokens: 300,
        messages: [{ role: "user", content: [
          { type: "image", source: { type: "base64", media_type: type, data: buf.toString("base64") } },
          { type: "text", text: consigne(t) },
        ] }],
      }),
    });
    if (!r.ok) { dernier = r.status + " " + (await r.text()).slice(0, 200); continue; }
    const d = await r.json();
    const texte = (d.content || []).map((c) => c.text || "").join("");
    const m = texte.match(/\{[\s\S]*\}/);
    try {
      const o = JSON.parse(m[0]);
      const b = o.box || {};
      let box = [b.x, b.y, b.w, b.h].every((v) => typeof v === "number" && isFinite(v)) ? { x: b.x, y: b.y, w: b.w, h: b.h } : null;
      if (box && t && (box.w > 1 || box.h > 1)) box = { x: box.x / t.w, y: box.y / t.h, w: box.w / t.w, h: box.h / t.h };
      if (box && (box.w <= 0 || box.h <= 0 || box.w > 1.01 || box.h > 1.01)) box = null;
      const prix = typeof o.price === "number" ? o.price : parseFloat(String(o.price || "").replace(",", "."));
      return json({
        name: typeof o.name === "string" ? o.name.slice(0, 200) : null,
        price: isFinite(prix) && prix > 0 ? Math.round(prix * 100) / 100 : null,
        box,
        model,
      });
    } catch {
      return json({ error: "capture illisible" }, 502);
    }
  }
  return json({ error: "lecture des captures indisponible", detail: dernier }, 503);
};

import { json, autorise, preflight } from "../../lib/commun.js";

// Lit une capture d'écran de page produit avec l'IA gratuite de Cloudflare (Workers AI) :
// renvoie le nom, le prix et le cadre de la photo du produit dans l'image.

function tailleJpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    const len = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xc0 && m <= 0xc3) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
    i += 2 + len;
  }
  return null;
}

function base64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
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

function lire(texte, t) {
  const m = String(texte || "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  const o = JSON.parse(m[0]);
  const b = o.box || {};
  let box = [b.x, b.y, b.w, b.h].every((v) => typeof v === "number" && isFinite(v)) ? { x: b.x, y: b.y, w: b.w, h: b.h } : null;
  if (box && t && (box.w > 1 || box.h > 1 || box.x > 1 || box.y > 1)) box = { x: box.x / t.w, y: box.y / t.h, w: box.w / t.w, h: box.h / t.h };
  if (box && (box.w <= 0 || box.h <= 0 || box.w > 1.01 || box.h > 1.01)) box = null;
  const prix = typeof o.price === "number" ? o.price : parseFloat(String(o.price || "").replace(",", "."));
  return {
    name: typeof o.name === "string" ? o.name.slice(0, 200) : null,
    price: isFinite(prix) && prix > 0 ? Math.round(prix * 100) / 100 : null,
    box,
  };
}

const texteDe = (r) => (typeof r === "string" ? r : r && (typeof r.response === "string" ? r.response : JSON.stringify(r.response || r)));

export async function onRequest({ request: req, env }) {
  if (req.method === "OPTIONS") return preflight();
  if (req.method === "GET") return json({ disponible: !!env.AI });
  if (!autorise(req, env)) return json({ error: "code" }, 401);
  if (req.method !== "POST") return json({ error: "methode" }, 405);
  if (!env.AI) return json({ error: "lecture des captures indisponible" }, 503);

  const type = (req.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return json({ error: "type" }, 415);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > 4000000) return json({ error: "image trop lourde" }, 413);
  const t = type === "image/jpeg" ? tailleJpeg(bytes) : null;
  const question = consigne(t);
  const erreurs = [];

  // 1) Llama 4 Scout (images en data URL)
  try {
    const r = await env.AI.run("@cf/meta/llama-4-scout-17b-16e-instruct", {
      messages: [{ role: "user", content: [
        { type: "text", text: question },
        { type: "image_url", image_url: { url: "data:" + type + ";base64," + base64(bytes) } },
      ] }],
      max_tokens: 300,
    });
    const o = lire(texteDe(r), t);
    if (o) return json({ ...o, model: "llama-4-scout" });
    erreurs.push("scout: réponse sans JSON");
  } catch (e) { erreurs.push("scout: " + String(e && e.message || e).slice(0, 150)); }

  // 2) Llama 3.2 Vision (demande d'accepter la licence une fois)
  for (let essai = 0; essai < 2; essai++) {
    try {
      const r = await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", { prompt: question, image: Array.from(bytes), max_tokens: 300 });
      const o = lire(texteDe(r), t);
      if (o) return json({ ...o, model: "llama-3.2-vision" });
      erreurs.push("llama32: réponse sans JSON");
      break;
    } catch (e) {
      const msg = String(e && e.message || e);
      erreurs.push("llama32: " + msg.slice(0, 150));
      if (essai === 0 && /agree|licen/i.test(msg)) { try { await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", { prompt: "agree" }); } catch (_) {} continue; }
      break;
    }
  }
  return json({ error: "capture illisible", detail: erreurs }, 502);
}

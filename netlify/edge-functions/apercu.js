// Version "edge" : tourne sur le serveur Netlify le plus proche de la personne (Europe pour vous),
// ce qui évite les sites qui refusent les visites venant des États-Unis.
const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
const autorise = (req) => {
  const code = Netlify.env.get("CODE_ACCES");
  return !code || req.headers.get("x-code") === code;
};

export const config = { path: "/api/apercu" };

// Lit une page produit et renvoie { title, image, price, currency, site }.
// Sources, dans l'ordre : données produit JSON-LD, balises Open Graph / meta, balise <title>.

const ENTITES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", euro: "€" };
const decode = (s) =>
  String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();

function metas(html) {
  const out = {};
  for (const tag of html.match(/<meta\s[^>]*>/gi) || []) {
    const a = {};
    for (const m of tag.matchAll(/([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) a[m[1].toLowerCase()] = m[3] ?? m[4];
    const key = (a.property || a.name || a.itemprop || "").toLowerCase();
    if (key && a.content != null && out[key] == null) out[key] = decode(a.content);
  }
  for (const m of html.matchAll(/<[^>]+itemprop=["']price["'][^>]*>/gi)) {
    const c = m[0].match(/content=["']([^"']+)["']/i);
    if (c && out.price == null) out.price = c[1];
  }
  return out;
}

function produitJsonLd(html) {
  const trouves = [];
  const visiter = (n) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visiter);
    const t = n["@type"];
    if (t === "Product" || (Array.isArray(t) && t.includes("Product")) || t === "ProductGroup") trouves.push(n);
    if (n["@graph"]) visiter(n["@graph"]);
    if (n.mainEntity) visiter(n.mainEntity);
  };
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visiter(JSON.parse(m[1].trim())); } catch { /* bloc illisible : on passe */ }
  }
  return trouves[0] || null;
}

function prixOffre(o) {
  if (!o) return null;
  if (Array.isArray(o)) { for (const x of o) { const p = prixOffre(x); if (p) return p; } return null; }
  const brut = o.price ?? o.lowPrice ?? o.priceSpecification?.price ?? (Array.isArray(o.priceSpecification) ? o.priceSpecification[0]?.price : undefined);
  if (brut == null) return o.offers ? prixOffre(o.offers) : null;
  return { price: brut, currency: o.priceCurrency || o.priceSpecification?.priceCurrency };
}

const nombre = (v) => {
  if (v == null) return null;
  let s = String(v).replace(/[^\d.,]/g, "");
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else s = s.replace(",", ".");
  const n = parseFloat(s);
  return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

const imageDe = (v) => {
  if (!v) return null;
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return imageDe(v[0]);
  return v.url || v.contentUrl || null;
};

function interdit(host) {
  const h = host.toLowerCase();
  return h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^[\d.]+$/.test(h) || h.includes(":") || !h.includes(".");
}

export default async (req) => {
  if (!autorise(req)) return json({ error: "code" }, 401);
  let cible;
  try { cible = new URL(new URL(req.url).searchParams.get("url") || ""); } catch { return json({ error: "lien invalide" }, 400); }
  if (!/^https?:$/.test(cible.protocol) || interdit(cible.hostname)) return json({ error: "lien invalide" }, 400);

  let res;
  try {
    res = await fetch(cible, {
      redirect: "follow",
      signal: AbortSignal.timeout(9000),
      headers: {
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        accept: "text/html,application/xhtml+xml",
        "accept-language": "fr-FR,fr;q=0.9,en;q=0.6",
      },
    });
  } catch {
    return json({ error: "site injoignable" }, 502);
  }
  if (!res.ok) return json({ error: "le site refuse la lecture", status: res.status }, 502);

  const html = (await res.text()).slice(0, 3_000_000);
  const base = res.url || cible.href;
  const m = metas(html);
  const p = produitJsonLd(html);

  const offre = p ? prixOffre(p.offers) : null;
  const prix = nombre(offre?.price) ?? nombre(m["product:price:amount"]) ?? nombre(m["og:price:amount"]) ?? nombre(m.price);
  const devise = offre?.currency || m["product:price:currency"] || m["og:price:currency"] || m.pricecurrency || (prix ? "EUR" : null);

  let image = m["og:image"] || m["og:image:secure_url"] || m["twitter:image"] || imageDe(p?.image);
  try { if (image) image = new URL(decode(image), base).href.replace(/^http:\/\//i, "https://"); } catch { image = null; }

  const titreBalise = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titre = decode(p?.name || m["og:title"] || m["twitter:title"] || (titreBalise ? titreBalise[1] : "")).slice(0, 200) || null;

  if (!prix && !image) return json({ error: "photo et prix introuvables sur cette page" }, 502);

  return json(
    { title: titre, image: image || null, price: prix, currency: devise, site: new URL(base).hostname.replace(/^www\./, "") },
    200,
    { "cache-control": "public, max-age=3600" }
  );
};

// Outils communs aux fonctions Cloudflare Pages de la liste.
export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-code",
};

export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS, ...extra },
  });

export const preflight = () => new Response(null, { status: 204, headers: CORS });

// Si la variable CODE_ACCES est définie sur Cloudflare, chaque appel doit l'envoyer.
export const autorise = (req, env) => {
  const code = env.CODE_ACCES;
  return !code || req.headers.get("x-code") === code;
};

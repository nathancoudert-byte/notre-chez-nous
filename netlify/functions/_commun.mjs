export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });

// Si la variable CODE_ACCES est définie sur Netlify, chaque appel doit l'envoyer.
export const autorise = (req) => {
  const code = process.env.CODE_ACCES;
  return !code || req.headers.get("x-code") === code;
};

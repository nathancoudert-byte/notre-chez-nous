import { getStore } from "@netlify/blobs";
import { json, autorise } from "./_commun.mjs";

export const config = { path: "/api/liste" };

const txt = (v, max) => (typeof v === "string" ? v.slice(0, max) : undefined);
const httpsUrl = (v) => (typeof v === "string" && /^https:\/\//i.test(v) ? v.slice(0, 2000) : undefined);
const photoUrl = (v) =>
  typeof v === "string" && (/^\/api\/photo\?id=[a-z0-9]{10,40}$/.test(v) || /^https:\/\//i.test(v)) ? v.slice(0, 2000) : undefined;

function nettoyer(it) {
  if (!it || typeof it.id !== "string" || typeof it.name !== "string" || typeof it.room !== "string") return null;
  const out = {
    id: it.id.slice(0, 40),
    room: it.room.slice(0, 40),
    name: it.name.slice(0, 160),
    qty: Math.max(1, Math.min(999, parseInt(it.qty, 10) || 1)),
    prio: [1, 2, 3].includes(it.prio) ? it.prio : 2,
  };
  if (it.done) out.done = true; if (Number.isInteger(it.order) && it.order >= 0) out.order = Math.min(it.order, 100000);
  if (it.by === "N" || it.by === "M") out.by = it.by;
  if (it.added === "N" || it.added === "M") out.added = it.added;
  if (typeof it.price === "number" && isFinite(it.price) && it.price >= 0) out.price = Math.round(it.price * 100) / 100;
  const note = txt(it.note, 500); if (note) out.note = note;
  const pt = txt(it.ptitle, 200); if (pt) out.ptitle = pt;
  const photo = photoUrl(it.photo); if (photo) out.photo = photo;
  if (Array.isArray(it.links)) {
    const l = it.links.map(httpsUrl).filter(Boolean).slice(0, 10);
    if (l.length) out.links = l;
  }
  return out;
}

export default async (req) => {
  if (!autorise(req)) return json({ error: "code" }, 401);
  const store = getStore({ name: "demenagement", consistency: "strong" });
  let st = await store.get("state", { type: "json" });

  if (req.method === "GET") return json({ state: st });
  if (req.method !== "POST") return json({ error: "methode" }, 405);

  let body;
  try { body = await req.json(); } catch { return json({ error: "json" }, 400); }

  if (body.op === "init") {
    if (!st && body.state && Array.isArray(body.state.items)) {
      st = {
        rev: 1,
        rooms: (body.state.rooms || []).filter((r) => r && typeof r.id === "string" && typeof r.name === "string")
          .map((r) => ({ id: r.id.slice(0, 40), name: r.name.slice(0, 80), art: String(r.art || "autre").slice(0, 20) })),
        items: body.state.items.map(nettoyer).filter(Boolean),
      };
      await store.setJSON("state", st);
    }
    return json({ state: st });
  }
  if (!st) return json({ error: "vide" }, 409);

  switch (body.op) {
    case "item": {
      const it = nettoyer(body.item);
      if (!it) return json({ error: "article" }, 400);
      const i = st.items.findIndex((x) => x.id === it.id);
      if (i >= 0) st.items[i] = it; else st.items.push(it);
      break;
    }
    case "order": { const ids = Array.isArray(body.ids) ? body.ids.slice(0, 1000) : []; ids.forEach((id, n) => { const x = st.items.find((y) => y.id === id); if (x) x.order = n; }); break; } case "delItem":
      st.items = st.items.filter((x) => x.id !== body.id);
      break;
    case "room": {
      const r = body.room;
      if (!r || typeof r.id !== "string" || typeof r.name !== "string") return json({ error: "piece" }, 400);
      const rr = { id: r.id.slice(0, 40), name: r.name.slice(0, 80), art: String(r.art || "autre").slice(0, 20) };
      const i = st.rooms.findIndex((x) => x.id === rr.id);
      if (i >= 0) st.rooms[i] = rr; else st.rooms.push(rr);
      break;
    }
    case "delRoom":
      st.rooms = st.rooms.filter((x) => x.id !== body.id);
      st.items = st.items.filter((x) => x.room !== body.id);
      break;
    default:
      return json({ error: "op" }, 400);
  }
  st.rev = (st.rev || 0) + 1;
  await store.setJSON("state", st);
  return json({ state: st });
};

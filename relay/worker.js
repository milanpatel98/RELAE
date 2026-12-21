// Relae relay — Cloudflare Worker. Stateless: it keeps no messages.
// An encrypted file waits in KV only until the other device picks it up
// (then it is deleted) and expires after one hour regardless.
//
//   POST /send          { sub, data }       -> sends one Web Push
//   POST /blob          <encrypted bytes>   -> { id }
//   GET  /blob/:id                          -> bytes, then deleted
//
// Messages and files are end-to-end encrypted on the devices; the relay never
// sees what is inside. Needs: KV binding FILES, secret VAPID (JSON).
import { sendPush } from "./webpush.js";

const ORIGINS = [/^https:\/\/milanpatel98\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const MAX_FILE = 25 * 1024 * 1024;

const cors = (origin) => ({
  "Access-Control-Allow-Origin": origin && ORIGINS.some((r) => r.test(origin)) ? origin : "https://milanpatel98.github.io",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
});
const json = (o, status, h) => new Response(JSON.stringify(o), { status, headers: { ...h, "Content-Type": "application/json" } });

export default {
  async fetch(req, env) {
    const h = cors(req.headers.get("Origin"));
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
    const path = new URL(req.url).pathname;
    const vapidKeys = typeof env.VAPID === "string" ? JSON.parse(env.VAPID) : env.VAPID;
    const vapid = { ...vapidKeys, subject: "mailto:relae@patron.ltd" };

    try {
      if (req.method === "POST" && path === "/send") {
        const { sub, data } = await req.json();
        if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth || typeof data !== "string") return json({ error: "bad request" }, 400, h);
        if (!/^https:\/\//.test(sub.endpoint) || data.length > 3000) return json({ error: "bad request" }, 400, h);
        const status = await sendPush(sub, data, vapid);
        return json({ status, gone: status === 404 || status === 410 }, status < 300 ? 200 : 502, h);
      }

      if (req.method === "POST" && path === "/blob") {
        const bytes = await req.arrayBuffer();
        if (bytes.byteLength > MAX_FILE) return json({ error: "too big" }, 413, h);
        const id = crypto.randomUUID().replace(/-/g, "");
        await env.FILES.put(id, bytes, { expirationTtl: 3600 });
        return json({ id }, 200, h);
      }

      const m = path.match(/^\/blob\/([a-f0-9]{32})$/);
      if (req.method === "GET" && m) {
        const bytes = await env.FILES.get(m[1], "arrayBuffer");
        if (!bytes) return json({ error: "gone" }, 404, h);
        await env.FILES.delete(m[1]);
        return new Response(bytes, { headers: { ...h, "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
      }

      if (path === "/") return json({ ok: true, vapid: vapidKeys.publicKey }, 200, h);
      return json({ error: "not found" }, 404, h);
    } catch (e) {
      return json({ error: String(e) }, 500, h);
    }
  },
};

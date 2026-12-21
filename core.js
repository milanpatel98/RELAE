/* Relae core — shared by the app and the service worker (classic script).
   Everything stays on the device: who you're paired with, and the one last message. */
(function (G) {
  const RELAY = "https://relae.patelmilan.workers.dev"; // set at deploy
  const VAPID = "BO_hvy46iiKGhC8kzRvghbd2fJArmszPZtdbFPdOPbbQBwkaZhhMG8mstBPWl0Uc1zdD_IBxkyVKyC21ST2eI1k";
  const te = new TextEncoder(), td = new TextDecoder();

  /* ---------- bytes ---------- */
  const b64u = {
    enc(buf) {
      const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      let s = "";
      for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
      return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    },
    dec(str) {
      const s = str.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(s + "===".slice((s.length + 3) % 4));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    },
  };
  const rid = (n) => b64u.enc(crypto.getRandomValues(new Uint8Array(n)));

  /* ---------- tiny IndexedDB key/value ---------- */
  let dbp;
  function db() {
    return (dbp ||= new Promise((res, rej) => {
      const r = indexedDB.open("relae", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction("kv", mode), s = t.objectStore("kv");
      const r = fn(s);
      t.oncomplete = () => res(r && "result" in r ? r.result : undefined);
      t.onerror = () => rej(t.error);
    });
  }
  const kv = {
    get: (k) => tx("readonly", (s) => s.get(k)),
    set: (k, v) => tx("readwrite", (s) => s.put(v, k)),
    del: (k) => tx("readwrite", (s) => s.delete(k)),
  };

  /* ---------- end-to-end encryption (AES-GCM, one key per pair) ---------- */
  const newKey = () => b64u.enc(crypto.getRandomValues(new Uint8Array(32)));
  const imp = (k) => crypto.subtle.importKey("raw", b64u.dec(k), "AES-GCM", false, ["encrypt", "decrypt"]);
  async function seal(keyB64, bytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await imp(keyB64), bytes));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv); out.set(ct, 12);
    return out;
  }
  async function open(keyB64, bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.subarray(0, 12) }, await imp(keyB64), b.subarray(12)));
  }
  const sealJSON = async (k, o) => b64u.enc(await seal(k, te.encode(JSON.stringify(o))));
  const openJSON = async (k, s) => JSON.parse(td.decode(await open(k, b64u.dec(s))));

  /* ---------- relay ---------- */
  async function relay(path, opts) {
    const r = await fetch(RELAY + path, opts);
    if (!r.ok && r.status !== 502) throw new Error("relay " + r.status);
    return r;
  }
  // Send one sealed note to a peer: envelope {v, f (my id), c (ciphertext)}
  async function post(peer, myId, inner) {
    const data = JSON.stringify({ v: 1, f: myId, c: await sealJSON(peer.key, inner) });
    const r = await relay("/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sub: peer.sub, data }) });
    const j = await r.json();
    if (j.gone) throw Object.assign(new Error("gone"), { gone: true });
    if (j.status >= 300) throw new Error("push " + j.status);
    return true;
  }
  async function putBlob(keyB64, bytes) {
    const body = await seal(keyB64, bytes);
    const r = await relay("/blob", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });
    return (await r.json()).id;
  }
  async function getBlob(keyB64, id) {
    const r = await fetch(RELAY + "/blob/" + id);
    if (!r.ok) throw new Error("gone");
    return open(keyB64, await r.arrayBuffer());
  }

  /* ---------- this device ---------- */
  function deviceKind() {
    const ua = navigator.userAgent;
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "tablet";
    if (/iPhone|Android.+Mobile/.test(ua)) return "phone";
    if (/Android/.test(ua)) return "tablet";
    return "pc";
  }
  function defaultName() {
    const ua = navigator.userAgent;
    const k = deviceKind();
    if (k === "phone") return /iPhone/.test(ua) ? "iPhone" : "Phone";
    if (k === "tablet") return /Android/.test(ua) ? "Tablet" : "iPad";
    return /Windows/.test(ua) ? "Windows PC" : /Mac/.test(ua) ? "Mac" : "Computer";
  }
  async function me() {
    let m = await kv.get("me");
    if (!m) { m = { id: rid(9), name: defaultName(), kind: deviceKind() }; await kv.set("me", m); }
    return m;
  }
  const peers = async () => (await kv.get("peers")) || [];
  const setPeers = (p) => kv.set("peers", p);

  async function subscribe(reg) {
    let s = await reg.pushManager.getSubscription();
    if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u.dec(VAPID) });
    const j = s.toJSON();
    return { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } };
  }

  /* ---------- receiving (used by the service worker) ---------- */
  // Returns { type, peer, msg } after updating local state.
  async function receive(raw) {
    const env = JSON.parse(raw);
    const list = await peers();
    let peer = list.find((p) => p.id === env.f);
    let inner;
    if (peer) inner = await openJSON(peer.key, env.c);
    else {
      // a new device answering our QR code
      const pend = await kv.get("pending");
      if (!pend || Date.now() > pend.until) throw new Error("unknown sender");
      inner = await openJSON(pend.key, env.c);
      if (inner.t !== "hello") throw new Error("unexpected");
      peer = { id: env.f, key: pend.key };
    }
    if (inner.t === "hello") {
      const fresh = !list.some((p) => p.id === env.f);
      Object.assign(peer, { name: inner.name, kind: inner.kind, sub: inner.sub, added: peer.added || Date.now() });
      await setPeers([...list.filter((p) => p.id !== peer.id), peer]);
      return { type: fresh ? "paired" : "updated", peer };
    }
    if (inner.t === "bye") {
      await setPeers(list.filter((p) => p.id !== peer.id));
      return { type: "unpaired", peer };
    }
    if (inner.t === "msg") {
      const last = { dir: "in", peer: peer.id, peerName: peer.name, peerKind: peer.kind, ts: inner.ts || Date.now(), kind: inner.kind, text: inner.text || "" };
      if (inner.blob) {
        const bytes = await getBlob(peer.key, inner.blob);
        if (inner.kind === "text") last.text = td.decode(bytes);
        else last.file = { name: inner.name, mime: inner.mime, size: inner.size, blob: new Blob([bytes], { type: inner.mime || "application/octet-stream" }) };
      }
      await kv.set("last", last);
      return { type: "msg", peer, msg: last };
    }
    throw new Error("unknown note");
  }

  /* ---------- sending ---------- */
  // item: { text } or { file: File }. Returns list of peer names that got it.
  async function send(item, targetIds) {
    const m = await me();
    const list = await peers();
    const targets = list.filter((p) => targetIds.includes(p.id));
    if (!targets.length) throw new Error("Pick a device to send to");
    const ts = Date.now();
    const results = await Promise.allSettled(targets.map(async (p) => {
      let inner;
      if (item.file) {
        const bytes = new Uint8Array(await item.file.arrayBuffer());
        const id = await putBlob(p.key, bytes);
        const kind = /^image\//.test(item.file.type) ? "image" : "file";
        inner = { t: "msg", ts, kind, name: item.file.name || "file", mime: item.file.type, size: item.file.size, blob: id };
      } else if (te.encode(item.text).length > 1600) {
        inner = { t: "msg", ts, kind: "text", blob: await putBlob(p.key, te.encode(item.text)) };
      } else inner = { t: "msg", ts, kind: "text", text: item.text };
      try { await post(p, m.id, inner); }
      catch (e) {
        if (e.gone) { p.gone = true; await setPeers(list); }
        throw e;
      }
      return p;
    }));
    const ok = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
    if (!ok.length) throw results[0].reason;
    const last = { dir: "out", peers: ok.map((p) => p.id), peerName: ok.map((p) => p.name).join(", "), ts, kind: item.file ? (/^image\//.test(item.file.type) ? "image" : "file") : "text", text: item.text || "" };
    if (item.file) last.file = { name: item.file.name, mime: item.file.type, size: item.file.size, blob: item.file };
    await kv.set("last", last);
    return { last, failed: targets.length - ok.length };
  }

  /* ---------- pairing ---------- */
  // Shower: make an offer, park it (encrypted) on the relay, return the QR link.
  async function makeOffer(appUrl) {
    const m = await me();
    const key = newKey();
    const offer = { id: m.id, name: m.name, kind: m.kind, sub: m.sub };
    const id = await putBlob(key, te.encode(JSON.stringify(offer)));
    await kv.set("pending", { key, until: Date.now() + 60 * 60 * 1000 });
    return appUrl.split("#")[0] + "#p=" + id + "." + key;
  }
  // Scanner: read the link, fetch the offer, say hello.
  async function acceptOffer(link) {
    const mm = String(link).match(/#p=([a-f0-9]{32})\.([A-Za-z0-9_-]{43})/);
    if (!mm) throw new Error("That isn't a Relae code");
    const [, id, key] = mm;
    const offer = JSON.parse(td.decode(await getBlob(key, id)));
    const m = await me();
    if (offer.id === m.id) throw new Error("That's this device's own code");
    const peer = { id: offer.id, name: offer.name, kind: offer.kind, sub: offer.sub, key, added: Date.now() };
    const list = await peers();
    await setPeers([...list.filter((p) => p.id !== peer.id), peer]);
    await post(peer, m.id, { t: "hello", name: m.name, kind: m.kind, sub: m.sub });
    return peer;
  }
  async function unpair(peerId) {
    const m = await me();
    const list = await peers();
    const p = list.find((x) => x.id === peerId);
    await setPeers(list.filter((x) => x.id !== peerId));
    if (p) post(p, m.id, { t: "bye" }).catch(() => {});
  }
  // Tell everyone our new name / push address
  async function announce() {
    const m = await me();
    const list = await peers();
    await Promise.allSettled(list.map((p) => post(p, m.id, { t: "hello", name: m.name, kind: m.kind, sub: m.sub })));
  }

  G.Relae = { RELAY, b64u, kv, me, peers, setPeers, subscribe, receive, send, makeOffer, acceptOffer, unpair, announce, deviceKind };
})(self);

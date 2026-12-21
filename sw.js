/* Relae service worker: keeps the app working offline and receives messages
   in the background, even when the window is closed. */
importScripts("./core.js");
const V = "relae-v1";
const SHELL = ["./", "./index.html", "./app.css", "./app.js", "./core.js", "./manifest.webmanifest",
  "./assets/logo.png", "./assets/wordmark.png", "./assets/inter.woff2", "./icons/icon-192.png", "./icons/badge.png", "./lib/qrcode.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  // Share to Relae from other apps (Windows / Android share sheet)
  if (e.request.method === "POST" && u.origin === location.origin && u.searchParams.has("share")) {
    e.respondWith((async () => {
      const f = await e.request.formData();
      const file = f.get("file");
      const text = [f.get("title"), f.get("text"), f.get("url")].filter(Boolean).join(" ");
      await Relae.kv.set("shared", { text, file: file && file.size ? file : null });
      return Response.redirect("./?shared=1", 303);
    })());
    return;
  }
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  // network first so updates land, cache as a fallback
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const c = r.clone(); caches.open(V).then((ca) => ca.put(e.request, c)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

async function tellApp(msg) {
  const cs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  cs.forEach((c) => c.postMessage(msg));
  return cs.some((c) => c.focused || c.visibilityState === "visible");
}
const ICON = "./icons/icon-192.png", BADGE = "./icons/badge.png";
const kindWord = { image: "Photo", file: "File" };

self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    let r;
    try { r = await Relae.receive(e.data ? e.data.text() : "{}"); }
    catch (err) {
      return self.registration.showNotification("Relae", { body: "A message couldn't be opened. Pair again if this keeps happening.", icon: ICON, badge: BADGE, tag: "relae" });
    }
    const visible = await tellApp({ relae: r.type, peer: r.peer && r.peer.name });
    if (r.type === "msg") {
      const m = r.msg;
      const body = m.kind === "text" ? m.text.slice(0, 240) : `${kindWord[m.kind]}: ${m.file.name}`;
      if (visible) {
        // app is on screen: still required to show something; keep it quiet
        return self.registration.showNotification(m.peerName, { body, icon: ICON, badge: BADGE, tag: "relae", silent: true, renotify: false });
      }
      const actions = m.kind === "text" ? [{ action: "copy", title: "Copy" }, { action: "open", title: "Open" }] : [{ action: "open", title: "Open" }];
      return self.registration.showNotification(m.peerName, { body, icon: ICON, badge: BADGE, tag: "relae", renotify: true, requireInteraction: false, actions, data: { copy: m.kind === "text" } });
    }
    if (r.type === "paired") return self.registration.showNotification("Paired", { body: `${r.peer.name} is connected`, icon: ICON, badge: BADGE, tag: "relae-pair" });
    if (r.type === "unpaired") return self.registration.showNotification("Unpaired", { body: `${r.peer.name} removed this device`, icon: ICON, badge: BADGE, tag: "relae-pair" });
    // "updated": a device refreshed its address. Show and clear right away.
    await self.registration.showNotification("Relae", { body: `${r.peer.name} reconnected`, tag: "relae-sys", silent: true, icon: ICON });
    const ns = await self.registration.getNotifications({ tag: "relae-sys" });
    ns.forEach((n) => n.close());
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const copy = e.action === "copy" || (!e.action && e.notification.data && e.notification.data.copy);
  const url = new URL(copy ? "./?do=copy" : "./", self.registration.scope).href;
  e.waitUntil((async () => {
    const cs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of cs) {
      if ("focus" in c) { await c.focus(); if (copy) c.postMessage({ relae: "copy" }); return; }
    }
    return self.clients.openWindow(url);
  })());
});

// If the browser rotates our push address, tell paired devices the new one.
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil((async () => {
    const m = await Relae.me();
    m.sub = await Relae.subscribe(self.registration);
    await Relae.kv.set("me", m);
    await Relae.announce();
  })());
});

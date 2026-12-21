/* Relae app */
(() => {
  const R = self.Relae;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const ICON = { pc: "i-pc", phone: "i-mobile", tablet: "i-tablet" };
  const icon = (id, cls = "") => `<svg class="${cls}"><use href="#${id}"/></svg>`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const standalone = matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: window-controls-overlay)").matches || navigator.standalone === true;
  const wide = () => matchMedia("(min-width:720px)").matches;
  const APP_URL = new URL("./", location.href).href;

  let reg = null, me = null, peers = [], last = null, settings = {}, targets = [], attached = null, objUrl = null, deferredInstall = null;

  /* ---------- small helpers ---------- */
  function toast(text, { err = false, ok = true, ms = 1800 } = {}) {
    const t = $("#toast");
    t.className = "toast" + (err ? " err" : "");
    t.innerHTML = (ok && !err ? icon("i-ok") : "") + `<span>${esc(text)}</span>`;
    requestAnimationFrame(() => t.classList.add("on"));
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove("on"), ms);
  }
  function go(view) {
    if (document.body.dataset.view === "pair" && view !== "pair") stopCam();
    document.body.dataset.view = view;
    if (view === "home") renderHome();
    if (view === "devices") renderDevices();
  }
  const when = (ts) => {
    const d = new Date(ts), now = new Date();
    const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return d.toDateString() === now.toDateString() ? t : d.toLocaleDateString([], { month: "short", day: "numeric" }) + ", " + t;
  };
  const size = (n) => n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB";
  const ext = (name) => (String(name).match(/\.([a-z0-9]{1,5})$/i) || [, "file"])[1];
  const sheetOpen = (id) => { $("#scrim").classList.add("on"); $(id).classList.add("on"); };
  const sheetClose = () => { $("#scrim").classList.remove("on"); $$(".sheet.on").forEach((s) => s.classList.remove("on")); };
  const saveSettings = () => R.kv.set("settings", settings);

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand("copy"); ta.remove(); return ok;
    }
  }
  async function copyImage(blob) {
    let png = blob;
    if (blob.type !== "image/png") {
      const bmp = await createImageBitmap(blob);
      const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d").drawImage(bmp, 0, 0);
      png = await new Promise((r) => c.toBlob(r, "image/png"));
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  }
  function download(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name || "file";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function shareFile(blob, name) {
    const f = new File([blob], name || "file", { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return true; }
    return false;
  }

  /* ---------- links & numbers in text ---------- */
  const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<]+[^\s<.,;:!?)\]'"])|\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|us|app|dev|ly|me|gov|edu|info|biz|ai|ltd)(?:\/[^\s<]*[^\s<.,;:!?)\]'"])?)/gi;
  const TEL_RE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
  function findLinks(text) {
    const urls = [...text.matchAll(URL_RE)].map((m) => m[0]);
    const tels = [...text.matchAll(TEL_RE)].map((m) => m[0]);
    return { url: urls[0] ? (/^https?:/i.test(urls[0]) ? urls[0] : "https://" + urls[0]) : null, tel: tels[0] ? tels[0].replace(/[^\d+]/g, "") : null };
  }
  function linkify(text) {
    let h = esc(text);
    h = h.replace(URL_RE, (m) => `<a href="${/^https?:/i.test(m) ? m : "https://" + m}" target="_blank" rel="noopener">${m}</a>`);
    h = h.replace(TEL_RE, (m) => `<a href="tel:${m.replace(/[^\d+]/g, "")}">${m}</a>`);
    return h;
  }

  /* ---------- the stage: the one message ---------- */
  function peerIcon(kind) { return ICON[kind] || "i-pc"; }
  function renderHome(anim) {
    renderTarget();
    const st = $("#stage");
    if (objUrl) { URL.revokeObjectURL(objUrl); objUrl = null; }
    if (!last) {
      st.innerHTML = `<div class="empty"><img src="assets/logo.png" alt=""><b>Nothing here yet</b><p>${peers.length ? "Type below, or wait for a message." : "Pair a device to start."}</p>${peers.length ? "" : `<button class="main-btn" data-pair="${me.kind === "pc" ? "show" : "scan"}">${icon(me.kind === "pc" ? "i-qr" : "i-cam")}Pair a device</button>`}</div>`;
      return;
    }
    const m = last, inb = m.dir === "in";
    const who = inb ? `From ${esc(m.peerName)}` : `Sent to ${esc(m.peerName)}`;
    const kindIcon = m.kind === "image" ? "i-img" : m.kind === "file" ? "i-doc" : null;
    const head = `<div class="from"><span>${kindIcon ? icon(kindIcon) : ""}${!inb ? icon("i-ok") : ""}${who}</span><span>${when(m.ts)}</span></div>`;
    const clear = `<button class="ab red" data-act="clear"><span>${icon("i-trash")}</span>Clear</button>`;
    const share = navigator.share ? `<button class="ab" data-act="share"><span>${icon("i-share")}</span>Share</button>` : "";
    let html = "";
    if (m.kind === "text") {
      const { url, tel } = findLinks(m.text);
      html = `${head}<div class="msg-text${m.text.length > 280 ? " long" : ""}" data-act="copy">${linkify(m.text)}</div>
        <button class="main-btn${inb ? "" : " done"}" data-act="copy">${icon("i-copy")}<span>Copy</span></button>
        <div class="acts">${tel ? `<button class="ab" data-act="call"><span>${icon("i-phone")}</span>Call</button>` : ""}${url ? `<button class="ab" data-act="open"><span>${icon("i-ext")}</span>Open link</button>` : ""}${share}${clear}</div>`;
    } else if (m.kind === "image") {
      objUrl = URL.createObjectURL(m.file.blob);
      const save = isIOS ? "Save to Photos" : "Save";
      html = `${head}<div class="media"><img class="photo" src="${objUrl}" alt="${esc(m.file.name)}" data-act="view">
        <div class="side"><button class="main-btn" data-act="copyimg">${icon("i-copy")}<span>Copy image</span></button>
        <div class="acts"><button class="ab" data-act="save"><span>${icon("i-save")}</span>${save}</button>${share}<button class="ab" data-act="view"><span>${icon("i-ext")}</span>Full screen</button>${clear}</div></div></div>`;
    } else {
      objUrl = URL.createObjectURL(m.file.blob);
      const e = ext(m.file.name);
      html = `${head}<div class="file"><div class="fi ${e.toLowerCase() === "pdf" ? "pdf" : ""}">${esc(e)}</div><div><b>${esc(m.file.name)}</b><small>${size(m.file.size)}</small></div></div>
        <button class="main-btn" data-act="openfile">${icon("i-ext")}<span>Open</span></button>
        <div class="acts"><button class="ab" data-act="save"><span>${icon("i-save")}</span>Save</button>${share}${clear}</div>`;
    }
    st.innerHTML = `<div class="${anim || ""}">${html}</div>`;
  }

  async function act(a, el) {
    const m = last;
    if (!m) return;
    try {
      if (a === "copy") {
        if (await copyText(m.text)) flashCopied(el);
      } else if (a === "copyimg") {
        await copyImage(m.file.blob); flashCopied(el);
      } else if (a === "call") location.href = "tel:" + findLinks(m.text).tel;
      else if (a === "open") window.open(findLinks(m.text).url, "_blank", "noopener");
      else if (a === "share") {
        if (m.file) await navigator.share({ files: [new File([m.file.blob], m.file.name, { type: m.file.mime })] });
        else await navigator.share({ text: m.text });
      } else if (a === "save") {
        if (isIOS && (await shareFile(m.file.blob, m.file.name))) return;
        download(m.file.blob, m.file.name); toast("Saved");
      } else if (a === "openfile") {
        if (isIOS && standalone && (await shareFile(m.file.blob, m.file.name))) return;
        window.open(objUrl, "_blank");
      } else if (a === "view") {
        $("#viewer-img").src = objUrl; $("#viewer").classList.add("on");
      } else if (a === "clear") {
        await R.kv.del("last"); last = null; renderHome(); toast("Cleared");
      }
    } catch (e) {
      if (e && e.name === "AbortError") return;
      toast(a.startsWith("copy") ? "Couldn't copy. Try again." : "That didn't work.", { err: true });
    }
  }
  function flashCopied(el) {
    const b = el && el.classList.contains("main-btn") ? el : $(".main-btn", $("#stage"));
    toast("Copied");
    if (!b) return;
    const span = $("span", b), was = span.textContent;
    b.classList.add("done"); $("use", b).setAttribute("href", "#i-ok"); span.textContent = "Copied";
    setTimeout(() => { $("use", b).setAttribute("href", b.dataset.act === "copyimg" ? "#i-copy" : "#i-copy"); span.textContent = was; if (last && last.dir === "in") b.classList.remove("done"); }, 1600);
  }

  /* ---------- who to send to ---------- */
  function liveTargets() {
    targets = targets.filter((id) => peers.some((p) => p.id === id));
    if (!targets.length && peers.length) targets = [peers[0].id];
    return targets;
  }
  function renderTarget() {
    liveTargets();
    const btn = $("#target");
    btn.hidden = !peers.length;
    const sel = peers.filter((p) => targets.includes(p.id));
    $("#target-name").textContent = sel.length > 1 ? `${sel.length} devices` : sel[0] ? sel[0].name : "";
    $("use", $(".av", btn)).setAttribute("href", "#" + peerIcon(sel[0] && sel[0].kind));
    $("#attach-to").textContent = sel.length ? "to " + $("#target-name").textContent : "";
    $("#drop-to").textContent = sel.length ? "to " + $("#target-name").textContent : "";
  }
  function renderTargetSheet() {
    $("#target-list").innerHTML = peers.length ? peers.map((p) => `<button class="row${targets.includes(p.id) ? " on" : ""}" data-t="${p.id}"><span class="di">${icon(peerIcon(p.kind))}</span><span class="lo">${esc(p.name)}<small>${p.gone ? "Needs to pair again" : "Paired " + new Date(p.added).toLocaleDateString([], { month: "short", day: "numeric" })}</small></span><span class="ck">${icon("i-ok")}</span></button>`).join("") : `<div class="none">No devices yet.</div>`;
  }

  /* ---------- compose ---------- */
  const ta = () => $("#text");
  function syncCompose() {
    const t = ta();
    t.style.height = "auto";
    t.style.height = Math.min(132, t.scrollHeight) + "px";
    $("#send").disabled = !(t.value.trim() || attached) || !peers.length;
  }
  function attach(file) {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) return toast("Files up to 25 MB", { err: true });
    attached = file;
    const isImg = /^image\//.test(file.type);
    const box = $("#att");
    const prev = isImg ? `<img src="${URL.createObjectURL(file)}" alt="">` : `<div class="fi">${esc(ext(file.name))}</div>`;
    box.innerHTML = `<div class="chip">${prev}<span>${esc(file.name || "Pasted image")}<small>${size(file.size)}</small></span><button type="button" aria-label="Remove">${icon("i-x")}</button></div>`;
    box.hidden = false;
    $("button", box).onclick = () => { attached = null; box.hidden = true; box.innerHTML = ""; syncCompose(); };
    syncCompose();
  }
  async function doPaste() {
    try {
      if (navigator.clipboard.read) {
        const items = await navigator.clipboard.read();
        for (const it of items) {
          const img = it.types.find((t) => t.startsWith("image/"));
          if (img) { const b = await it.getType(img); return attach(new File([b], "Pasted image." + img.split("/")[1], { type: img })); }
        }
      }
      const txt = await navigator.clipboard.readText();
      if (txt) { const t = ta(); t.value = t.value ? t.value + (t.value.endsWith("\n") ? "" : " ") + txt : txt; syncCompose(); t.focus(); }
      else toast("Clipboard is empty", { ok: false });
    } catch { toast("Allow paste, or long-press the box and tap Paste", { ok: false, ms: 2600 }); ta().focus(); }
  }
  async function doSend(e) {
    e && e.preventDefault();
    const t = ta(), text = t.value.trim();
    if (!(text || attached)) return;
    if (!peers.length) return toast("Pair a device first", { err: true });
    const btn = $("#send");
    btn.disabled = true; btn.classList.add("busy");
    try {
      const item = attached ? { file: attached, text: "" } : { text };
      // a caption with a file goes as its own message right after
      const r = await R.send(item, liveTargets());
      if (attached && text) await R.send({ text }, liveTargets()).then((r2) => { r.last = r2.last; });
      last = r.last;
      t.value = ""; attached = null; $("#att").hidden = true; $("#att").innerHTML = "";
      renderHome("sent-out");
      toast(r.failed ? `Sent, but ${r.failed} device${r.failed > 1 ? "s" : ""} didn't get it` : `Sent to ${last.peerName}`, { err: !!r.failed });
    } catch (err) {
      peers = await R.peers(); renderTarget();
      toast(err.gone ? "That device needs to pair again" : navigator.onLine ? "Couldn't send. Try again." : "You're offline", { err: true, ms: 2600 });
    } finally { btn.classList.remove("busy"); syncCompose(); }
  }

  /* ---------- pairing ---------- */
  let stream = null, scanning = false, jsqrLoaded = null;
  async function openPair(mode) {
    go("pair");
    $("#pair-back").style.visibility = peers.length ? "visible" : "hidden";
    setPairMode(mode || (me.kind === "pc" ? "show" : "scan"));
  }
  function setPairMode(mode) {
    $("#v-pair").dataset.mode = mode;
    $$(".seg button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === mode)));
    if (mode === "scan") { showCode.cancel = true; startCam(); } else { stopCam(); showCode(); }
  }
  async function ensurePush(interactive) {
    if (!reg || !("PushManager" in self)) throw new Error("This browser can't receive alerts");
    if (Notification.permission !== "granted") {
      if (!interactive) throw new Error("Alerts are off");
      const p = await Notification.requestPermission();
      if (p !== "granted") throw new Error("Alerts were blocked");
    }
    const sub = await R.subscribe(reg);
    if (!me.sub || me.sub.endpoint !== sub.endpoint) { me.sub = sub; await R.kv.set("me", me); if (peers.length) R.announce(); }
    return sub;
  }
  async function showCode() {
    showCode.cancel = false;
    const box = $("#qr");
    box.className = "qr loading"; box.innerHTML = "";
    try {
      await ensurePush(false);
      const link = await R.makeOffer(APP_URL);
      if (showCode.cancel) return;
      const q = qrcode(0, "M"); q.addData(link); q.make();
      box.className = "qr"; box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
      $("path", box) && $("path", box).setAttribute("fill", "#01040B");
    } catch (e) {
      box.className = "qr";
      box.innerHTML = `<div class="none center" style="padding-top:35%">${esc(e.message === "Alerts are off" ? "Turn on alerts first" : "Couldn't make a code. Check the internet.")}<br><br><button class="main-btn" style="max-width:220px;margin:0 auto" id="qr-retry">${e.message === "Alerts are off" ? "Turn on alerts" : "Try again"}</button></div>`;
      $("#qr-retry").onclick = async () => { try { await ensurePush(true); } catch (er) { return toast(er.message, { err: true }); } showCode(); };
    }
  }
  function loadJsQR() {
    return (jsqrLoaded ||= new Promise((res, rej) => { const s = document.createElement("script"); s.src = "lib/jsqr.js"; s.onload = res; s.onerror = rej; document.head.appendChild(s); }));
  }
  async function startCam() {
    const v = $("#cam"), msg = $("#cam-msg");
    msg.textContent = "";
    try {
      const [, s] = await Promise.all([loadJsQR(), navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false })]);
      if (document.body.dataset.view !== "pair" || $("#v-pair").dataset.mode !== "scan") { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s; v.srcObject = s; await v.play();
      scanning = true; scanLoop();
    } catch (e) {
      msg.textContent = "Camera is off. Allow the camera for Relae, or use My code on this device instead.";
    }
  }
  function stopCam() {
    scanning = false;
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  }
  const canvas = document.createElement("canvas");
  function scanLoop() {
    if (!scanning) return;
    const v = $("#cam");
    if (v.readyState >= 2 && v.videoWidth) {
      const w = 640, h = Math.round((v.videoHeight / v.videoWidth) * w);
      canvas.width = w; canvas.height = h;
      const cx = canvas.getContext("2d", { willReadFrequently: true });
      cx.drawImage(v, 0, 0, w, h);
      const code = self.jsQR(cx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
      if (code && /#p=/.test(code.data)) { scanning = false; return gotCode(code.data); }
    }
    setTimeout(scanLoop, 120);
  }
  async function gotCode(link) {
    $(".cam").classList.add("hit");
    navigator.vibrate && navigator.vibrate(30);
    try {
      await ensurePush(true);
      const p = await R.acceptOffer(link);
      peers = await R.peers(); targets = [p.id]; await R.kv.set("targets", targets);
      stopCam(); go("home"); toast(`Paired with ${p.name}`);
    } catch (e) {
      toast(e.message === "gone" ? "That code expired. Show a new one." : e.message || "Couldn't pair", { err: true, ms: 2600 });
      setTimeout(() => { $(".cam").classList.remove("hit"); scanning = true; scanLoop(); }, 1800);
    }
  }

  /* ---------- devices page ---------- */
  function renderDevices() {
    $("#dev-list").innerHTML = peers.length ? peers.map((p) => `<button class="row" data-dev="${p.id}"><span class="di">${icon(peerIcon(p.kind))}</span><span class="lo">${esc(p.name)}<small>${p.gone ? '<i class="off"></i>Needs to pair again' : "Paired " + new Date(p.added).toLocaleDateString([], { month: "short", day: "numeric" })}</small></span>${icon("i-edit", "chev")}</button>`).join("") : `<div class="none">No devices yet. Scan or show a code below.</div>`;
    $("#my-name").value = me.name;
    const on = typeof Notification !== "undefined" && Notification.permission === "granted" && !!me.sub;
    $("#tg-alerts").setAttribute("aria-checked", String(on));
    $("#alert-state").textContent = on ? "On for this device" : typeof Notification !== "undefined" && Notification.permission === "denied" ? "Blocked in settings" : "Off";
    $("#tg-copy").setAttribute("aria-checked", String(!!settings.copyOnArrive));
    $("#tg-clear").setAttribute("aria-checked", String(!!settings.clearAfterDay));
  }
  let editing = null;
  function openRename(id) {
    editing = peers.find((p) => p.id === id);
    if (!editing) return;
    $("#rn-title").textContent = editing.name;
    $("#rn-name").value = editing.name;
    sheetOpen("#sheet-rename");
  }

  /* ---------- incoming from the service worker ---------- */
  async function refresh(anim) {
    [peers, last] = await Promise.all([R.peers(), R.kv.get("last")]);
    if (settings.clearAfterDay && last && Date.now() - last.ts > 864e5) { await R.kv.del("last"); last = null; }
    if (document.body.dataset.view === "home") renderHome(anim);
    if (document.body.dataset.view === "devices") renderDevices();
  }
  function onSW(e) {
    const d = e.data || {};
    if (d.relae === "msg") {
      refresh("fresh").then(() => {
        if (settings.copyOnArrive && last && last.kind === "text" && document.hasFocus()) copyText(last.text).then((ok) => ok && toast("Copied"));
      });
    } else if (d.relae === "paired") {
      refresh().then(async () => {
        const p = peers.find((x) => x.name === d.peer) || peers[peers.length - 1];
        if (p) { targets = [p.id]; await R.kv.set("targets", targets); }
        if (document.body.dataset.view === "pair") go("home");
        else renderHome();
        toast(`Paired with ${d.peer}`);
      });
    } else if (d.relae === "unpaired" || d.relae === "updated") refresh();
    else if (d.relae === "copy") refresh().then(() => last && last.kind === "text" && copyText(last.text).then((ok) => ok && toast("Copied")));
  }

  /* ---------- wiring ---------- */
  function wire() {
    document.addEventListener("click", (e) => {
      const el = e.target.closest("[data-act],[data-go],[data-pair],[data-t],[data-dev],[data-pick],[data-mode]");
      if (!el) return;
      if (el.dataset.act) { if (e.target.closest("a")) return; return act(el.dataset.act, el); }
      if (el.dataset.go) return go(el.dataset.go);
      if (el.dataset.pair) { sheetClose(); return openPair(el.dataset.pair); }
      if (el.dataset.mode) return setPairMode(el.dataset.mode);
      if (el.dataset.dev) return openRename(el.dataset.dev);
      if (el.dataset.t) {
        const id = el.dataset.t;
        targets = targets.includes(id) ? targets.filter((x) => x !== id) : [...targets, id];
        if (!targets.length) targets = [id];
        R.kv.set("targets", targets); renderTargetSheet(); renderTarget(); return;
      }
      if (el.dataset.pick) {
        sheetClose();
        const k = el.dataset.pick;
        if (k === "paste") return doPaste();
        $("#pick-" + k).click();
      }
    });
    $("#scrim").onclick = sheetClose;
    $("#target").onclick = () => { renderTargetSheet(); sheetOpen("#sheet-target"); };
    $("#attach").onclick = () => {
      $('[data-pick="camera"]').hidden = me.kind === "pc";
      sheetOpen("#sheet-attach");
    };
    ["photo", "camera", "file"].forEach((k) => $("#pick-" + k).addEventListener("change", (e) => { attach(e.target.files[0]); e.target.value = ""; }));
    $("#paste").onclick = doPaste;
    $("#compose").addEventListener("submit", doSend);
    ta().addEventListener("input", syncCompose);
    ta().addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && (wide() || me.kind === "pc")) { e.preventDefault(); doSend(); } });
    ta().addEventListener("paste", (e) => {
      const f = [...(e.clipboardData && e.clipboardData.files || [])][0];
      if (f) { e.preventDefault(); attach(f); }
    });
    // drag and drop anywhere on the window
    let dz = 0;
    addEventListener("dragenter", (e) => { if (document.body.dataset.view !== "home" || !e.dataTransfer.types.includes("Files")) return; dz++; $("#drop").classList.add("on"); });
    addEventListener("dragleave", () => { if (--dz <= 0) { dz = 0; $("#drop").classList.remove("on"); } });
    addEventListener("dragover", (e) => e.preventDefault());
    addEventListener("drop", (e) => { e.preventDefault(); dz = 0; $("#drop").classList.remove("on"); const f = e.dataTransfer.files[0]; if (f && document.body.dataset.view === "home") attach(f); });

    $("#viewer").onclick = () => $("#viewer").classList.remove("on");

    // setup
    $("#setup-go").onclick = async () => {
      const b = $("#setup-go");
      me.name = $("#setup-name").value.trim() || me.name;
      b.disabled = true;
      try { await ensurePush(true); } catch (e) { toast(e.message + ". You can still send.", { err: true, ms: 3000 }); }
      await R.kv.set("me", me);
      settings.setup = true; await saveSettings();
      b.disabled = false;
      const pending = sessionStorage.getItem("relae-link");
      if (pending) { sessionStorage.removeItem("relae-link"); go("pair"); return gotCode(pending); }
      openPair();
    };
    $("#setup-name").addEventListener("keydown", (e) => e.key === "Enter" && $("#setup-go").click());

    // devices page
    $("#my-name").addEventListener("change", async (e) => {
      const n = e.target.value.trim();
      if (!n || n === me.name) return;
      me.name = n; await R.kv.set("me", me); R.announce(); toast("Name updated");
    });
    $("#tg-alerts").onclick = async () => {
      if (Notification.permission === "granted" && me.sub) return toast("To turn alerts off, use your system notification settings", { ok: false, ms: 3000 });
      try { await ensurePush(true); toast("Alerts on"); } catch (e) { toast(e.message === "Alerts were blocked" ? "Alerts are blocked. Allow them in settings." : e.message, { err: true, ms: 3000 }); }
      renderDevices();
    };
    $("#tg-copy").onclick = () => { settings.copyOnArrive = !settings.copyOnArrive; saveSettings(); renderDevices(); };
    $("#tg-clear").onclick = () => { settings.clearAfterDay = !settings.clearAfterDay; saveSettings(); renderDevices(); };
    $("#rn-done").onclick = async () => {
      const n = $("#rn-name").value.trim();
      if (editing && n) { editing.name = n; await R.setPeers(peers); }
      sheetClose(); renderDevices();
    };
    $("#rn-remove").onclick = async () => {
      if (!editing) return;
      await R.unpair(editing.id); peers = await R.peers();
      sheetClose(); renderDevices(); toast(`Unpaired ${editing.name}`);
    };

    // install on a computer
    addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredInstall = e; $("#install").hidden = false; });
    $("#install").onclick = async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; $("#install").hidden = true; };
    addEventListener("appinstalled", () => { $("#install").hidden = true; toast("Installed"); });

    addEventListener("hashchange", () => {
      if (!location.hash.startsWith("#p=")) return;
      const link = location.href;
      history.replaceState(null, "", location.pathname);
      if (!settings.setup) return sessionStorage.setItem("relae-link", link);
      go("pair"); $("#v-pair").dataset.mode = "scan"; gotCode(link);
    });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && settings.setup) refresh(); });
    addEventListener("keydown", (e) => { if (e.key === "Escape") { sheetClose(); $("#viewer").classList.remove("on"); } });
  }

  /* ---------- start ---------- */
  async function boot() {
    wire();
    if ("serviceWorker" in navigator) {
      try {
        reg = await navigator.serviceWorker.register("sw.js", { scope: "./" });
        await navigator.serviceWorker.ready; reg = await navigator.serviceWorker.ready;
        navigator.serviceWorker.addEventListener("message", onSW);
      } catch (e) { console.warn("sw", e); }
    }
    [me, peers, last, settings, targets] = await Promise.all([R.me(), R.peers(), R.kv.get("last"), R.kv.get("settings").then((s) => s || {}), R.kv.get("targets").then((t) => t || [])]);
    if (settings.copyOnArrive === undefined) settings.copyOnArrive = me.kind === "pc";
    if (settings.clearAfterDay && last && Date.now() - last.ts > 864e5) { await R.kv.del("last"); last = null; }

    const link = location.hash.startsWith("#p=") ? location.href : null;
    if (link) history.replaceState(null, "", location.pathname + location.search);
    const q = new URLSearchParams(location.search);
    if (q.has("do") || q.has("shared")) history.replaceState(null, "", location.pathname);

    if (isIOS && !standalone) {
      if (link) sessionStorage.setItem("relae-link", link);
      return go("install");
    }
    if (!settings.setup) {
      if (link) sessionStorage.setItem("relae-link", link);
      $("#setup-name").value = me.name;
      return go("setup");
    }
    // keep our push address fresh
    if (Notification.permission === "granted") ensurePush(false).catch(() => {});
    if (link) { go("pair"); $("#v-pair").dataset.mode = "scan"; return gotCode(link); }
    if (q.has("shared")) {
      const s = await R.kv.get("shared");
      await R.kv.del("shared");
      if (s) { if (s.file) attach(s.file); if (s.text) ta().value = s.text; }
    }
    if (!peers.length) return openPair();
    go("home"); syncCompose();
    if (q.get("do") === "copy" && last && last.kind === "text") setTimeout(() => copyText(last.text).then((ok) => ok && toast("Copied")), 300);
  }
  boot();
})();

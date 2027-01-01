// ---- sending files: two at a time, small ones in one go and large ones in parts that go on after a break ----
const PART = 8 * 1024 * 1024;
const sending = { list: [], running: 0, all: null, shut: false };

/// Makes the small pictures here, so that the Pi has nothing to do.
async function smallOf(file, width) {
  const kind = KIND[endingOf(file.name)];
  if (kind !== "image" && kind !== "video" || endingOf(file.name) === "svg") return null;
  let from, url;
  try {
    if (kind === "image") from = await createImageBitmap(file.blob ?? file);
    else {
      const v = h("video", { muted: true, playsinline: true, preload: "auto" });
      v.muted = true; v.src = file.url || (url = URL.createObjectURL(file.blob ?? file));
      await Promise.race([new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; }), wait(8000).then(() => { throw 0; })]);
      v.currentTime = Math.min(1, v.duration / 3 || 0);
      await Promise.race([new Promise(ok => (v.onseeked = ok)), wait(3000)]);
      from = v;
    }
    const w = from.videoWidth || from.width, tall = from.videoHeight || from.height, by = Math.min(1, width / Math.max(w, tall));
    if (!w) return null;
    const c = h("canvas"); c.width = Math.round(w * by); c.height = Math.round(tall * by);
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = "high"; x.drawImage(from, 0, 0, c.width, c.height);
    return await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.8));
  } catch { return null; } finally { from?.close?.(); if (url) URL.revokeObjectURL(url); }
}
function request(method, path, body, job) {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    job.x = x;
    x.open(method, "/api/" + path);
    x.setRequestHeader("X-Bulud", "1");
    x.upload.onprogress = e => { job.now = e.loaded; paintSending(); };
    x.onload = () => { let a = {}; try { a = JSON.parse(x.responseText); } catch {} x.status < 300 ? ok(a) : no(new Trouble(a.error ?? "other", wrong(a), x.status)); };
    x.onerror = x.ontimeout = () => no(new Trouble("offline", t("error.offline")));
    x.onabort = () => no(Object.assign(new Error("stopped"), { name: "AbortError" }));
    x.send(body);
  });
}
async function sendOne(job) {
  const { file, parent } = job, q = encodeURIComponent, changed = file.lastModified || 0;
  const again = async run => { for (let n = 0; ; n++) try { return await run(); } catch (e) { if (e.word !== "offline" && e.word !== "broken" || n > 7 || job.stop) throw e; job.waits = true; paintSending(); await wait(Math.min(20000, 1000 * 2 ** n)); job.waits = false; } };
  let item;
  for (;;) try {
    if (file.size <= PART) item = await again(() => { job.done = 0; return request("PUT", `new?parent=${parent}&name=${q(job.name)}&changed=${changed}&choice=${job.choice ?? ""}`, file, job); });
    else {
      const begin = await post("uploads", { parent, name: job.name, size: file.size, changed, choice: job.choice ?? "" });
      job.id = begin.id; job.done = begin.have;
      while (!item) {
        const r = await again(async () => {
          try { return await request("PUT", `uploads/${job.id}?at=${job.done}`, file.slice(job.done, job.done + PART), job); }
          catch (e) { if (e.word === "offline" || e.word === "broken") { job.now = 0; const u = await api(`uploads/${job.id}`).catch(() => null); if (u) job.done = u.have; } throw e; }
        });
        job.now = 0; job.done = r.have; item = r.item; paintSending();
      }
    }
    break;
  } catch (e) {
    if (e.word !== "exists" || job.choice) throw e;
    const c = sending.all ?? await chooseSame(job);
    if (c === "skip") throw Object.assign(new Error("skipped"), { name: "AbortError" });
    job.choice = c; job.done = 0; job.now = 0;
  }
  job.item = item;
  if (KIND[endingOf(file.name)] !== "image" && canDraw(item)) { preview(item, file); return; }
  for (const w of [400, 1600]) {
    if (w === 1600 && (file.size < 700_000 || KIND[endingOf(file.name)] !== "image")) continue;
    const picture = await smallOf(file, w);
    if (picture && picture.size < 900_000) await api(`small/${item.id}?w=${w}`, { method: "PUT", body: picture }).catch(() => {});
  }
}
// one question at a time, however many files wait for an answer
let asking = Promise.resolve();
const chooseSame = job => (asking = asking.then(async () => {
  if (sending.all) return sending.all;
  const all = h("input", { type: "checkbox" });
  const c = await dialog(t("same.title"), close => [h("p", null, t("same.text", { name: job.name })), sending.list.some(j => j !== job && (!j.state || j.state === "runs")) && h("label.check", null, all, h("span", null, t("same.all"))),
    answers(button(t("skip"), () => close(null), { quiet: true }), button(t("same.both"), () => close("both")), button(t("same.replace"), () => close("replace"), { main: true }))], { sign: "copy", ask: true });
  if (all.checked) sending.all = c ?? "skip";
  return c ?? "skip";
}));
function pump() {
  while (sending.running < 2) {
    const job = sending.list.find(j => !j.state);
    if (!job) break;
    job.state = "runs"; sending.running++;
    sendOne(job).then(() => { job.state = "done"; job.now = 0; job.done = job.file.size; }, e => { job.state = e.name === "AbortError" ? "skipped" : "bad"; job.why = e.message; if (e.word === "full" || e.word === "disk") for (const j of sending.list) if (!j.state) { j.state = "bad"; j.why = e.message; } })
      .finally(() => { sending.running--; paintSending(); if (job.state === "done") soon(job.parent); pump(); if (!sending.running) finished(); });
  }
  paintSending();
}
// the list on the screen follows, but not for each of a thousand files
let later;
const soon = () => { clearTimeout(later); later = setTimeout(() => page.refresh?.(), sending.running ? 1200 : 150); };
function finished() { sending.all = null; refreshMe(); soon(); if (sending.list.every(j => j.state === "done" || j.state === "skipped")) { const mine = sending.list; setTimeout(() => { if (sending.list === mine && !sending.running) { sending.list = []; paintSending(); } }, 4000); } }
function paintSending() {
  let box = $("#sending");
  if (!sending.list.length) return box?.remove();
  box ??= document.body.appendChild(h("section", { id: "sending", "aria-label": t("sending") }));
  const left = sending.list.filter(j => !j.state || j.state === "runs"), bad = sending.list.filter(j => j.state === "bad");
  const total = sending.list.reduce((n, j) => n + j.file.size, 0) || 1, done = sending.list.reduce((n, j) => n + (j.state && j.state !== "runs" ? j.file.size : (j.done ?? 0) + (j.now ?? 0)), 0);
  const title = left.length ? t("sending.left", { n: left.length }) : bad.length ? t("sending.bad", { n: bad.length }) : t("sending.done", { n: sending.list.filter(j => j.state === "done").length });
  fill(box, h("header", null, h("b", null, title), left.length > 0 && h("small.dim", null, `${Math.floor(clamp(done / total, 0, 1) * 100)} %`), round(sending.shut ? "right" : "down", t(sending.shut ? "sending.more" : "sending.less"), () => { sending.shut = !sending.shut; paintSending(); }), round("x", t(left.length ? "sending.stop" : "close"), () => stopSending(left.length))),
    left.length > 0 && meter(done / total, title, true),
    !sending.shut && h("ul", null, [...bad, ...left].slice(0, 6).map(j => h("li", null, h("span.grow", null, h("span.one", null, j.name), h(`small${j.state === "bad" ? ".wrong" : ".dim"}`, null, j.state === "bad" ? j.why : j.waits ? t("sending.waits") : j.state ? t("sending.part", { done: bytes((j.done ?? 0) + (j.now ?? 0)), size: bytes(j.file.size) }) : bytes(j.file.size))), j.state === "bad" && round("redo", t("again"), () => { j.state = null; j.now = 0; pump(); })))));
}
async function stopSending(running) {
  if (running && !await sure(t("sending.stop"), t("sending.stopText"), t("stop"), { sign: "upload" })) return;
  for (const j of sending.list) { j.stop = true; if (j.state === "runs") j.x?.abort(); if (j.id && !j.item) api(`uploads/${j.id}`, { method: "DELETE" }).catch(() => {}); }
  sending.list = []; paintSending();
}
addEventListener("beforeunload", e => { if (sending.running) e.preventDefault(); });

/// `files` are [file, "Folder/Inner"] pairs. Folders are made first.
const send = tries(async (files, parent) => {
  files = files.filter(([f]) => !/^(\.DS_Store|Thumbs\.db|desktop\.ini|\._.*)$/.test(f.name));
  if (!files.length) return;
  const room = Math.min(S.me.most - S.me.used, S.me.disk ?? Infinity), size = files.reduce((n, [f]) => n + f.size, 0);
  if (size > room && parent === (page.mine === false ? null : parent)) { await tooLarge(files, size, room); return; }
  const ids = new Map([["", parent]]);
  for (const way of [...new Set(files.map(([, w]) => w))].sort()) {
    let at = "", id = parent;
    for (const name of way.split("/").filter(Boolean)) { at = at ? `${at}/${name}` : name; id = ids.get(at) ?? (await post("folder", { parent: id, name, any: true })).id; ids.set(at, id); }
  }
  sending.list = [...sending.list.filter(j => j.state !== "done" && j.state !== "skipped"), ...files.map(([file, way]) => ({ file, name: file.name, parent: ids.get(way) }))];
  sending.shut = false;
  pump();
});
const tooLarge = (files, size, room) => dialog(files.length === 1 ? t("large.one") : t("large.many"), close => [h("p", null, files.length === 1 ? t("large.text", { name: files[0][0].name, size: bytes(size), room: bytes(Math.max(0, room)) }) : t("large.textMany", { size: bytes(size), room: bytes(Math.max(0, room)) })), h("span.meter.two", { "aria-hidden": "true" }, h("i", { style: { width: 100 * S.me.used / (S.me.used + size) + "%" } }), h("i.high", { style: { width: 100 * size / (S.me.used + size) + "%" } })), answers(button(t("cancel"), () => close(), { quiet: true }), button(t("large.look"), () => { close(); go("/space"); }, { main: true }))], { sign: "gauge", ask: true });
const pick = (parent, folder) => chooseFiles({ multiple: true, webkitdirectory: folder }, files => send(files.map(f => [f, folder ? f.webkitRelativePath.split("/").slice(0, -1).join("/") : ""]), parent));
/// Files and folders that somebody drops on the page.
async function dropped(data) {
  const entries = [...data.items].filter(i => i.kind === "file").map(i => i.webkitGetAsEntry?.() ?? i.getAsFile());
  const all = [];
  const walk = async (e, way) => {
    if (e instanceof File) all.push([e, way]);
    else if (e.isFile) all.push([await new Promise((ok, no) => e.file(ok, no)), way]);
    else { const r = e.createReader(), to = way ? `${way}/${e.name}` : e.name; for (;;) { const some = await new Promise((ok, no) => r.readEntries(ok, no)); if (!some.length) break; for (const s of some) await walk(s, to); } }
  };
  for (const e of entries) if (e) await walk(e, "");
  return all;
}

// ---- what a file looks like, for its card. This browser draws it once, and the device keeps it for everybody ----
const PAPER = new Set(["pdf", "word", "sheet", "text", "csv", "json", "slides", "oldword", "oldsheet"]);
/// Old Office files, and packed ones, show nothing without a program of their own.
const canDraw = i => !["folder", "zip", "file"].includes(kindOf(i)) && !/^(doc|rtf|xls|ppt)$/.test(endingOf(i.name));
const seen = new Map(), drawing = new Map(), waiting = [];
const keyOf = i => `${i.id}-${i.changed}`;
async function drawOf(i, blob) {
  const kind = kindOf(i), from = blob ? { blob, size: blob.size } : { url: content(i), size: i.size };
  if (kind === "image" || kind === "video") {
    if (!blob && kind === "image" && i.size > 30e6) return null;
    return smallOf({ name: i.name, blob: blob ?? (kind === "image" ? await (await fetch(from.url)).blob() : null), url: !blob && from.url }, 400);
  }
  const c = await (await load("preview")).draw(KIT, i.name, kind, from);
  return c && new Promise(ok => c.toBlob(ok, "image/jpeg", 0.86));
}
/// One at a time. Gives the address of the picture, or null.
function preview(i, blob, wanted) {
  const key = keyOf(i);
  if (seen.has(key)) return Promise.resolve(seen.get(key));
  if (!drawing.has(key)) drawing.set(key, new Promise(ok => { waiting.push({ i: { ...i }, blob, ok, key, wanted }); drawNext(); }));
  return drawing.get(key);
}
let drawsNow = false;
async function drawNext() {
  if (drawsNow) return;
  drawsNow = true;
  // the newest first: that is where somebody looks now
  for (let w; (w = waiting.pop());) {
    if (w.wanted && !w.wanted()) { drawing.delete(w.key); w.ok(null); continue; }
    let made = null, lost = false;
    try { made = await Promise.race([drawOf(w.i, w.blob), wait(30000).then(() => null)]); } catch (e) { lost = !navigator.onLine || e.word === "offline"; }
    const url = made && URL.createObjectURL(made);
    if (!lost) seen.set(w.key, url);
    drawing.delete(w.key); w.ok(url);
    if (made && !S.link && (w.blob || page.change !== false) && made.size < 900_000) await api(`small/${w.i.id}?w=400&was=${w.i.changed}`, { method: "PUT", body: made }).catch(() => {});
  }
  drawsNow = false;
}

/// A small picture of what is inside, or the sign of the kind if there is none.
function thumb(i, width = 400) {
  const kind = kindOf(i), paper = PAPER.has(kind), el = h(`span.thumb.k-${kind}${i.dir && i.count === 0 ? ".none" : ""}`, null);
  const sign = () => { el.classList.remove("paper"); fill(el, icon(i.count > 0 ? "folderfull" : SIGN[kind], 20, 1.6)); };
  const show = (src, onerror) => { el.classList.toggle("paper", paper); fill(el, h("img", { src, alt: "", loading: "lazy", decoding: "async", draggable: "false", onerror })); };
  if (i.cover && width) { const [id, changed] = i.cover.split("-"); show(small({ id, changed: +changed }), sign); el.append(h("span.fold", null, icon("folder", 15, 2))); }
  else if (endingOf(i.name) === "svg" && !i.dir && i.size < 400_000) show(content(i), sign);
  else if (!canDraw(i)) sign();
  else {
    const draw = async () => { sign(); const url = await preview(i, null, () => el.isConnected); if (url) show(url, sign); };
    if (seen.has(keyOf(i))) seen.get(keyOf(i)) && (width === 400 || paper) ? show(seen.get(keyOf(i)), sign) : seen.get(keyOf(i)) ? show(small(i, width), draw) : sign();
    else if (drawing.has(keyOf(i))) draw();
    else show(small(i, paper ? 400 : width), draw);
  }
  return el;
}

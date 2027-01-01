// PDF files: looking, filling in, writing, drawing and marking with the editor of pdf.js, and putting pages in another order.
const COLORS = ["#111111", "#1d4f9e", "#c2362f", "#1c7a55"], MARKS = ["#ffe629", "#8ce99a", "#80cbff", "#ff9ec7"];
export async function open(kit, item, box, o) {
  const { h, t, fill, icon, round, button } = kit;
  const { core, parts } = await kit.load("pdf.js");
  kit.style("pdf.css");
  core.GlobalWorkerOptions.workerSrc = kit.FILES["pdf-worker.js"];
  const lib = await parts(), E = core.AnnotationEditorType, P = core.AnnotationEditorParamsType;
  // `bytes` stays empty while the device has only parts of the file
  let bytes = null, file, task, viewer, bus, stop, tool = null, password = "", number = 1, quiet = false, scale = null;
  // it opens for reading. `kept` is what the device has, for those who leave the editing without saving
  let editing = false, kept = null, sent = null;
  const pens = { text: { color: COLORS[0], size: 14 }, draw: { color: COLORS[1], size: 2 }, mark: { color: MARKS[0], size: 12 } };

  // the first page shows as soon as its part is here, and the rest follows while somebody reads. Of very large files it gets only what is looked at
  const part = () => ({ url: o.url, rangeChunkSize: 131072, disableStream: item.size > 3e5, disableAutoFetch: item.size > 3e7 });
  const start = data => core.getDocument({ ...(data ? { data: data.slice() } : part()), standardFontDataUrl: "/a/v/", wasmUrl: "/a/v/", isEvalSupported: false });
  async function read() {
    // the old one stays open until the new one is ready, because its pages still show
    const old = task;
    task = start(bytes);
    if (!bytes) task.onProgress = e => o.way.step(e.loaded, item.size);
    task.onPassword = async (give, why) => {
      if (password && why !== core.PasswordResponses.INCORRECT_PASSWORD) return give(password);
      const word = await kit.askText(t("pdf.password"), t("password"), "", t("open"));
      word ? give(password = word) : o.leave && task.destroy();
    };
    try {
      file = await task.promise;
      // else the viewer asks for the beginning of every page before it shows the first one
      if (!bytes) file.loadingParams.disableAutoFetch = true;
    }
    catch (e) {
      if (bytes || e.name === "PasswordException" || task.destroyed) throw e;
      // somebody changed it meanwhile, or its parts did not come
      bytes = kept = sent = new Uint8Array(await o.bytes());
      return await read();
    } finally { old?.destroy(); }
  }
  const whole = async () => { const now = file; if (!bytes) { const b = await now.getData(); if (now === file) bytes = kept = sent = b; return b; } return bytes; };
  const pageBox = h("input", { inputmode: "numeric", "aria-label": t("pdf.page"), onfocus: e => e.target.select(), onchange: e => { const n = +e.target.value; if (n >= 1 && n <= file.numPages) viewer.currentPageNumber = n; else e.target.value = number; } });
  const many = h("span.dim"), low = h("div.float", null, pageBox, many, round("zoomout", t("zoom.out"), () => viewer.decreaseScale()), round("zoomin", t("zoom.in"), () => viewer.increaseScale()), round("fit", t("zoom.fit"), () => (viewer.currentScaleValue = "page-width")));
  const hold = h("div.pdf-hold", { tabindex: "0" }, h("div.pdfViewer")), pane = h("div.pdf", null, hold, low);

  function paint() {
    stop?.abort();
    stop = new AbortController();
    const { signal } = stop;
    bus = new lib.EventBus();
    const links = new lib.PDFLinkService({ eventBus: bus, externalLinkTarget: lib.LinkTarget.BLANK, externalLinkRel: "noopener noreferrer nofollow" });
    viewer = new lib.PDFViewer({ container: hold, eventBus: bus, linkService: links, abortSignal: signal, annotationEditorHighlightColors: MARKS.map((c, n) => `color${n}=${c}`).join(), annotationEditorMode: editing ? E.NONE : E.DISABLE, annotationMode: editing ? core.AnnotationMode.ENABLE_FORMS : core.AnnotationMode.ENABLE });
    links.setViewer(viewer);
    bus.on("pagesinit", () => { viewer.currentScaleValue = scale ?? (innerWidth < 760 ? "page-width" : "auto"); viewer.currentPageNumber = Math.min(number, file.numPages); many.textContent = t("pdf.of", { n: file.numPages }); pageBox.value = viewer.currentPageNumber; });
    bus.on("pagechanging", e => { pageBox.value = number = e.pageNumber; });
    bus.on("annotationeditormodechanged", e => { if (e.mode !== E.NONE) pen(); });
    bus.on("switchannotationeditormode", e => { viewer.annotationEditorMode = e; });
    bus.on("editingstateschanged", e => { if (e.details.hasSomethingToUndo) if (!quiet) o.changed(); });
    hold.addEventListener("input", e => { if (e.target.closest(".annotationLayer, .annotationEditorLayer")) o.changed(); }, { signal });
    links.setDocument(file);
    viewer.setDocument(file);
    const sizes = new ResizeObserver(() => { const s = viewer.currentScaleValue; if (s === "auto" || s === "page-width") viewer.currentScaleValue = s; viewer.update(); });
    sizes.observe(hold);
    signal.addEventListener("abort", () => { sizes.disconnect(); viewer.setDocument(null); });
  }
  /// Whatever somebody still types or draws has to become part of the file.
  async function finish() {
    if (viewer.annotationEditorMode === E.NONE || viewer.annotationEditorMode === E.DISABLE) return;
    await Promise.race([new Promise(ok => { bus.on("annotationeditormodechanged", ok, { once: true }); viewer.annotationEditorMode = { mode: E.NONE }; }), new Promise(ok => setTimeout(ok, 1500))]);
  }
  async function made() { await finish(); if (!file.annotationStorage.size) return whole(); return new Uint8Array(await file.saveDocument()); }
  function pen() {
    const set = (type, value) => bus.dispatch("switchannotationeditorparams", { source: null, type, value });
    if (tool === "text") { set(P.FREETEXT_COLOR, pens.text.color); set(P.FREETEXT_SIZE, pens.text.size); }
    if (tool === "draw") { set(P.INK_COLOR, pens.draw.color); set(P.INK_THICKNESS, pens.draw.size); set(P.INK_OPACITY, 100); }
    if (tool === "mark") { set(P.HIGHLIGHT_COLOR, pens.mark.color); set(P.HIGHLIGHT_THICKNESS, pens.mark.size); set(P.HIGHLIGHT_FREE, true); }
  }
  const use = async name => {
    tool = tool === name ? null : name;
    bar();
    await finish();
    if (tool === "picture") { viewer.annotationEditorMode = { mode: E.STAMP }; await new Promise(ok => setTimeout(ok, 80)); bus.dispatch("switchannotationeditorparams", { source: null, type: P.CREATE, value: undefined }); }
    else if (tool) viewer.annotationEditorMode = { mode: { text: E.FREETEXT, draw: E.INK, mark: E.HIGHLIGHT }[tool] };
  };
  /// Between reading and editing, at the same place of the file.
  async function turn(on) {
    const [page, size] = [viewer.currentPageNumber, viewer.currentScaleValue];
    tool = null; editing = on;
    if (!on) await read();
    number = page; scale = size;
    paint(); bar();
  }
  async function cancel() {
    if (o.dirty() && !await kit.sure(t("edit.lose"), t("edit.loseText"), t("edit.leave"), { sign: "warn" })) return;
    o.drop(); bytes = kept;
    await turn(false);
  }
  const row = h("div.pens", { hidden: true });
  function bar() {
    pane.classList.toggle("edits", editing);
    if (!o.change) return;
    if (!editing) { row.hidden = true; fill(o.tools, button(t("edit"), kit.tries(() => turn(true)), { sign: "pen" })); return; }
    const one = (name, sign) => h("button.key.quiet", { type: "button", title: t("pdf." + name), "aria-pressed": String(tool === name), onclick: kit.tries(() => use(name)) }, icon(sign, 18), h("span", null, t("pdf." + name)));
    fill(o.tools, one("text", "type"), one("draw", "draw"), one("mark", "marker"), one("picture", "photos"), h("button.key.quiet", { type: "button", title: t("pdf.pages"), onclick: kit.tries(pages) }, icon("pages", 18), h("span", null, t("pdf.pages"))), round("x", t("cancel"), kit.tries(cancel)), button(t("save"), kit.tries(async () => { if (await o.save()) await turn(false); }), { main: true }));
    const p = pens[tool];
    row.hidden = !p;
    if (p) fill(row, (tool === "mark" ? MARKS : COLORS).map((c, n) => h("button.dot", { type: "button", "aria-label": t("color", { n: n + 1 }), "aria-pressed": String(p.color === c), style: { "--c": c }, onclick() { p.color = c; pen(); bar(); } })), h("input", { type: "range", "aria-label": t("size"), min: tool === "text" ? 8 : 1, max: tool === "text" ? 40 : 24, value: p.size, oninput(e) { p.size = +e.target.value; pen(); } }),
      round("undo", t("undo"), () => bus.dispatch("editingaction", { name: "undo" })), round("redo", t("redo"), () => bus.dispatch("editingaction", { name: "redo" })));
  }

  // ---- the pages: another order, turned, without some, and with those of other files
  async function pages() {
    bytes = await made();
    await read();
    let list = Array.from({ length: file.numPages }, (_, n) => ({ from: null, n, turn: 0 }));
    const others = [], seen = new Map(), chosen = new Set();
    const look = async (p, c) => {
      const key = `${others.indexOf(p.from)}-${p.n}-${p.picture ? list.indexOf(p) : ""}`;
      if (p.picture) { const b = await createImageBitmap(p.picture), k = 180 / Math.max(b.width, b.height); c.width = b.width * k; c.height = b.height * k; c.getContext("2d").drawImage(b, 0, 0, c.width, c.height); return; }
      let s = seen.get(key);
      if (!s) { const page = await (p.from?.file ?? file).getPage(p.n + 1), v = page.getViewport({ scale: 1 }), view = page.getViewport({ scale: 220 / Math.max(v.width, v.height) }); s = h("canvas", { width: Math.round(view.width), height: Math.round(view.height) }); await page.render({ canvas: s, viewport: view }).promise; seen.set(key, s); }
      c.width = s.width; c.height = s.height; c.getContext("2d").drawImage(s, 0, 0);
    };
    const ok = await kit.dialog(t("pdf.pages"), close => {
      const wall = h("ol.pages"), acts = h("div.row.acts-row");
      const draw = () => {
        fill(wall, list.map((p, n) => {
          const c = h("canvas", { style: { transform: `rotate(${p.turn}deg) scale(${p.turn % 180 ? 0.72 : 1})` } });
          look(p, c).catch(() => {});
          return h("li", { draggable: "true", class: chosen.has(p) ? "on" : null, ondragstart(e) { if (!chosen.has(p)) { chosen.clear(); chosen.add(p); } e.dataTransfer.setData("text/plain", ""); }, ondragover: e => e.preventDefault(), ondrop(e) { e.preventDefault(); const at = list.indexOf(p); if (chosen.has(p)) return; const go = list.filter(x => chosen.has(x)), rest = list.filter(x => !chosen.has(x)); rest.splice(rest.indexOf(p) + (list.indexOf(go[0]) < at ? 1 : 0), 0, ...go); list = rest; draw(); } },
            h("button", { type: "button", "aria-pressed": String(chosen.has(p)), "aria-label": t("pdf.pageN", { n: n + 1 }), onclick() { chosen.has(p) ? chosen.delete(p) : chosen.add(p); draw(); } }, h("span.sheet", null, c), h("small", null, String(n + 1))));
        }));
        const some = chosen.size > 0, by = d => { const a = d > 0 ? [...list].reverse() : [...list]; for (let n = 1; n < a.length; n++) if (chosen.has(a[n]) && !chosen.has(a[n - 1])) [a[n - 1], a[n]] = [a[n], a[n - 1]]; list = d > 0 ? a.reverse() : a; draw(); };
        const b = (sign, name, run, on = some) => h("button.key", { type: "button", disabled: !on, title: t(name), onclick: run }, icon(sign, 18), h("span", null, t(name)));
        fill(acts, b("rotate", "pdf.turn", () => { for (const p of chosen) p.turn = (p.turn + 90) % 360; draw(); }), b("left", "pdf.before", () => by(-1)), b("right", "pdf.after", () => by(1)), b("trash", "pdf.drop", () => { list = list.filter(p => !chosen.has(p)); chosen.clear(); draw(); }, some && chosen.size < list.length), b("plus", "pdf.add", add, true));
      };
      const add = () => kit.chooseFiles({ multiple: true, accept: ".pdf,image/png,image/jpeg,image/webp" }, kit.tries(async files => { for (const f of files) { if (f.type !== "application/pdf") { (await createImageBitmap(f)).close(); list.push({ picture: f, turn: 0 }); continue; } const data = new Uint8Array(await f.arrayBuffer()), t2 = start(data), from = { data, task: t2, file: await t2.promise }; others.push(from); for (let n = 0; n < from.file.numPages; n++) list.push({ from, n, turn: 0 }); } draw(); }));
      draw();
      return [h("p.dim", null, t("pdf.pagesText")), acts, wall, kit.answers(button(t("cancel"), () => close(false), { quiet: true }), button(t("done"), () => close(true), { main: true }))];
    }, { wide: true });
    if (ok) {
      const { PDFDocument, degrees } = await kit.load("pdf-change.js");
      const same = list.length === file.numPages && list.every((p, n) => !p.from && !p.picture && p.n === n);
      let data = bytes;
      if (!same) {
        const infos = new Map(), pictures = [];
        for (const [at, p] of list.entries()) if (p.picture) pictures.push({ image: await createImageBitmap(p.picture), pageIndices: [at] }); else { const k = p.from?.data ?? null; infos.set(k, [...infos.get(k) ?? [], [p.n, at]]); }
        // the library goes through the pages in the order of the file
        data = await file.extractPages([...[...infos].map(([document, all]) => { all.sort((a, b) => a[0] - b[0]); return { document, includePages: all.map(a => a[0]), pageIndices: all.map(a => a[1]) }; }), ...pictures]);
      }
      if (list.some(p => p.turn)) { const d = await PDFDocument.load(data, { updateMetadata: false, ...(password && { password }) }); list.forEach((p, n) => { if (p.turn) { const g = d.getPage(n); g.setRotation(degrees((g.getRotation().angle + p.turn) % 360)); } }); data = await d.save(); password = ""; }
      bytes = new Uint8Array(data);
      await read();
      o.changed();
    }
    for (const x of others) x.task.destroy();
    tool = null; paint(); bar();
  }

  await read();
  box.prepend(pane);
  pane.append(row);
  paint(); bar();
  bus.on("pagerendered", () => o.way.el.remove(), { once: true });
  return {
    async save() { quiet = true; try { bytes = sent = await made(); tool = null; bar(); } finally { setTimeout(() => (quiet = false), 50); } return new Blob([bytes], { type: "application/pdf" }); },
    saved() { kept = sent; },
    close() { stop?.abort(); task?.destroy(); },
  };
}

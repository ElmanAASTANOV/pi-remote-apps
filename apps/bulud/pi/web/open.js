// ---- looking at a file, and changing it ----
/// What the tools for each kind of file may use.
const KIT = { h, $, $$, t, icon, textOf, button, round, field, menu, chooseFiles, dialog, answers, askText, sure, tell, tries, fill, clamp, night, narrow, calm, num, bytes, load, style, FILES, spinner, toggle, api, zip: zipFiles, unzip, get lang() { return lang; }, get me() { return S.me; } };
/// The text of a file, whatever alphabet it was written in. `bom` goes back in front when it is saved.
function textOf(buffer) {
  const b = new Uint8Array(buffer), two = b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : null;
  if (two) return { text: new TextDecoder(two).decode(b), old: true, bom: "\ufeff" };
  try { return { text: new TextDecoder("utf-8", { fatal: true }).decode(b), old: false, bom: b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? "\ufeff" : "" }; } catch { return { text: new TextDecoder("windows-1252").decode(b), old: true, bom: "" }; }
}
let viewing = null;
/// Stands in the place of a file that is still on its way: its small picture, and how much of it is here.
function onTheWay(i) {
  const line = h("i"), text = h("small", null, t("loading"));
  return {
    el: h("div.on-the-way", { role: "status" }, canDraw(i) && h("img", { src: seen.get(keyOf(i)) || small(i), alt: "", onerror() { this.remove(); } }), h("span.line", null, line), text),
    // when all of it is here, the tool for it may still be missing
    step(have, all) { if (!all || have >= all) { line.removeAttribute("style"); text.textContent = t("loading"); return; } line.style.width = `${clamp(have / all, 0, 1) * 100}%`; text.textContent = t("loading.of", { have: bytes(Math.min(have, all)), all: bytes(all) }); },
  };
}
function openFile(i, items) { viewing = { item: i, items: items.filter(x => !x.dir), ready: true }; go(`/open/${i.id}`); }

function viewer(item, { items = [item], guest, change = true, back } = {}) {
  const ends = [], box = h("div.stage"), name = h("b.one", null, item.name), state = h("small.state", { "aria-live": "polite" }), tools = h("span.tools"), side = h("span.acts");
  const el = h("div.viewer", { role: "dialog", "aria-label": item.name }, h("header", null, round("back", t("back"), () => leave()), h("span.grow", null, name, state), tools, side), box);
  let last = null, editor = null, dirty = false, saves = null, timer, kind = kindOf(item), gone = false, n = 0;
  const own = () => !guest && !item.owner;
  const clean = () => { clearTimeout(timer); if (last) { preview(...last); last = null; } editor?.close?.(); editor = null; for (const e of ends.splice(0)) e(); fill(tools); dirty = false; };
  let after, holds = false;
  const say = (text, bad, sign) => { clearTimeout(after); holds = false; state.className = `state ${bad ? "wrong" : "dim"}${sign === "check" ? " done" : ""}`; fill(state, sign === "turn" ? h("i.spinner", { "aria-hidden": "true" }) : sign && icon(sign, 15, 2.6), text && h("span", null, text)); };
  // on a quick network saving is over at once, and nobody would see it
  const saving = () => { say(t("edit.saves"), false, "turn"); holds = true; return performance.now(); };
  const saved = (began = 0) => { clearTimeout(after); after = setTimeout(() => { holds = false; if (!dirty) say(t("edit.saved"), false, "check"); }, Math.max(0, began + 750 - performance.now())); };
  const during = async run => { const began = saving(); try { const r = await run(); saved(began); return r; } catch (e) { say(e.message, true); throw e; } };
  const changed = () => { dirty = true; n++; say(t("edit.unsaved")); if (editor?.auto) { clearTimeout(timer); timer = setTimeout(save, 2500); } };
  /// One save at a time. What changes meanwhile is saved after it.
  const save = async () => {
    clearTimeout(timer);
    if (!dirty || !editor?.save) { if (editor?.save && !saves) saved(); return true; }
    if (saves) { await saves; return save(); }
    const at = n;
    const began = saving();
    saves = (async () => {
      try {
        const blob = await editor.save();
        const i = await api(`items/${item.id}/content?was=${item.changed}`, { method: "PUT", body: blob });
        Object.assign(item, i);
        last = [{ ...item }, blob];
        editor?.saved?.();
        if (n === at) { dirty = false; saved(began); } else say(t("edit.unsaved"));
        return true;
      } catch (e) {
        if (e.word === "changed") { const c = await dialog(t("edit.conflict"), close => [h("p", null, t("edit.conflictText")), answers(button(t("edit.copy"), () => close("copy")), button(t("edit.over"), () => close("over"), { main: true }))], { sign: "warn", bad: true, ask: true });
          if (c === "over") { item.changed = (await api(`items/${item.id}`)).changed; saves = null; return save(); }
          if (c === "copy") { const i = await api(`new?parent=${item.parent ?? 0}&name=${encodeURIComponent(item.name)}&choice=both`, { method: "PUT", body: await editor.save() }); dirty = false; tell(t("edit.copied", { name: i.name })); return true; } }
        say(e.message, true); if (e.word !== "changed") tell(e.message, { bad: true }); return false;
      } finally { saves = null; }
    })();
    return saves;
  };
  const may = async () => { if (!dirty) return true; if (editor?.save && await save()) return true; return sure(t("edit.lose"), t("edit.loseText"), t("edit.leave"), { sign: "warn" }); };
  const leave = async () => { if (await may()) { dirty = false; back ? back() : guest ? close() : goBack(`/folder/${item.parent ?? 0}`); } };
  const close = () => { gone = true; clean(); el.remove(); removeEventListener("keydown", keys); removeEventListener("beforeunload", stay); document.body.classList.remove("viewing"); };
  const step = async by => { const all = items.filter(i => opens.has(kindOf(i))), k = all.findIndex(i => i.id === item.id); const next = all[k + by]; if (!next || !await may()) return; item = next; holds = false; if (!guest) { viewing.item = next; history.replaceState(history.state, "", `/open/${next.id}`); } show(); };
  const keys = e => {
    if ($("dialog[open], #menu")) return;
    if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); editor?.finish ? editor.finish() : save(); }
    else if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable || editor?.keys) return;
    else if (e.key === "Escape") leave();
    else if (e.key === "ArrowRight" && !editor) step(1);
    else if (e.key === "ArrowLeft" && !editor) step(-1);
  };
  const stay = e => { if (dirty) e.preventDefault(); };
  const use = async (tool, opts) => {
    clean();
    const way = onTheWay(item);
    fill(box, way.el);
    const mine = item.id;
    const m = await load(tool);
    const e = await m.open(KIT, item, box, { bytes: () => bytesOf(item, way.step), url: content(item), way, tools, changed, save, say, during, change: change && !guest, leave: show, dirty: () => dirty, drop() { clearTimeout(timer); dirty = false; say(""); }, saveAs: async (name, blob) => { const i = await api(`new?parent=${item.parent ?? 0}&name=${encodeURIComponent(name)}&choice=both`, { method: "PUT", body: blob }); items = [...items, i]; item = i; viewing.item = i; history.replaceState(history.state, "", `/open/${i.id}`); tell(t("edit.copied", { name: i.name })); show(); }, done: i => { Object.assign(item, i); dirty = false; show(); }, ...opts });
    if (gone || item.id !== mine) return e?.close?.();
    editor = e;
  };
  const edit = tries(tool => use(tool, { edit: true }));
  async function show() {
    clean(); kind = kindOf(item); name.textContent = item.name; el.className = `viewer v-${kind}`; if (!holds) say(guest ? bytes(item.size) : "");
    const i = item, arrows = ["image", "video"].includes(kind) && items.filter(x => opens.has(kindOf(x))).length > 1;
    fill(side, kind === "image" && change && !guest && !/^(svg|gif)$/.test(endingOf(i.name)) && button(t("edit"), () => edit("picture"), { sign: "pen" }), own() && round("share", t("share"), () => shareDialog(i)), round("download", t("download"), () => downloadAll([i])), !guest && round("more", t("more"), e => menu([own() && { sign: "star", label: t(i.star ? "unstar" : "star"), run: tries(async () => { await act("star", { ids: [i.id], on: !i.star }); i.star = !i.star; }) }, { sign: "versions", label: t("versions"), run: async () => { await may(); await versionsDialog(i, change); const now = await api(`items/${i.id}`).catch(() => i); if (now.changed !== i.changed) { Object.assign(i, now); show(); } } }, change && { sign: "trash", label: t("trash.put"), bad: true, run: tries(async () => { dirty = false; await act("trash", { ids: [i.id] }); tell(t("trashed", { n: 1, name: i.name }), { items: [i], label: t("undo"), run: tries(async () => { await act("restore", { ids: [i.id] }); page.refresh?.(); }) }); page.stale = true; goBack("/"); }) }], e.currentTarget)));
    try {
      // the app shows photos by itself, and comes here only to change one
      if (kind === "image" && APP && location.hash === "#edit") { history.replaceState(history.state, "", location.pathname); await edit("picture"); }
      else if (kind === "image") picture(i);
      else if (kind === "video") fill(box, h("video", { src: content(i), controls: true, autoplay: true, playsinline: true, poster: small(i), onerror: () => none(i, t("open.film")) }));
      else if (kind === "audio") fill(box, h("div.center", null, h("span.sign.huge-sign", null, icon("music", 44, 1.3)), h("h2", null, i.name), h("audio", { src: content(i), controls: true, autoplay: true })));
      else if (kind === "pdf") await use("pdf");
      else if (kind === "word") await use("word");
      else if (kind === "sheet") await use("sheet");
      else if (kind === "csv" && i.size < 25e6) await use("csv");
      else if (kind === "json" && i.size < 8e6) await use("json");
      else if (kind === "text" && i.size < 3e6) await use("text");
      else none(i);
    } catch (e) { if (!gone) { console.error(e); none(i, e.word === "offline" ? e.message : t("open.broken")); } }
    if (arrows) box.append(round("left", t("before"), () => step(-1), { class: "round go left" }), round("right", t("after"), () => step(1), { class: "round go right" }));
  }
  const none = (i, text) => fill(box, h("div.center", null, empty(SIGN[kind], i.name, text ?? t(kind.startsWith("old") ? "open.old" : "open.cannot"), h("p.dim", null, bytes(i.size)), button(t("download"), () => downloadAll([i]), { sign: "download", main: true }))));
  function picture(i) {
    const im = h("img", { alt: i.name, draggable: "false" });
    let large = false;
    const whole = () => { if (!large) { large = true; im.src = content(i); } };
    im.onerror = () => { if (large) none(i, /^hei[cf]$/.test(endingOf(i.name)) ? t("open.heic") : t("open.broken")); else whole(); };
    if (i.size < 700_000 || endingOf(i.name) === "gif" || endingOf(i.name) === "svg") whole(); else im.src = small(i, 1600) + "&only=1";
    const wrap = h("div.zoom", null, im);
    let z = 1, x = 0, y = 0;
    const set = () => { if (z > 1.3) whole(); im.style.transform = z === 1 ? "" : `translate(${x}px,${y}px) scale(${z})`; wrap.classList.toggle("in", z > 1); };
    const zoom = (to, cx, cy) => { const r = wrap.getBoundingClientRect(), px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2, k = clamp(to, 1, 8) / z; x = px - (px - x) * k; y = py - (py - y) * k; z *= k; if (z < 1.02) { z = 1; x = y = 0; } set(); };
    wrap.onwheel = e => { e.preventDefault(); zoom(z * Math.exp(-e.deltaY / (e.ctrlKey ? 90 : 320)), e.clientX, e.clientY); };
    wrap.ondblclick = e => zoom(z > 1 ? 1 : 2.5, e.clientX, e.clientY);
    const fingers = new Map(); let gap = 0, start = null;
    wrap.onpointerdown = e => { wrap.setPointerCapture(e.pointerId); fingers.set(e.pointerId, e); start = { x: e.clientX, y: e.clientY }; gap = 0; };
    wrap.onpointermove = e => {
      const old = fingers.get(e.pointerId); if (!old) return;
      fingers.set(e.pointerId, e);
      if (fingers.size === 2) { const [a, b] = [...fingers.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (gap) zoom(z * d / gap, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2); gap = d; start = null; }
      else if (z > 1) { x += e.clientX - old.clientX; y += e.clientY - old.clientY; set(); }
    };
    wrap.onpointerup = wrap.onpointercancel = e => { fingers.delete(e.pointerId); if (z === 1 && start && e.pointerType === "touch" && Math.abs(e.clientX - start.x) > 60 && Math.abs(e.clientY - start.y) < 80) step(e.clientX < start.x ? 1 : -1); gap = 0; };
    fill(box, wrap);
  }
  addEventListener("keydown", keys);
  addEventListener("beforeunload", stay);
  document.body.append(el);
  document.body.classList.add("viewing");
  show();
  return { close, may, get dirty() { return dirty; } };
}

// ---- zip files, which Word and Excel files are ----
const TABLE = (() => { const a = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; a[n] = c; } return a; })();
const sum = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
const through = async (b, s) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(s)).arrayBuffer());
/// { "name": text or bytes } becomes a file. `raw` parts of `unzip` go back as they were.
async function zipFiles(files) {
  const parts = [], index = []; let at = 0;
  for (const [name, v] of Object.entries(files)) {
    const n = new TextEncoder().encode(name);
    const part = v.raw ? v : await (async () => { const b = typeof v === "string" ? new TextEncoder().encode(v) : v; return { raw: await through(b, new CompressionStream("deflate-raw")), sum: sum(b), size: b.length, how: 8 }; })();
    const head = size => { const d = new DataView(new ArrayBuffer(size)); return d; };
    const write = (d, o) => { d.setUint16(o, 20, true); d.setUint16(o + 2, 0x800, true); d.setUint16(o + 4, part.how, true); d.setUint32(o + 6, 0x5a210000, true); d.setUint32(o + 10, part.sum, true); d.setUint32(o + 14, part.raw.length, true); d.setUint32(o + 18, part.size, true); d.setUint16(o + 22, n.length, true); };
    const a = head(30); a.setUint32(0, 0x04034b50, true); write(a, 4);
    const b = head(46); b.setUint32(0, 0x02014b50, true); b.setUint16(4, 20, true); write(b, 6); b.setUint32(42, at, true);
    parts.push(a.buffer, n, part.raw); index.push(b.buffer, n); at += 30 + n.length + part.raw.length;
  }
  const size = index.reduce((s, b) => s + b.byteLength, 0), end = new DataView(new ArrayBuffer(22)), count = Object.keys(files).length;
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, count, true); end.setUint16(10, count, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...index, end.buffer]);
}
async function unzip(buffer) {
  const b = new Uint8Array(buffer), d = new DataView(buffer), out = {};
  let e = b.length - 22;
  while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not a zip file");
  for (let n = d.getUint16(e + 10, true), at = d.getUint32(e + 16, true); n--;) {
    const how = d.getUint16(at + 10, true), length = d.getUint32(at + 20, true), names = d.getUint16(at + 28, true), from = d.getUint32(at + 42, true);
    const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + names)), start = from + 30 + d.getUint16(from + 26, true) + d.getUint16(from + 28, true), raw = b.slice(start, start + length);
    if (!name.endsWith("/")) out[name] = { raw, how, sum: d.getUint32(at + 16, true), size: d.getUint32(at + 24, true), bytes: () => how ? through(raw, new DecompressionStream("deflate-raw")) : raw, async text() { return new TextDecoder().decode(await this.bytes()); } };
    at += 46 + names + d.getUint16(at + 30, true) + d.getUint16(at + 32, true);
  }
  return out;
}

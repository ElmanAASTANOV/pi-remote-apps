// Excel files. IronCalc reads them and counts, and this draws the cells. Saving changes only the cells that somebody changed
// inside the original file, so charts, pictures and everything else that it holds stay as they are.
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const ROWS = 1048576, COLS = 16384;
const letters = n => { let s = ""; while (n > 0) { n--; s = String.fromCharCode(65 + n % 26) + s; n = Math.floor(n / 26); } return s; };
const number = s => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const place = ref => { const m = /^([A-Z]+)(\d+)$/.exec(ref); return [+m[2], number(m[1])]; };

async function engine(kit) { const m = await kit.load("sheet.js"); await (engine.on ??= m.start({ module_or_path: fetch(kit.FILES["sheet.wasm"]) })); return m.Model; }
export async function blank(kit) { const Model = await engine(kit); return new Blob([new Model("Bulud", "en", "UTC", "en").toXlsx()]); }

// ---- putting the changes into the original file
const parse = text => { const d = new DOMParser().parseFromString(text, "application/xml"); if (d.getElementsByTagName("parsererror").length) throw new Error("not readable"); return d; };
const write = d => X + new XMLSerializer().serializeToString(d).replace(/^<\?xml[^>]*\?>\s*/, "");
const all = (el, name) => [...el.getElementsByTagNameNS("*", name)];
async function sheetsOf(parts) {
  const book = parse(await parts["xl/workbook.xml"].text()), rels = new Map(all(parse(await parts["xl/_rels/workbook.xml.rels"].text()), "Relationship").map(r => [r.getAttribute("Id"), r.getAttribute("Target")]));
  return { book, list: all(book, "sheet").map(s => { const to = rels.get(s.getAttributeNS(REL, "id") ?? s.getAttribute("r:id")) ?? ""; return { name: s.getAttribute("name"), path: to.startsWith("/") ? to.slice(1) : `xl/${to}` }; }) };
}
/// `touched` has for each sheet by name the cells like "B3" with the number format they had and have.
export async function patch(kit, original, counted, touched) {
  const parts = await kit.unzip(original), mine = await kit.unzip(counted.buffer.slice(counted.byteOffset, counted.byteOffset + counted.byteLength));
  const [a, b] = [await sheetsOf(parts), await sheetsOf(mine)];
  const words = mine["xl/sharedStrings.xml"] ? all(parse(await mine["xl/sharedStrings.xml"].text()), "si").map(si => all(si, "t").map(x => x.textContent).join("")) : [];
  const out = { ...parts };
  let styles = null;
  for (const sheet of a.list) {
    const source = b.list.find(s => s.name === sheet.name), part = parts[sheet.path], cells = touched.get(sheet.name) ?? new Map();
    if (!source || !part || !sheet.path.includes("worksheets/")) continue;
    const doc = parse(await part.text());
    const own = new Map(all(doc, "c").map(c => [c.getAttribute("r"), c]));
    const counts = [...own.values()].some(c => all(c, "f").length);
    if (!cells.size && !counts) continue;
    const now = new Map(all(parse(await mine[source.path].text()), "c").map(c => [c.getAttribute("r"), c]));
    const data = all(doc, "sheetData")[0], make = name => doc.createElementNS(NS, name);
    const value = (c, from) => {
      // what the engine counted, in the form that Excel keeps it
      for (const old of [...c.children]) if (["v", "is"].includes(old.localName)) old.remove();
      c.removeAttribute("t");
      if (!from) return;
      const v = all(from, "v")[0], is = all(from, "is")[0]; let t = from.getAttribute("t"), text = v?.textContent;
      if (t === "s") { text = words[+text] ?? ""; t = "str"; } else if (is) { text = all(is, "t").map(x => x.textContent).join(""); t = "str"; }
      if (text == null) return;
      if (t === "str" && !all(c, "f").length) { c.setAttribute("t", "inlineStr"); const i = make("is"), x = make("t"); x.textContent = text; if (/^\s|\s$|\n/.test(text)) x.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve"); i.append(x); c.append(i); return; }
      if (t && t !== "n") c.setAttribute("t", t);
      const x = make("v"); x.textContent = text; c.append(x);
    };
    const formula = (c, from) => { for (const f of all(c, "f")) f.remove(); const f = from && all(from, "f")[0]; if (f) { const x = make("f"); x.textContent = f.textContent; c.prepend(x); } };
    // cells that share one formula: once one of them changes, each gets its own
    const shared = new Set([...cells.keys()].flatMap(r => { const f = own.get(r) && all(own.get(r), "f")[0]; return f?.getAttribute("t") === "shared" ? [f.getAttribute("si")] : []; }));
    if (shared.size) for (const [r, c] of own) { const f = all(c, "f")[0]; if (f && shared.has(f.getAttribute("si")) && !cells.has(r)) formula(c, now.get(r)); }
    const rows = new Map([...data.children].map(r => [+r.getAttribute("r"), r]));
    for (const [r, format] of cells) {
      const [row, column] = place(r), from = now.get(r);
      let line = rows.get(row), c = own.get(r);
      if (!c) {
        if (!from) continue;
        if (!line) { line = make("row"); line.setAttribute("r", row); data.insertBefore(line, [...data.children].find(x => +x.getAttribute("r") > row) ?? null); rows.set(row, line); }
        line.removeAttribute("spans");
        c = make("c"); c.setAttribute("r", r);
        line.insertBefore(c, [...line.children].find(x => place(x.getAttribute("r"))[1] > column) ?? null);
        if (line.getAttribute("s")) c.setAttribute("s", line.getAttribute("s"));
        own.set(r, c);
      }
      formula(c, from); value(c, from);
      // somebody typed a day or an amount of money into a plain cell, and it got a look for that
      if (from && format.now !== format.was && format.now !== "general") { styles ??= await looks(parts); c.setAttribute("s", styles.with(+(c.getAttribute("s") ?? 0), format.now)); }
    }
    // everything that depends on them
    if (counts) for (const [r, c] of own) if (!cells.has(r) && all(c, "f").length && now.has(r)) value(c, now.get(r));
    const dim = all(doc, "dimension")[0];
    if (dim && cells.size) { const at = [...own.keys()].map(place); if (at.length) dim.setAttribute("ref", `${letters(Math.min(...at.map(p => p[1])))}${Math.min(...at.map(p => p[0]))}:${letters(Math.max(...at.map(p => p[1])))}${Math.max(...at.map(p => p[0]))}`); }
    out[sheet.path] = write(doc);
  }
  if (styles) out["xl/styles.xml"] = write(styles.doc);
  // Excel counts again when it opens the file, and makes its own list of what to count first
  let calc = all(a.book, "calcPr")[0];
  if (!calc) { calc = a.book.createElementNS(NS, "calcPr"); const after = ["definedNames", "externalReferences", "functionGroups", "sheets"].map(n => all(a.book, n)[0]).find(Boolean); after.after(calc); }
  calc.setAttribute("fullCalcOnLoad", "1");
  out["xl/workbook.xml"] = write(a.book);
  if (out["xl/calcChain.xml"]) {
    delete out["xl/calcChain.xml"];
    for (const [path, name] of [["xl/_rels/workbook.xml.rels", "Relationship"], ["[Content_Types].xml", "Override"]]) { const d = parse(await parts[path].text()); for (const e of all(d, name)) if (/calcChain\.xml$/.test(e.getAttribute("Target") ?? e.getAttribute("PartName") ?? "")) e.remove(); out[path] = write(d); }
  }
  return kit.zip(out);
}
async function looks(parts) {
  const doc = parse(await parts["xl/styles.xml"].text()), xfs = all(doc, "cellXfs")[0], made = new Map();
  const known = { "0": 1, "0.00": 2, "#,##0": 3, "#,##0.00": 4, "0%": 9, "0.00%": 10 };
  return { doc, with(s, format) {
    const key = `${s}|${format}`;
    if (made.has(key)) return made.get(key);
    let id = known[format];
    if (id == null) {
      let fmts = all(doc, "numFmts")[0];
      if (!fmts) { fmts = doc.createElementNS(NS, "numFmts"); doc.documentElement.prepend(fmts); }
      const same = all(fmts, "numFmt").find(f => f.getAttribute("formatCode") === format);
      id = same ? +same.getAttribute("numFmtId") : Math.max(163, ...all(fmts, "numFmt").map(f => +f.getAttribute("numFmtId"))) + 1;
      if (!same) { const f = doc.createElementNS(NS, "numFmt"); f.setAttribute("numFmtId", id); f.setAttribute("formatCode", format); fmts.append(f); fmts.setAttribute("count", fmts.children.length); }
    }
    const xf = xfs.children[s].cloneNode(true);
    xf.setAttribute("numFmtId", id); xf.setAttribute("applyNumberFormat", "1");
    xfs.append(xf); xfs.setAttribute("count", xfs.children.length);
    made.set(key, xfs.children.length - 1);
    return xfs.children.length - 1;
  } };
}

// ---- the grid
/// Where rows or columns begin. Most have the usual size, and `runs` lists the others.
class Axis {
  constructor({ default_size, runs }, most) { this.usual = default_size; this.most = most; this.runs = [...runs].sort((a, b) => a.first - b.first); let at = 0, next = 1; for (const r of this.runs) { at += (r.first - next) * default_size; r.at = at; at += (r.last - r.first + 1) * r.size; next = r.last + 1; } }
  run(n) { let a = 0, b = this.runs.length - 1, best = null; while (a <= b) { const m = a + b >> 1; if (this.runs[m].first <= n) { best = this.runs[m]; a = m + 1; } else b = m - 1; } return best; }
  size(n) { const r = this.run(n); return r && n <= r.last ? r.size : this.usual; }
  start(n) { const r = this.run(n); if (!r) return (n - 1) * this.usual; return n <= r.last ? r.at + (n - r.first) * r.size : r.at + (r.last - r.first + 1) * r.size + (n - r.last - 1) * this.usual; }
  find(px) { let a = 1, b = this.most; while (a < b) { const m = a + b + 1 >> 1; if (this.start(m) <= px) a = m; else b = m - 1; } return a; }
}
export async function open(kit, item, box, o) {
  const { h, t, fill, button, round, clamp } = kit;
  const [Model, original] = await Promise.all([engine(kit), o.bytes()]);
  let bytes = original;
  const locale = { de: "de", az: "en" }[kit.lang] ?? "en", zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = () => { try { return Model.fromXlsx(new Uint8Array(bytes), item.name, locale, zone, locale === "de" ? "de" : "en"); } catch (e) { if (/locale|language|time/i.test(String(e))) return Model.fromXlsx(new Uint8Array(bytes), item.name, "en", "UTC", "en"); throw e; } };
  let model = start(), sheet = Math.max(0, model.getWorksheetsProperties().findIndex(s => s.state === "visible")), rows, cols, merged, at = { row: 1, column: 1 }, to = { row: 1, column: 1 }, typing = null;
  const touched = new Map(), charts = new TextDecoder("latin1").decode(new Uint8Array(original).slice(-65536)).includes("xl/charts/");
  const HEAD = 46, TOP = 26, zoom = innerWidth < 760 ? 0.92 : 1;

  const canvas = h("canvas"), space = h("div.space-maker"), input = h("textarea.cell-input", { hidden: true, rows: 1, spellcheck: "false", "aria-label": t("sheet.cell") }), hold = h("div.grid-hold", { tabindex: "0", role: "application", "aria-label": item.name }, space, h("div.sticky", null, canvas, input));
  const where = h("b.cell-name"), line = h("input.formula", { "aria-label": t("sheet.formula"), spellcheck: "false", readonly: !o.change }), tabs = h("div.sheet-tabs", { role: "tablist" }), sumUp = h("small.dim");
  const cv = canvas.getContext("2d");
  const from = () => ({ r1: Math.min(at.row, to.row), c1: Math.min(at.column, to.column), r2: Math.max(at.row, to.row), c2: Math.max(at.column, to.column) });
  const mergeAt = (r, c) => merged.find(m => r >= m.row && r < m.row + m.height && c >= m.column && c < m.column + m.width);

  function sheetNow() {
    rows = new Axis(model.getRowSizes(sheet), ROWS); cols = new Axis(model.getColumnSizes(sheet), COLS); merged = model.getMergedCells(sheet);
    // as far as there is something, and some more to write into
    let r = 60, c = 20;
    const many = model.getCellsBlock(sheet, 1, 1, 200, 2000);
    // Excel makes a row as high as its largest letters, but other programs don't write that down
    const high = new Map();
    for (const x of many.texts) { const st = many.styles[many.style_indices[(x.row - many.row) * many.width + x.column - many.column]]?.style, px = (st?.font.sz ?? 11) * 1.333 * 1.3; if (px > rows.usual + 1 && !(mergeAt(x.row, x.column)?.height > 1)) high.set(x.row, Math.max(high.get(x.row) ?? 0, Math.ceil(px))); }
    for (const [n, px] of high) if (!(rows.run(n)?.last >= n)) rows.runs.push({ first: n, last: n, size: px });
    if (high.size) rows = new Axis({ default_size: rows.usual, runs: rows.runs }, ROWS);
    for (const x of many.texts) { r = Math.max(r, x.row + 40); c = Math.max(c, x.column + 8); }
    if (many.texts.some(x => x.row > 1900)) r = Math.max(r, 100000);
    sheetNow.r = Math.max(sheetNow.r ?? 0, r); sheetNow.c = Math.max(sheetNow.c ?? 0, c);
    space.style.width = HEAD + cols.start(sheetNow.c + 1) * zoom + "px"; space.style.height = TOP + rows.start(sheetNow.r + 1) * zoom + "px";
    fill(tabs, model.getWorksheetsProperties().map((s, n) => s.state === "visible" && h("button", { type: "button", role: "tab", "aria-selected": String(n === sheet), onclick() { end(); sheet = n; at = to = { row: 1, column: 1 }; sheetNow.r = sheetNow.c = 0; hold.scrollTo(0, 0); sheetNow(); show(); paint(); hold.focus({ preventScroll: true }); } }, s.name)));
  }
  let asked;
  const paint = () => { cancelAnimationFrame(asked); asked = requestAnimationFrame(draw); };
  function draw() {
    const w = hold.clientWidth, tall = hold.clientHeight, dots = devicePixelRatio || 1;
    if (!w) return;
    if (canvas.width !== Math.round(w * dots) || canvas.height !== Math.round(tall * dots)) { canvas.width = Math.round(w * dots); canvas.height = Math.round(tall * dots); canvas.style.width = w + "px"; canvas.style.height = tall + "px"; }
    const sx = hold.scrollLeft / zoom, sy = hold.scrollTop / zoom, r1 = rows.find(sy), c1 = cols.find(sx);
    let r2 = r1, c2 = c1; while (r2 < ROWS && (rows.start(r2 + 1) - sy) * zoom < tall) r2++; while (c2 < COLS && (cols.start(c2 + 1) - sx) * zoom < w) c2++;
    const X1 = c => HEAD + (cols.start(c) - sx) * zoom, Y1 = r => TOP + (rows.start(r) - sy) * zoom;
    // text of cells to the left may reach into the picture
    const c0 = Math.max(1, c1 - 6), b = model.getCellsBlock(sheet, r1, c0, c2 - c0 + 1, r2 - r1 + 1);
    const text = new Map(b.texts.map(x => [x.row * 20000 + x.column, x])), look = (r, c) => b.styles[b.style_indices[(r - b.row) * b.width + c - b.column]]?.style;
    cv.setTransform(dots, 0, 0, dots, 0, 0);
    cv.fillStyle = "#fff"; cv.fillRect(0, 0, w, tall);
    cv.save(); cv.beginPath(); cv.rect(HEAD, TOP, w, tall); cv.clip();
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) { const f = look(r, c)?.fill?.color; if (f && !mergeAt(r, c)) { cv.fillStyle = model.resolveColor(f) || "#fff"; cv.fillRect(X1(c), Y1(r), cols.size(c) * zoom + 0.5, rows.size(r) * zoom + 0.5); } }
    if (model.getShowGridLines(sheet)) { cv.strokeStyle = "#e3e6e8"; cv.lineWidth = 1; cv.beginPath(); for (let r = r1; r <= r2; r++) { const y = Math.round(Y1(r + 1)) - 0.5; cv.moveTo(HEAD, y); cv.lineTo(w, y); } for (let c = c1; c <= c2; c++) { const x = Math.round(X1(c + 1)) - 0.5; cv.moveTo(x, TOP); cv.lineTo(x, tall); } cv.stroke(); }
    for (const m of merged) if (m.row <= r2 && m.row + m.height > r1 && m.column <= c2 && m.column + m.width > c1) { const s = model.getCellStyle(sheet, m.row, m.column).style; cv.fillStyle = s.fill?.color ? model.resolveColor(s.fill.color) : "#fff"; cv.fillRect(X1(m.column), Y1(m.row), X1(m.column + m.width) - X1(m.column) - 1, Y1(m.row + m.height) - Y1(m.row) - 1); const x = model.getFormattedCell(sheet, m.row, m.column); if (x.text) words(x, s, model.getCellType(sheet, m.row, m.column), X1(m.column), Y1(m.row), X1(m.column + m.width) - X1(m.column), Y1(m.row + m.height) - Y1(m.row), 0, 0); }
    for (const x of b.texts) {
      if (mergeAt(x.row, x.column) || typing && typing.row === x.row && typing.column === x.column) continue;
      const s = look(x.row, x.column); if (!s) continue;
      // a long text runs over empty cells beside it
      let left = 0, right = 0;
      if (x.cell_type === 2 && !s.alignment?.wrap_text) { const a = s.alignment?.horizontal; if (a !== "right") for (let c = x.column + 1; c <= c2 && !text.has(x.row * 20000 + c); c++) right += cols.size(c) * zoom; if (a === "right" || a === "center") for (let c = x.column - 1; c >= c0 && !text.has(x.row * 20000 + c); c--) left += cols.size(c) * zoom; }
      words(x, s, x.cell_type, X1(x.column), Y1(x.row), cols.size(x.column) * zoom, rows.size(x.row) * zoom, left, right);
    }
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) {
      const e = look(r, c)?.border; if (!e) continue;
      const x = Math.round(X1(c)) - 0.5, y = Math.round(Y1(r)) - 0.5, x2 = Math.round(X1(c + 1)) - 0.5, y2 = Math.round(Y1(r + 1)) - 0.5;
      for (const [side, ...p] of [["left", x, y, x, y2], ["right", x2, y, x2, y2], ["top", x, y, x2, y], ["bottom", x, y2, x2, y2]]) { const k = e[side]; if (!k) continue; cv.strokeStyle = k.color ? model.resolveColor(k.color) : "#000"; cv.lineWidth = /thick/.test(k.style) ? 3 : /medium/.test(k.style) ? 2 : 1; cv.setLineDash(/dash|dot/i.test(k.style) ? [3, 2] : []); cv.beginPath(); cv.moveTo(p[0], p[1]); cv.lineTo(p[2], p[3]); cv.stroke(); }
      cv.setLineDash([]);
    }
    const f = from(), m = mergeAt(at.row, at.column), bx = X1(m && f.c1 === f.c2 ? m.column : f.c1), by = Y1(m && f.r1 === f.r2 ? m.row : f.r1), ex = X1(m && f.c1 === f.c2 ? m.column + m.width : f.c2 + 1), ey = Y1(m && f.r1 === f.r2 ? m.row + m.height : f.r2 + 1);
    if (f.r1 !== f.r2 || f.c1 !== f.c2) { cv.fillStyle = "#17456e14"; cv.fillRect(bx, by, ex - bx, ey - by); }
    cv.strokeStyle = "#17456e"; cv.lineWidth = 2; cv.strokeRect(bx, by, ex - bx - 1, ey - by - 1);
    cv.restore();
    // letters and numbers at the edges
    cv.fillStyle = "#f4f6f7"; cv.fillRect(0, 0, w, TOP); cv.fillRect(0, 0, HEAD, tall);
    cv.font = "500 12px Geist, system-ui"; cv.textAlign = "center"; cv.textBaseline = "middle";
    cv.save(); cv.beginPath(); cv.rect(HEAD, 0, w, TOP); cv.clip();
    for (let c = c1; c <= c2; c++) { const on = c >= f.c1 && c <= f.c2; if (on) { cv.fillStyle = "#dfe8ef"; cv.fillRect(X1(c), 0, cols.size(c) * zoom, TOP); } if (cols.size(c) < 8) continue; cv.fillStyle = on ? "#10202e" : "#5d6b78"; cv.fillText(letters(c), X1(c) + cols.size(c) * zoom / 2, TOP / 2 + 1); }
    cv.restore(); cv.save(); cv.beginPath(); cv.rect(0, TOP, HEAD, tall); cv.clip();
    for (let r = r1; r <= r2; r++) { const on = r >= f.r1 && r <= f.r2; if (on) { cv.fillStyle = "#dfe8ef"; cv.fillRect(0, Y1(r), HEAD, rows.size(r) * zoom); } if (rows.size(r) < 8) continue; cv.fillStyle = on ? "#10202e" : "#5d6b78"; cv.fillText(String(r), HEAD / 2, Y1(r) + rows.size(r) * zoom / 2 + 1); }
    cv.restore();
    cv.strokeStyle = "#d5dadd"; cv.lineWidth = 1; cv.beginPath(); cv.moveTo(0, TOP - 0.5); cv.lineTo(w, TOP - 0.5); cv.moveTo(HEAD - 0.5, 0); cv.lineTo(HEAD - 0.5, tall); cv.stroke();
    if (typing) { const c = typing; input.style.left = X1(c.column) + "px"; input.style.top = Y1(c.row) + "px"; input.style.minWidth = cols.size(c.column) * zoom + "px"; input.style.height = Math.max(24, rows.size(c.row) * zoom) + "px"; }
  }
  function words(x, s, type, left, top, w, tall, more, right) {
    const a = s.alignment ?? {}, size = (s.font.sz || 11) * 1.333 * zoom, side = a.horizontal && !["general", "fill", "justify", "distributed"].includes(a.horizontal) ? a.horizontal : type === 2 ? "left" : type === 1 ? "right" : "center";
    cv.font = `${s.font.i ? "italic " : ""}${s.font.b ? "700 " : ""}${size}px "${(s.font.name || "Calibri").replace(/["\\]/g, "")}", Calibri, Carlito, Arial, sans-serif`;
    cv.fillStyle = x.color ?? ((s.font.color && model.resolveColor(s.font.color)) || "#000"); cv.textAlign = side === "center" ? "center" : side === "right" ? "right" : "left"; cv.textBaseline = "alphabetic";
    cv.save(); cv.beginPath(); cv.rect(left - more, top, w + more + right, tall); cv.clip();
    let lines = x.text.split("\n");
    if (a.wrap_text) lines = lines.flatMap(l => { const out = []; let now = ""; for (const k of l.split(" ")) { const next = now ? `${now} ${k}` : k; if (now && cv.measureText(next).width > w - 6) { out.push(now); now = k; } else now = next; } return [...out, now]; });
    // a number that does not fit shows as ####, as everywhere
    else if (type === 1 && cv.measureText(x.text).width > w - 2) lines = ["#".repeat(Math.max(1, Math.floor(w / cv.measureText("#").width)))];
    const step = size * 1.22, high = lines.length * step, y = top + (a.vertical === "top" ? 1 : a.vertical === "center" ? (tall - high) / 2 : tall - high - 1), at = side === "center" ? left + w / 2 : side === "right" ? left + w - 4 : left + 4;
    lines.forEach((l, n) => { const base = y + n * step + size * 0.96; cv.fillText(l, at, base); if (s.font.u || s.font.strike) { const m = cv.measureText(l).width, b = side === "center" ? at - m / 2 : side === "right" ? at - m : at; cv.fillRect(b, base + (s.font.u ? 2 : -size * 0.3), m, 1); } });
    cv.restore();
  }
  function show() {
    const f = from(), one = f.r1 === f.r2 && f.c1 === f.c2;
    where.textContent = one ? `${letters(at.column)}${at.row}` : `${letters(f.c1)}${f.r1}:${letters(f.c2)}${f.r2}`;
    if (document.activeElement !== line) line.value = model.getCellContent(sheet, at.row, at.column);
    let sum = 0, n = 0;
    if (!one) { const b = model.getCellsBlock(sheet, f.r1, f.c1, Math.min(f.c2 - f.c1 + 1, 60), Math.min(f.r2 - f.r1 + 1, 2000)); for (const x of b.texts) if (x.cell_type === 1) { const v = value(x.row, x.column); if (v != null) { sum += v; n++; } } }
    sumUp.textContent = n > 1 ? t("sheet.sum", { sum: kit.num(sum, 2), n }) : "";
  }
  // a formula has no plain number to ask for, so its text has to do
  const value = (r, c) => { const s = model.getFormattedCellValue(sheet, r, c).replace(/[^\d.,\-()%]/g, ""), de = locale === "de", v = parseFloat((de ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "")).replace(/[()%]/g, "")); return Number.isFinite(v) ? (/^\(/.test(s) ? -v : v) * (s.endsWith("%") ? 0.01 : 1) : null; };
  function move(row, column, more) {
    row = clamp(row, 1, ROWS); column = clamp(column, 1, COLS);
    const m = !more && mergeAt(row, column); if (m) { row = m.row; column = m.column; }
    to = { row, column }; if (!more) at = { ...to };
    if (row > sheetNow.r - 5 || column > sheetNow.c - 3) { sheetNow.r = Math.max(sheetNow.r, row + 40); sheetNow.c = Math.max(sheetNow.c, column + 8); space.style.width = HEAD + cols.start(sheetNow.c + 1) * zoom + "px"; space.style.height = TOP + rows.start(sheetNow.r + 1) * zoom + "px"; }
    const x = cols.start(column) * zoom, y = rows.start(row) * zoom, w = hold.clientWidth - HEAD, tall = hold.clientHeight - TOP;
    if (x < hold.scrollLeft) hold.scrollLeft = x; else if (x + cols.size(column) * zoom > hold.scrollLeft + w) hold.scrollLeft = x + cols.size(column) * zoom - w;
    if (y < hold.scrollTop) hold.scrollTop = y; else if (y + rows.size(row) * zoom > hold.scrollTop + tall) hold.scrollTop = y + rows.size(row) * zoom - tall;
    show(); paint();
  }
  // ---- changing
  const mark = (r, c) => { const name = model.getWorksheetsProperties()[sheet].name, cells = touched.get(name) ?? touched.set(name, new Map()).get(name), key = `${letters(c)}${r}`; if (!cells.has(key)) cells.set(key, { sheet, r, c, was: model.getCellStyle(sheet, r, c).style.num_fmt }); };
  const put = list => { if (!o.change) return; try { model.pauseEvaluation(); for (const [r, c, text] of list) { if (r > ROWS || c > COLS) continue; mark(r, c); model.setUserInput(sheet, r, c, text); } } catch (e) { console.error(e); kit.tell(t("sheet.bad"), { bad: true }); } finally { model.resumeEvaluation(); model.evaluate(); } sheetNow(); o.changed(); show(); paint(); };
  function type(text) { if (!o.change) return; typing = { ...at }; input.hidden = false; input.value = text ?? model.getCellContent(sheet, at.row, at.column); draw(); input.focus(); input.setSelectionRange(input.value.length, input.value.length); grow(); }
  const grow = () => { input.style.width = "0"; input.style.width = Math.min(input.scrollWidth + 14, hold.clientWidth - HEAD) + "px"; };
  function end(keep = true) { if (!typing) return; const c = typing, v = input.value; typing = null; input.hidden = true; if (keep && v !== model.getCellContent(sheet, c.row, c.column)) put([[c.row, c.column, v]]); else paint(); }
  input.oninput = () => { line.value = input.value; grow(); };
  input.onkeydown = e => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.altKey) { e.preventDefault(); end(); hold.focus(); move(at.row + (e.shiftKey ? -1 : 1), at.column); }
    else if (e.key === "Tab") { e.preventDefault(); end(); hold.focus(); move(at.row, at.column + (e.shiftKey ? -1 : 1)); }
    else if (e.key === "Escape") { e.preventDefault(); end(false); hold.focus(); show(); }
  };
  input.onblur = () => end();
  line.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); put([[at.row, at.column, line.value]]); hold.focus(); move(at.row + 1, at.column); } else if (e.key === "Escape") { hold.focus(); show(); } e.stopPropagation(); };
  line.onchange = () => { if (line.value !== model.getCellContent(sheet, at.row, at.column)) put([[at.row, at.column, line.value]]); };
  const back = what => { if (what === "undo" ? !model.canUndo() : !model.canRedo()) return; model[what](); o.changed(); sheetNow(); show(); paint(); };
  hold.onkeydown = e => {
    const all = e.metaKey || e.ctrlKey, go = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key], base = e.shiftKey ? to : at;
    if (go) { e.preventDefault(); let r = base.row, c = base.column; if (all) { const full = (a, b) => a >= 1 && b >= 1 && a <= sheetNow.r && b <= sheetNow.c && model.getCellType(sheet, a, b) && model.getCellContent(sheet, a, b) !== ""; const on = full(r + go[0], c + go[1]); do { r += go[0]; c += go[1]; } while (r > 1 - Math.min(0, go[0]) * 0 && c >= 1 && r <= sheetNow.r && c <= sheetNow.c && (on ? full(r + go[0], c + go[1]) : !full(r, c))); r = clamp(r, 1, sheetNow.r); c = clamp(c, 1, sheetNow.c); } else { const m = mergeAt(r, c); r += go[0] * (m && go[0] > 0 ? m.height : 1); c += go[1] * (m && go[1] > 0 ? m.width : 1); } move(r, c, e.shiftKey); }
    else if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); move(base.row + (e.key === "PageDown" ? 1 : -1) * Math.max(1, Math.floor(hold.clientHeight / rows.usual / zoom) - 2), base.column, e.shiftKey); }
    else if (e.key === "Home") { e.preventDefault(); move(all ? 1 : base.row, 1, e.shiftKey); }
    else if (e.key === "Tab") { e.preventDefault(); move(at.row, at.column + (e.shiftKey ? -1 : 1)); }
    else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); type(); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); const f = from(), list = []; for (const x of model.getCellsBlock(sheet, f.r1, f.c1, Math.min(200, f.c2 - f.c1 + 1), Math.min(5000, f.r2 - f.r1 + 1)).texts) list.push([x.row, x.column, ""]); if (list.length) put(list); }
    else if (all && e.key.toLowerCase() === "z") { e.preventDefault(); back(e.shiftKey ? "redo" : "undo"); }
    else if (all && e.key.toLowerCase() === "y") { e.preventDefault(); back("redo"); }
    else if (all && e.key.toLowerCase() === "a") { e.preventDefault(); at = { row: 1, column: 1 }; to = { row: sheetNow.r - 40, column: sheetNow.c - 8 }; show(); paint(); }
    else if (e.key.length === 1 && !all && !e.altKey) { e.preventDefault(); type(e.key); }
  };
  const hit = e => { const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; return { row: y < TOP ? 0 : rows.find((y - TOP + hold.scrollTop) / zoom), column: x < HEAD ? 0 : cols.find((x - HEAD + hold.scrollLeft) / zoom) }; };
  let down = null, last = 0;
  canvas.onpointerdown = e => {
    if (e.button) return;
    const c = hit(e); down = { ...c, x: e.clientX, y: e.clientY, touch: e.pointerType === "touch" };
    if (down.touch) return;
    e.preventDefault(); end(); hold.focus({ preventScroll: true }); canvas.setPointerCapture(e.pointerId); press(c, e.shiftKey);
  };
  function press(c, more) { if (!c.row && !c.column) return; if (!c.row) { at = { row: 1, column: c.column }; to = { row: sheetNow.r, column: c.column }; show(); paint(); } else if (!c.column) { at = { row: c.row, column: 1 }; to = { row: c.row, column: sheetNow.c }; show(); paint(); } else move(c.row, c.column, more); }
  canvas.onpointermove = e => { if (!down || down.touch || !down.row || !down.column) return; const c = hit(e); if (c.row && c.column && (c.row !== to.row || c.column !== to.column)) { to = c; show(); paint(); } };
  canvas.onpointerup = e => { const d = down; down = null; if (!d) return; if (d.touch) { if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) return; const c = hit(e), same = c.row === at.row && c.column === at.column; end(); press(c); if (same) type(); return; } const now = performance.now(); if (now - last < 350 && d.row && d.column && at.row === to.row) type(); last = now; };
  hold.onscroll = paint;
  const copy = e => { if (typing || document.activeElement === line) return; e.preventDefault(); const f = from(), out = []; for (let r = f.r1; r <= Math.min(f.r2, f.r1 + 5000); r++) { const l = []; for (let c = f.c1; c <= Math.min(f.c2, f.c1 + 200); c++) { const v = model.getFormattedCellValue(sheet, r, c); l.push(/[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v); } out.push(l.join("\t")); } e.clipboardData.setData("text/plain", out.join("\n")); };
  hold.addEventListener("copy", copy);
  hold.addEventListener("cut", e => { copy(e); hold.onkeydown(new KeyboardEvent("keydown", { key: "Delete" })); });
  hold.addEventListener("paste", e => {
    if (typing || document.activeElement === line || !o.change) return;
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replace(/\n$/, ""), table = [[""]]; let q = false;
    for (let i = 0; i < text.length; i++) { const c = text[i], l = table.at(-1); if (q) { if (c === '"' && text[i + 1] === '"') { l[l.length - 1] += '"'; i++; } else if (c === '"') q = false; else l[l.length - 1] += c; } else if (c === '"' && l.at(-1) === "") q = true; else if (c === "\t") l.push(""); else if (c === "\n") table.push([""]); else l[l.length - 1] += c; }
    const f = from(); put(table.flatMap((l, r) => l.map((v, c) => [f.r1 + r, f.c1 + c, v]))); to = { row: f.r1 + table.length - 1, column: f.c1 + table[0].length - 1 }; at = { row: f.r1, column: f.c1 }; show(); paint();
  });

  fill(box, h("div.sheet-pane", null, h("div.formula-bar", null, where, h("span.dim", null, "ƒ"), line), charts && h("p.hint", null, t("sheet.charts")), hold, h("footer", null, tabs, h("span.grow"), sumUp)));
  if (o.change) fill(o.tools, round("undo", t("undo"), () => back("undo")), round("redo", t("redo"), () => back("redo")), button(t("save"), () => { end(); o.save(); }, { main: true }));
  const sizes = new ResizeObserver(paint);
  sizes.observe(hold);
  sheetNow(); move(1, 1); hold.focus({ preventScroll: true });
  return {
    auto: true, keys: true,
    async save() {
      const list = new Map();
      for (const [name, cells] of touched) { const m = new Map(); for (const [key, c] of cells) m.set(key, { was: c.was, now: model.getCellStyle(c.sheet, c.r, c.c).style.num_fmt }); list.set(name, m); }
      return patch(kit, original, model.toXlsx(), list);
    },
    close() { sizes.disconnect(); end(false); model.free(); },
  };
}

// Draws the top of a file's first page, for the lists. The browser does it once, and the device keeps the picture.
const WIDE = 440, TALL = 372, FONT = "Calibri, Carlito, Arial, sans-serif";
const parse = text => new DOMParser().parseFromString(text, "application/xml");
const all = (el, name) => el ? [...el.getElementsByTagNameNS("*", name)] : [];
const kid = (el, ...way) => { for (const name of way) el = el && [...el.children].find(c => c.localName === name); return el ?? null; };
const at = (el, name) => el && (el.getAttribute(name) ?? [...el.attributes].find(a => a.localName === name)?.value ?? null);
const val = (el, ...way) => at(kid(el, ...way), "val");
const onOff = el => el ? !/^(0|false|none|off)$/.test(at(el, "val") ?? "1") : undefined;
const hex = c => /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c ?? "") ? `#${c.slice(-6)}` : null;

/// `from`: blob, or url and size. Gives a canvas, or null if this file shows nothing.
export async function draw(kit, name, kind, from) {
  const whole = async most => { if (from.blob) return from.blob.size > 8 * most ? null : from.blob.arrayBuffer(); if (from.size > most) return null; const r = await fetch(from.url); if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); };
  const head = async n => { if (from.blob) return from.blob.slice(0, n).arrayBuffer(); const r = await fetch(from.url, { headers: { Range: `bytes=0-${n - 1}` } }); if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); };
  if (!from.size) return sheetOfPaper().c;
  if (["text", "csv", "json"].includes(kind)) return words(await head(6000), name);
  if (kind === "audio") return cover(new Uint8Array(await head(1 << 20)));
  if (kind === "pdf") return pdf(kit, from);
  const b = await whole(15e6);
  if (!b) return null;
  const parts = await kit.unzip(b);
  if (kind === "word") return word(parts);
  if (kind === "sheet") return table(parts, kit.lang);
  // others carry a picture of their first page already
  const own = ["docProps/thumbnail.jpeg", "Thumbnails/thumbnail.png", "preview.jpg"].find(n => parts[n]);
  if (own) return shrink(await createImageBitmap(new Blob([await parts[own].bytes()])));
  return parts["ppt/presentation.xml"] ? slide(parts) : null;
}
function sheetOfPaper(w = WIDE, tall = TALL) {
  const c = document.createElement("canvas"); c.width = w; c.height = tall;
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, tall); x.fillStyle = "#1b2733"; x.textBaseline = "alphabetic";
  return { c, x };
}
function shrink(im) {
  const k = WIDE / im.width, { c, x } = sheetOfPaper(WIDE, Math.max(1, Math.min(TALL, Math.round(im.height * k))));
  x.imageSmoothingQuality = "high"; x.drawImage(im, 0, 0, WIDE, im.height * k); im.close?.();
  return c;
}
/// The picture inside a song, wherever its kind of file keeps it.
async function cover(b) {
  for (let i = 0; i < b.length - 8; i++) {
    const jpg = b[i] === 0xff && b[i + 1] === 0xd8 && b[i + 2] === 0xff, png = b[i] === 0x89 && b[i + 1] === 0x50 && b[i + 2] === 0x4e && b[i + 3] === 0x47;
    if (!jpg && !png) continue;
    const im = await createImageBitmap(new Blob([b.subarray(i)], { type: jpg ? "image/jpeg" : "image/png" })).catch(() => null);
    if (im && im.width > 40) return shrink(im);
  }
  return null;
}
async function pdf(kit, from) {
  const { core } = await kit.load("pdf.js");
  core.GlobalWorkerOptions.workerSrc = kit.FILES["pdf-worker.js"];
  // of a large file it fetches only the parts that the first page needs
  const task = core.getDocument({ ...(from.blob ? { data: new Uint8Array(await from.blob.arrayBuffer()) } : { url: from.url, disableAutoFetch: true, disableStream: from.size > 1e6 }), standardFontDataUrl: "/a/v/", wasmUrl: "/a/v/", isEvalSupported: false });
  try {
    const page = await (await task.promise).getPage(1), one = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: WIDE / one.width }), { c } = sheetOfPaper(WIDE, Math.min(TALL, Math.round(viewport.height)));
    await page.render({ canvas: c, viewport }).promise;
    return c;
  } finally { task.destroy(); }
}

// ---- text, source code and lists with commas
function words(buffer, name) {
  const b = new Uint8Array(buffer), { c, x } = sheetOfPaper();
  let text; try { text = new TextDecoder("utf-8", { fatal: true }).decode(b, { stream: true }); } catch { text = new TextDecoder("windows-1252").decode(b); }
  const end = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  // JSON in one long line gets lines here
  if (end === "json" && !text.slice(0, 300).trim().includes("\n")) { let deep = 0; text = text.replace(/"(?:[^"\\]|\\.)*"|[{}[\],:]/g, s => s === "{" || s === "[" ? `${s}\n${"  ".repeat(++deep)}` : s === "}" || s === "]" ? `\n${"  ".repeat(deep = Math.max(0, deep - 1))}${s}` : s === "," ? `,\n${"  ".repeat(deep)}` : s === ":" ? ": " : s); }
  const lines = text.split(/\r?\n/);
  if (end === "csv" || end === "tsv") {
    const by = [";", "\t", ","].find(s => lines[0].includes(s)) ?? ",", rows = lines.slice(0, 16).map(l => (l.match(by === ";" ? /("([^"]|"")*"|[^;]*)(;|$)/g : by === "\t" ? /[^\t]*(\t|$)/g : /("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).map(v => v.replace(/[;,\t]$/, "").replace(/^"|"$/g, "").replaceAll('""', '"')));
    return grid(rows.map((r, n) => r.map(v => ({ text: v, bold: n === 0, right: /^-?[\d.,\s]+[€$%]?$/.test(v) && v !== "" }))), [], []);
  }
  const plain = ["txt", "md"].includes(end), left = 34;
  let y = 30;
  for (let l of lines) {
    const big = end === "md" && /^(#{1,6})\s+/.exec(l), size = big ? [25, 21, 18][big[1].length - 1] ?? 16 : plain ? 15 : 12.5;
    if (big) l = l.slice(big[0].length); else if (end === "md") l = l.replace(/^(\s*)[-*+] /, "$1•  ").replace(/\*\*|__|`/g, "");
    x.font = `${big ? 650 : 400} ${size}px ${plain ? "Geist, Arial, sans-serif" : "ui-monospace, Menlo, Consolas, monospace"}`;
    x.fillStyle = !plain && /^\s*(\/\/|#|--|<!--|\/?\*)/.test(l) ? "#7b8894" : "#1b2733";
    const rows = plain ? wrap(x, l, WIDE - 2 * left) : [l.replaceAll("\t", "  ")];
    for (const r of rows) { y += size * 1.45; if (y > TALL + size) return c; x.fillText(r, left, y - size * .3); }
    if (big) y += 5;
  }
  return c;
}
function wrap(x, text, width) {
  const out = []; let now = "";
  for (const w of text.replaceAll("\t", "    ").split(/(?<=\s)/)) { if (now && x.measureText((now + w).trimEnd()).width > width) { out.push(now); now = w; } else now += w; if (out.length > 30) break; }
  return [...out, now];
}

// ---- Word
async function word(parts) {
  const text = async name => parts[name] ? parse(await parts[name].text()) : null;
  const linksOf = async name => new Map(all(await text(name.replace(/([^/]+)$/, "_rels/$1.rels")), "Relationship").map(r => [at(r, "Id"), at(r, "Target")]));
  const inWord = to => to?.startsWith("/") ? to.slice(1) : `word/${to}`;
  const [doc, styles, lists, links] = await Promise.all([text("word/document.xml"), text("word/styles.xml"), text("word/numbering.xml"), linksOf("word/document.xml")]);
  const body = all(doc, "body")[0], named = new Map(all(styles, "style").map(s => [at(s, "styleId"), s]));
  const first = all(styles, "style").find(s => at(s, "type") === "paragraph" && at(s, "default") === "1"), section = all(body, "sectPr")[0];
  const size = kid(section, "pgSz"), edge = kid(section, "pgMar"), wide = +at(size, "w") || 11906, k = WIDE / wide, n = v => (+v || 0) * k;
  const { c, x } = sheetOfPaper(WIDE, Math.min(TALL, Math.round(n(at(size, "h")) || TALL)));
  /// The properties of a style and of those below it, the nearest first.
  const chain = id => { const out = []; for (let s = named.get(id); s && out.length < 12; s = named.get(val(s, "basedOn"))) out.push(s); return out; };
  const defaults = kid(all(styles, "docDefaults")[0], "rPrDefault", "rPr"), pDefaults = kid(all(styles, "docDefaults")[0], "pPrDefault", "pPr");
  const pick = (list, get) => { for (const p of list) { const v = p && get(p); if (v != null) return v; } return null; };
  const images = new Map();
  const load = async (root, rels) => { for (const b of [...all(root, "blip"), ...all(root, "imagedata")].slice(0, 8)) { const id = at(b, "embed") ?? at(b, "id"), p = parts[inWord(rels.get(id))]; if (p) await createImageBitmap(new Blob([await p.bytes()], { type: /svg$/.test(rels.get(id)) ? "image/svg+xml" : "" })).then(im => images.set(b, im), () => {}); } };
  const counts = {};
  function bullet(pPr, list) {
    const num = pick(list, p => kid(p, "numPr", "numId") && kid(p, "numPr")), id = val(num, "numId");
    if (!num || id === "0") return null;
    const level = val(num, "ilvl") ?? "0", a = val(all(lists, "num").find(q => at(q, "numId") === id), "abstractNumId");
    const lvl = all(all(lists, "abstractNum").find(q => at(q, "abstractNumId") === a), "lvl").find(l => at(l, "ilvl") === level);
    const how = val(lvl, "numFmt");
    if (how === "none") return null;
    const key = `${id}.${level}`, now = (counts[key] ??= (+val(lvl, "start") || 1) - 1) + 1; counts[key] = now;
    for (const q of Object.keys(counts)) if (q.startsWith(id + ".") && +q.split(".")[1] > +level) delete counts[q];
    const mark = how === "bullet" || !lvl ? "•" : /Letter/.test(how) ? String.fromCharCode((how[0] === "u" ? 64 : 96) + (now - 1) % 26 + 1) : String(now);
    return { text: how === "bullet" || !lvl ? mark : (val(lvl, "lvlText") ?? "%1.").replace(`%${+level + 1}`, mark).replace(/%(\d)/g, (_, q) => counts[`${id}.${q - 1}`] ?? 1), pPr: kid(lvl, "pPr") };
  }
  /// Draws these from `y` on and says where they end. With `show` false it only measures.
  function flow(blocks, left, width, y, show, limit = TALL) {
    for (const b of blocks) {
      if (y > limit) break;
      if (b.localName === "sdt") y = flow([...kid(b, "sdtContent")?.children ?? []], left, width, y, show, limit);
      else if (b.localName === "tbl") y = tableOf(b, left, width, y, show, limit);
      else if (b.localName === "p") y = paragraph(b, left, width, y, show);
    }
    return y;
  }
  function paragraph(p, left, width, y, show) {
    const pPr = kid(p, "pPr"), style = chain(val(pPr, "pStyle") ?? at(first, "styleId")), own = [pPr, ...style.map(s => kid(s, "pPr"))];
    const mark = bullet(pPr, own), list = [pPr, mark?.pPr, ...own.slice(1), pDefaults], g = (el, name, other) => pick(list, q => at(kid(q, el), name)) ?? other;
    const start = n(g("ind", "left", g("ind", "start", 0))), hang = n(g("ind", "hanging", 0)), more = n(g("ind", "firstLine", 0)), end = n(g("ind", "right", g("ind", "end", 0)));
    const line = +g("spacing", "line", 240) / (g("spacing", "lineRule", "auto") === "auto" ? 240 : 276), align = pick(list, q => val(q, "jc")) ?? "left";
    const look = rPr => { const sid = val(rPr, "rStyle"), l = [rPr, ...(sid ? chain(sid).map(s => kid(s, "rPr")) : []), ...style.map(s => kid(s, "rPr")), defaults], on = name => pick(l, q => onOff(kid(q, name)));
      const px = (+pick(l, q => val(q, "sz")) || 20) * 10 * k, fill = pick(l, q => at(kid(q, "shd"), "fill"));
      return { px, font: `${on("i") ? "italic " : ""}${on("b") ? 700 : 400} ${px}px "${(pick(l, q => at(kid(q, "rFonts"), "ascii")) ?? "Calibri").replace(/"/g, "")}", ${FONT}`, color: hex(pick(l, q => val(q, "color"))) ?? "#1b2733", under: on("u"), caps: on("caps"), back: hex(fill) ?? { yellow: "#ffef5c", green: "#8be28b", cyan: "#8fe6f2" }[pick(l, q => val(q, "highlight"))] }; };
    const bits = [], plain = look(null);
    for (const r of all(p, "r")) {
      if (r.closest("p") !== p && r.parentElement.closest?.("*|txbxContent")) continue;
      const s = look(kid(r, "rPr"));
      for (const e of r.children) {
        if (e.localName === "t") for (const w of (s.caps ? e.textContent.toUpperCase() : e.textContent).split(/(?<=\s)/)) bits.push({ ...s, text: w });
        else if (e.localName === "tab") bits.push({ ...s, text: "      " });
        else if (e.localName === "br" || e.localName === "cr") bits.push({ ...s, text: "", turn: true });
        else for (const im of [...all(e, "blip"), ...all(e, "imagedata")]) { const pic = images.get(im), ex = all(e, "extent")[0]; if (pic) { let w = ex ? +at(ex, "cx") / 635 * k : pic.width * 15 * k; w = Math.min(w, width); bits.push({ ...s, pic, w, px: w * pic.height / pic.width / 1.2, text: "" }); } }
      }
    }
    y += n(g("spacing", "before", 0));
    const back = hex(g("shd", "fill", null)), rows = []; let row = [], used = 0, room = width - start - end - (mark ? 0 : more - hang);
    for (const b of bits) {
      if (!b.pic) { x.font = b.font; b.w = x.measureText(b.text).width; }
      const bare = b.pic ? b.w : x.measureText(b.text.trimEnd()).width;
      if (row.length && used + bare > room + .5) { rows.push(row); row = []; used = 0; room = width - start - end; }
      row.push(b); used += b.w;
      if (b.turn) { rows.push(row); row = []; used = 0; room = width - start - end; }
    }
    rows.push(row);
    rows.forEach((r, i) => {
      const px = Math.max(...(r.length ? r : [plain]).map(b => b.px)), tall = px * 1.22 * (r.some(b => b.pic) ? 1 : line), base = y + tall - px * .3, total = r.reduce((a, b) => a + b.w, 0);
      if (show && y < TALL) {
        if (back) { x.fillStyle = back; x.fillRect(left + start, y, width - start - end, tall + .5); }
        let q = left + start + (i || mark ? 0 : more - hang);
        if (align === "center") q = left + start + (width - start - end - total) / 2; else if (align === "right" || align === "end") q = left + width - end - total;
        if (mark && !i) { x.font = plain.font; x.fillStyle = plain.color; x.fillText(mark.text, q - (hang || 14), base); }
        for (const b of r) {
          if (b.pic) { x.drawImage(b.pic, q, y, b.w, b.px * 1.2); q += b.w; continue; }
          if (b.back) { x.fillStyle = b.back; x.fillRect(q, base - b.px * .9, b.w, b.px * 1.15); }
          x.font = b.font; x.fillStyle = b.color; x.fillText(b.text, q, base);
          if (b.under) x.fillRect(q, base + 1, b.w, Math.max(.6, b.px / 16));
          q += b.w;
        }
      }
      y += tall;
    });
    return y + n(g("spacing", "after", 0));
  }
  function tableOf(t, left, width, y, show, limit) {
    let cols = all(kid(t, "tblGrid"), "gridCol").map(g => n(at(g, "w"))); const sum = cols.reduce((a, b) => a + b, 0);
    if (!sum) cols = cols.map(() => width / cols.length); else if (sum > width * 1.05) cols = cols.map(w => w * width / sum);
    const style = chain(val(t, "tblPr", "tblStyle")), lines = kid(t, "tblPr", "tblBorders") || style.some(s => kid(s, "tblPr", "tblBorders") || all(s, "tcBorders").length), pad = 108 * k;
    const lead = pick(style, s => hex(at(kid([...all(s, "tblStylePr")].find(q => at(q, "type") === "firstRow"), "tcPr", "shd"), "fill")));
    for (const [i, r] of [...t.children].filter(e => e.localName === "tr").entries()) {
      if (y > limit) break;
      let c = 0, q = left;
      const cells = [...r.children].filter(e => e.localName === "tc").map(e => { const span = +val(e, "tcPr", "gridSpan") || 1, w = cols.slice(c, c + span).reduce((a, b) => a + b, 0) || width / 3, o = { e, w, q }; c += span; q += w; return o; });
      const tall = Math.max(8, n(val(r, "trPr", "trHeight")), ...cells.map(o => flow([...o.e.children], 0, o.w - 2 * pad, 0, false, TALL)));
      if (show) for (const o of cells) {
        const back = hex(at(kid(o.e, "tcPr", "shd"), "fill")) ?? (i ? null : lead);
        if (back) { x.fillStyle = back; x.fillRect(o.q, y, o.w, tall); }
        if (lines || kid(o.e, "tcPr", "tcBorders")) { x.strokeStyle = "#a9b3bc"; x.lineWidth = .7; x.strokeRect(o.q, y, o.w, tall); }
        flow([...o.e.children], o.q + pad, o.w - 2 * pad, y, true, limit);
      }
      y += tall;
    }
    return y;
  }
  const left = n(at(edge, "left") ?? 1440), width = WIDE - left - n(at(edge, "right") ?? 1440);
  await load(body, links);
  let top = n(at(edge, "top") ?? 1440);
  const wanted = all(section, "headerReference"), use = (kid(section, "titlePg") && wanted.find(r => at(r, "type") === "first")) ?? wanted.find(r => at(r, "type") === "default");
  if (use && links.get(at(use, "id"))) { const name = inWord(links.get(at(use, "id"))), h = await text(name); if (h) { await load(h, await linksOf(name)); top = Math.max(top, flow([...h.documentElement.children], left, width, n(at(edge, "header") ?? 708), true)); } }
  for (const q of Object.keys(counts)) delete counts[q];
  flow([...body.children], left, width, top, true);
  for (const im of images.values()) im.close();
  return c;
}

// ---- Excel
const number = s => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
/// A number the way its cell shows it.
function shown(v, id, code, lang) {
  const n = +v;
  if (!Number.isFinite(n)) return v;
  const own = { 9: "0%", 10: "0.00%", 3: "#,##0", 4: "#,##0.00", 1: "0", 2: "0.00", 14: "d/m/y", 15: "d/m/y", 16: "d/m", 17: "m/y", 20: "h:m", 21: "h:m:s", 22: "d/m/y h:m", 49: "@" }[id] ?? code;
  if (!own || /^general$/i.test(own) || own === "@") return String(+n.toPrecision(10)).replace(".", 1.5.toLocaleString(lang)[1]);
  const half = (n < 0 && own.split(";")[1]) || own.split(";")[0], words = half.replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"').replace(/\[[^\]]*\]|[_*]./g, ""), bare = words.replace(/"[^"]*"|\\./g, "");
  if (/[dmyhs]/i.test(bare)) {
    const d = new Date(Math.round((n - 25569) * 864e5)), o = { timeZone: "UTC" };
    if (/y/i.test(bare)) o.year = /yyy/i.test(bare) ? "numeric" : "2-digit";
    if (/d/i.test(bare)) o.day = "2-digit";
    if (/[dy]/i.test(bare) && /m/i.test(bare) || /mmm/i.test(bare)) o.month = /mmmm/i.test(bare) ? "long" : /mmm/i.test(bare) ? "short" : "2-digit";
    if (/h/i.test(bare)) { o.hour = "2-digit"; o.minute = "2-digit"; }
    return new Intl.DateTimeFormat(lang, o).format(d);
  }
  const digits = /\.([0#?]+)/.exec(bare)?.[1].length ?? 0, part = /[#0?][#0?,. ]*/.exec(bare);
  if (!part) return words.replace(/"|\\/g, "");
  const text = (Math.abs(n) * (bare.includes("%") ? 100 : 1)).toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: /[#0],[#0]/.test(bare) });
  const minus = n < 0 && !own.includes(";") ? "-" : "";
  return minus + words.replace(/"([^"]*)"|\\(.)|([#0?][#0?,.]*)/g, (_, a, b, num) => num ? "\u0001" : a ?? b).replace("\u0001", text).replaceAll("\u0001", "");
}
async function table(parts, lang) {
  const text = async name => parts[name] ? parse(await parts[name].text()) : null;
  const [book, rels, strings, styles] = await Promise.all(["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml", "xl/styles.xml"].map(text));
  const sheet = all(book, "sheet").find(s => !/hidden/i.test(at(s, "state") ?? "")) ?? all(book, "sheet")[0], to = at(all(rels, "Relationship").find(r => at(r, "Id") === [...sheet.attributes].find(a => a.localName === "id" && a.name !== "sheetId")?.value), "Target");
  const doc = await text(to?.startsWith("/") ? to.slice(1) : `xl/${to}`);
  if (!doc) return null;
  const theme = all(Object.keys(parts).find(n => /^xl\/theme\/.*\.xml$/.test(n)) ? await text(Object.keys(parts).find(n => /^xl\/theme\/.*\.xml$/.test(n))) : null, "clrScheme")[0], colors = [...theme?.children ?? []].map(e => at(e.firstElementChild, "lastClr") ?? at(e.firstElementChild, "val"));
  // the file counts white and black the other way round
  const themed = i => colors[[1, 0, 3, 2][i] ?? i];
  const color = el => { if (!el) return null; const c = hex(at(el, "rgb")) ?? (at(el, "theme") != null ? hex(themed(+at(el, "theme"))) : null), t = +at(el, "tint") || 0; if (!c || !t) return c; return "#" + [1, 3, 5].map(i => { const v = parseInt(c.slice(i, i + 2), 16); return Math.round(t < 0 ? v * (1 + t) : v + (255 - v) * t).toString(16).padStart(2, "0"); }).join(""); };
  const top = styles?.documentElement, fonts = [...kid(top, "fonts")?.children ?? []], fills = [...kid(top, "fills")?.children ?? []], codes = new Map(all(kid(top, "numFmts"), "numFmt").map(f => [at(f, "numFmtId"), at(f, "formatCode")]));
  const looks = [...kid(top, "cellXfs")?.children ?? []].map(f => { const font = fonts[+at(f, "fontId")], fill = kid(fills[+at(f, "fillId")], "patternFill"); return { bold: !!onOff(kid(font, "b")), italic: !!onOff(kid(font, "i")), size: +val(font, "sz") || 11, color: color(kid(font, "color")), back: at(fill, "patternType") === "solid" ? color(kid(fill, "fgColor")) : null, side: at(kid(f, "alignment"), "horizontal"), id: at(f, "numFmtId"), code: codes.get(at(f, "numFmtId")) }; });
  const texts = strings ? [...strings.documentElement.children] : [], widths = [], talls = [], rows = [], normal = +at(all(doc, "sheetFormatPr")[0], "defaultColWidth") || 9;
  for (let i = 0; i < 14; i++) widths[i] = normal * 7 + 5;
  for (const col of all(kid(doc.documentElement, "cols"), "col")) for (let i = +at(col, "min"); i <= Math.min(14, +at(col, "max")); i++) widths[i - 1] = onOff({ getAttribute: () => at(col, "hidden") ?? "0", attributes: [] }) ? 0 : (+at(col, "width") || normal) * 7 + 5;
  for (const r of kid(doc.documentElement, "sheetData")?.children ?? []) {
    const n = +at(r, "r") - 1; if (n > 29) break;
    if (at(r, "ht")) talls[n] = +at(r, "ht") * 4 / 3;
    if (at(r, "hidden") === "1") talls[n] = 0;
    rows[n] = [];
    for (const c of r.children) {
      const i = number(/^[A-Z]+/.exec(at(c, "r") ?? "A")[0]) - 1; if (i > 13) break;
      const look = looks[+at(c, "s") || 0] ?? {}, t = at(c, "t"), v = kid(c, "v")?.textContent;
      const said = t === "s" ? all(texts[+v], "t").map(e => e.textContent).join("") : t === "inlineStr" ? all(c, "t").map(e => e.textContent).join("") : t === "b" ? (v === "1" ? "TRUE" : "FALSE") : v == null ? "" : t === "str" || t === "e" ? v : shown(v, look.id, look.code, lang);
      rows[n][i] = { ...look, text: said, right: look.side ? look.side === "right" : v != null && (!t || t === "n"), center: look.side === "center" || t === "b" };
    }
  }
  const spans = all(doc, "mergeCell").map(m => /^([A-Z]+)(\d+):([A-Z]+)/.exec(at(m, "ref"))).filter(Boolean);
  for (const m of spans) { const cell = rows[m[2] - 1]?.[number(m[1]) - 1]; if (cell) cell.span = number(m[3]) - number(m[1]) + 1; }
  return grid(rows, widths, talls, at(all(doc, "sheetView")[0], "showGridLines") !== "0");
}
function grid(rows, widths, talls, lines = true) {
  const { c, x } = sheetOfPaper(), k = .8;
  const many = Math.max(...Array.from(rows, r => r?.length ?? 0), 0);
  // without widths of its own each column takes what its longest word needs
  if (!widths.length) { x.font = `13px ${FONT}`; for (let i = 0; i < Math.max(many, 8); i++) widths[i] = Math.min(240, Math.max(76, ...rows.map(r => r[i] ? x.measureText(r[i].text).width * 1.12 + 18 : 0))); }
  const left = i => widths.slice(0, i).reduce((a, b) => a + b, 0) * k;
  let y = 0;
  for (let n = 0; y < TALL; n++) {
    const tall = (talls[n] ?? 20) * k * 1.1;
    if (tall) {
      if (lines) { x.fillStyle = "#e3e7ea"; x.fillRect(0, y + tall - 1, WIDE, 1); for (let i = 1, q = 0; i <= widths.length && q < WIDE; i++) { q = left(i); x.fillRect(q - 1, y, 1, tall); } }
      const row = rows[n] ?? [];
      const box = (cell, i) => [left(i), left(i + (cell.span ?? 1)) - left(i)];
      row.forEach((cell, i) => { if (cell.back) { const [q, w] = box(cell, i); x.fillStyle = cell.back; x.fillRect(q, y, w, tall); } });
      row.forEach((cell, i) => {
        if (!cell.text) return;
        const [q, w] = box(cell, i), px = (cell.size ?? 11) * 4 / 3 * k;
        x.save(); x.beginPath();
        // words go on over empty cells beside them, numbers don't
        let to = q + w; if (!cell.right && !cell.center) for (let j = i + (cell.span ?? 1); j < 14 && !row[j]?.text; j++) to = left(j + 1);
        x.rect(q, y, Math.max(0, (to || WIDE) - q - 2), tall); x.clip();
        const write = size => { x.font = `${cell.italic ? "italic " : ""}${cell.bold ? 700 : 400} ${size}px ${FONT}`; return x.measureText(cell.text).width; };
        x.fillStyle = cell.color ?? "#1b2733";
        // a number is never cut: half of it would be another number
        let wide = write(px); if (cell.right && wide > w - 7) wide = write(px * Math.max(.5, (w - 7) / wide));
        x.fillText(cell.text, cell.center ? q + (w - wide) / 2 : cell.right ? q + w - wide - 5 : q + 5, y + tall - Math.max(2, Math.min(tall * .28, (tall - px * .72) / 2)));
        x.restore();
      });
    }
    y += tall;
    if (n > 200) break;
  }
  return c;
}

// ---- PowerPoint files that carry no picture of themselves
async function slide(parts) {
  const text = async name => parts[name] ? parse(await parts[name].text()) : null;
  const links = async name => new Map(all(await text(name.replace(/([^/]+)$/, "_rels/$1.rels")), "Relationship").map(r => [at(r, "Id"), { to: new URL(at(r, "Target"), `http://x/${name}`).pathname.slice(1), type: at(r, "Type") }]));
  const show = await text("ppt/presentation.xml"), rels = await links("ppt/presentation.xml"), first = all(show, "sldId")[0], name = rels.get([...first?.attributes ?? []].find(a => a.name.includes(":"))?.value)?.to;
  const size = all(show, "sldSz")[0], wide = +at(size, "cx") || 12192000, k = WIDE / wide, { c, x } = sheetOfPaper(WIDE, Math.min(TALL, Math.round((+at(size, "cy") || 6858000) * k)));
  if (!name) return c;
  const layers = [];
  for (let n = name; n && layers.length < 3;) { const r = await links(n); layers.push({ doc: await text(n), rels: r }); n = [...r.values()].find(v => new RegExp(layers.length === 1 ? "slideLayout$" : "slideMaster$").test(v.type))?.to; }
  const themeName = Object.keys(parts).find(n => /^ppt\/theme\/theme1\.xml$/.test(n)), scheme = new Map([...all(themeName ? await text(themeName) : null, "clrScheme")[0]?.children ?? []].map(e => [e.localName, at(e.firstElementChild, "lastClr") ?? at(e.firstElementChild, "val")]));
  const color = el => { const f = kid(el, "solidFill"); return f ? hex(at(kid(f, "srgbClr"), "val")) ?? hex(scheme.get({ bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" }[val(f, "schemeClr")] ?? val(f, "schemeClr"))) : null; };
  const back = layers.map(l => color(all(l.doc, "bgPr")[0])).find(Boolean); if (back) { x.fillStyle = back; x.fillRect(0, 0, c.width, c.height); }
  const place = s => all(s, "ph")[0], holder = s => { const p = place(s); return p && layers.slice(1).map(l => all(l.doc, "sp").find(o => { const q = place(o); return q && (at(p, "idx") ? at(q, "idx") === at(p, "idx") : (at(q, "type") ?? "body").replace("ctrTitle", "title") === (at(p, "type") ?? "body").replace("ctrTitle", "title")); })).filter(Boolean); };
  const box = f => { const o = kid(f, "off"), e = kid(f, "ext"); return o && e && [at(o, "x"), at(o, "y"), at(e, "cx"), at(e, "cy")].map(v => v * k); };
  for (const [n, l] of [...layers.entries()].reverse()) for (const s of all(l.doc, "spTree")[0]?.children ?? []) {
    if (n && place(s)) continue;
    const held = holder(s) ?? [], b = [s, ...held].map(o => box(kid(o, "spPr", "xfrm"))).find(Boolean);
    if (!b) continue;
    if (s.localName === "pic") { const p = parts[l.rels.get(at(all(s, "blip")[0], "embed"))?.to], im = p && await createImageBitmap(new Blob([await p.bytes()])).catch(() => null); if (im) x.drawImage(im, ...b); continue; }
    const fill = color(kid(s, "spPr")); if (fill) { x.fillStyle = fill; x.fillRect(...b); }
    const title = /title/i.test(at(place(s), "type") ?? ""), dark = back && parseInt(back.slice(1, 3), 16) + parseInt(back.slice(3, 5), 16) < 200, body = kid(s, "txBody"), rows = [];
    for (const p of all(body, "p")) {
      const r = all(p, "rPr")[0], from = [r, ...held.flatMap(o => [all(o, "defRPr")[0]])], px = (+from.map(o => at(o, "sz")).find(Boolean) || (title ? 4000 : 1800)) * 127 * k, said = all(p, "t").map(t => t.textContent).join("");
      x.font = `${at(r, "b") === "1" ? 700 : 400} ${px}px ${FONT}`;
      for (const w of said ? wrap(x, said, b[2] - 10) : [""]) rows.push({ text: w, px, font: x.font, color: color(r) ?? (dark || fill && !title && parseInt(fill.slice(1, 3), 16) < 90 ? "#fff" : "#1b2733"), side: at(kid(p, "pPr"), "algn") ?? held.map(o => at(all(o, "lvl1pPr")[0], "algn")).find(Boolean) });
    }
    const tall = rows.reduce((a, r) => a + r.px * 1.2, 0), anchor = [s, ...held].map(o => at(kid(o, "txBody", "bodyPr"), "anchor")).find(Boolean);
    let y = b[1] + (anchor === "ctr" ? (b[3] - tall) / 2 : anchor === "b" ? b[3] - tall - 4 : 4);
    for (const r of rows) { x.font = r.font; x.fillStyle = r.color; const w = x.measureText(r.text).width; x.fillText(r.text, r.side === "ctr" ? b[0] + (b[2] - w) / 2 : r.side === "r" ? b[0] + b[2] - w - 5 : b[0] + 5, y + r.px * .95); y += r.px * 1.2; }
  }
  return c;
}

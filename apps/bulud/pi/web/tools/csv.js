// Tables with commas, semicolons or tabs. It opens for reading. Rows that nobody changes stay in the file letter for letter.
const TALL = 34, SIDE = 58, SPARE = 30;
const letters = n => { let s = ""; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const numeric = v => /^\s*[-+]?[€$£]?\s*\d[\d.,'\s]*\s*[€$£%]?\s*$/.test(v) && !/^0\d/.test(v.trim());
/// What a cell counts as, with a comma or a point before the decimals.
export function amount(v) {
  let s = v.replace(/[^\d.,eE+-]/g, "");
  const comma = s.lastIndexOf(","), point = s.lastIndexOf(".");
  if (comma > point) s = s.split(",").length > 2 || (point < 0 && /,\d{3}$/.test(s) && !/^-?0,/.test(s)) ? s.replaceAll(",", "") : s.replaceAll(".", "").replace(",", ".");
  else s = s.split(".").length > 2 ? s.replaceAll(".", "") : s.replaceAll(",", "");
  return parseFloat(s);
}
/// The sign between the cells: the one that cuts the first lines into the same number of pieces.
export function between(text) {
  const said = /^sep=(.)\r?\n/i.exec(text); if (said) return said[1];
  let best = ",", most = 0;
  for (const by of [",", ";", "\t", "|"]) { const many = read(text.slice(0, 20000), by, 20).slice(0, -1 || undefined).map(r => r.v.length), first = many[0] ?? 1, same = many.filter(n => n === first).length / (many.length || 1), worth = first > 1 ? same * 100 + Math.min(first, 50) : 0; if (worth > most) { most = worth; best = by; } }
  return best;
}
/// Each row: v, the cells; raw, how it stands in the file; end, its line break.
export function read(text, by, most = Infinity) {
  const rows = [], n = text.length, code = by.charCodeAt(0);
  const stop = i => { for (; i < n; i++) { const c = text.charCodeAt(i); if (c === code || c === 10 || c === 13) break; } return i; };
  for (let i = 0; i < n && rows.length < most;) {
    const from = i, v = [];
    for (;;) {
      let cell = "";
      if (text[i] === '"') { for (i++; ;) { const q = text.indexOf('"', i); if (q < 0) { cell += text.slice(i); i = n; break; } if (text[q + 1] === '"') { cell += text.slice(i, q + 1); i = q + 2; } else { cell += text.slice(i, q); i = q + 1; break; } } }
      const e = stop(i); cell += text.slice(i, e); i = e;
      v.push(cell);
      if (text[i] !== by) break;
      i++;
    }
    const to = i; if (text[i] === "\r") i++; if (text[i] === "\n") i++;
    rows.push({ v, raw: text.slice(from, to), end: text.slice(to, i) });
  }
  return rows;
}
export function written(rows, by, all) {
  const one = s => all || s.includes(by) || /["\r\n]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  return rows.map(r => (r.raw ?? r.v.map(one).join(by)) + r.end).join("");
}

export async function open(kit, item, box, o) {
  const { h, t, fill, icon, button, round, clamp, menu } = kit;
  const src = kit.textOf(await o.bytes()), by = between(src.text), lead = /^sep=.\r?\n/i.exec(src.text)?.[0] ?? "";
  let rows = read(src.text.slice(lead.length), by), kept = rows, sent = rows;
  const line = rows.find(r => r.end)?.end ?? "\n", quotes = rows.length > 0 && rows.slice(0, 20).every(r => r.raw.startsWith('"') && r.raw.endsWith('"') && r.raw.split(by).every(c => c.startsWith('"') || r.v.length < r.raw.split(by).length));
  let editing = false, head = rows.length > 1 && !rows[0].v.some(numeric) && new Set(rows[0].v).size === rows[0].v.length, order = [], sorted = null, find = "", many = 1, widths = [], left = [0], right = [], at = { r: 0, c: 0 }, to = at, typing = null;
  const done = [], undone = [];

  const inner = h("div.inner"), names = h("div.names"), body = h("div.body"), input = h("textarea.cell-input", { rows: 1, hidden: true, spellcheck: "false", "aria-label": t("sheet.cell") });
  const hold = h("div.table-hold", { tabindex: "0", role: "grid", "aria-label": item.name }, inner), where = h("b.cell-name"), long = h("textarea.formula", { rows: 1, spellcheck: "false", "aria-label": t("csv.content") });
  const seek = h("input", { type: "search", placeholder: t("csv.find"), "aria-label": t("csv.find"), oninput() { find = seek.value.trim().toLowerCase(); end(); arrange(); hold.scrollTop = 0; at = to = { r: 0, c: at.c }; show(); paint(); } });
  const count = h("small.dim.count", { "aria-live": "polite" }), heading = h("button.chip", { type: "button", onclick() { end(); head = !head; arrange(); at = to = { r: 0, c: 0 }; show(); paint(); } }, t("csv.head"));
  const first = () => head ? 1 : 0, row = r => r < 0 ? 0 : order[r] ?? rows.length + r - order.length, cell = (r, c) => rows[row(r)]?.v[c] ?? "";
  const spare = () => editing && !find ? SPARE : 0, wide = () => many + (editing ? 3 : 0), low = () => head ? -1 : 0;

  function arrange() {
    const list = []; for (let n = first(); n < rows.length; n++) if (!find || rows[n].v.some(v => v.toLowerCase().includes(find))) list.push(n);
    if (sorted && sorted.c < many) {
      const { c, down } = sorted, words = new Intl.Collator(kit.lang, { numeric: true, sensitivity: "base" }), number = right[c], value = new Map(list.map(n => { const v = rows[n].v[c] ?? ""; return [n, number ? amount(v) : v]; }));
      // empty ones are always last
      const none = v => v === "" || v !== v;
      list.sort((a, b) => { const x = value.get(a), y = value.get(b); if (none(x) || none(y)) return none(x) - none(y) || a - b; return (number ? x - y : words.compare(x, y)) * (down ? -1 : 1) || a - b; });
    }
    order = list;
    size();
  }
  function measure() {
    const cv = h("canvas").getContext("2d"), own = widths.own ?? {}, some = rows.slice(0, 300); cv.font = "500 14.5px Geist, system-ui";
    widths = []; right = [];
    for (let c = 0; c < many; c++) { let w = 0, full = 0, figures = 0; some.forEach((r, n) => { const v = r.v[c] ?? ""; if (!v) return; w = Math.max(w, cv.measureText(v.slice(0, 60)).width + (n || !head ? 0 : 20)); if (n >= first()) { full++; if (numeric(v)) figures++; } }); right[c] = full > 0 && figures / full > .9; widths[c] = own[c] ?? clamp(Math.ceil(w) + 27, 78, innerWidth < 760 ? 220 : 340); }
    widths.own = own;
  }
  const size = () => { left = [0]; for (let c = 0; c < wide(); c++) left.push(left[c] + (widths[c] ?? 110)); inner.style.width = SIDE + left.at(-1) + "px"; inner.style.height = (order.length + spare() + (head ? 1 : 1)) * TALL + "px"; heading.setAttribute("aria-pressed", head); count.textContent = find ? t("csv.found", { n: kit.num(order.length), all: kit.num(rows.length - first()) }) : t("csv.size", { rows: kit.num(Math.max(0, rows.length - first())), columns: kit.num(many) }); };
  const all = () => { many = 1; for (const r of rows) if (r.v.length > many) many = r.v.length; measure(); arrange(); };
  const range = () => ({ r1: Math.min(at.r, to.r), r2: Math.max(at.r, to.r), c1: Math.min(at.c, to.c), c2: Math.max(at.c, to.c) });
  const lit = v => { const k = find ? v.toLowerCase().indexOf(find) : -1; return k < 0 ? v.slice(0, 400) : [v.slice(Math.max(0, k - 200), k), h("mark", null, v.slice(k, k + find.length)), v.slice(k + find.length, k + 300)]; };
  let asked;
  const paint = () => { cancelAnimationFrame(asked); asked = requestAnimationFrame(draw); };
  function draw() {
    const top = hold.scrollTop, x = hold.scrollLeft, w = hold.clientWidth, r1 = Math.max(0, Math.floor(top / TALL) - 4), r2 = Math.min(order.length + spare(), Math.ceil((top + hold.clientHeight) / TALL) + 4);
    let c1 = 0; while (c1 < wide() - 1 && left[c1 + 1] < x) c1++; let c2 = c1; while (c2 < wide() && left[c2] < x + w) c2++;
    const f = range(), on = (r, c) => r >= f.r1 && r <= f.r2 && c >= f.c1 && c <= f.c2;
    const look = (r, c) => `c ${right[c] && r >= 0 ? "right " : ""}${on(r, c) ? "in " : ""}${r === at.r && c === at.c ? "at" : ""}`;
    const place = c => ({ left: SIDE + left[c] + "px", width: left[c + 1] - left[c] + "px" });
    fill(names, h("span.nr", null), Array.from({ length: c2 - c1 }, (_, k) => { const c = c1 + k, s = sorted?.c === c; return h("span", { "data-r": -1, "data-c": c, style: place(c), class: look(-1, c), role: "columnheader", "aria-sort": s ? (sorted.down ? "descending" : "ascending") : null, title: head ? rows[0]?.v[c] : null }, h("b.one", null, head ? rows[0]?.v[c] ?? "" : letters(c)), s && icon(sorted.down ? "down" : "up", 15, 2.2), h("i.pull", { "data-pull": c })); }));
    fill(body, Array.from({ length: Math.max(0, r2 - r1) }, (_, k) => { const r = r1 + k, n = row(r); return h("div", { role: "row", style: { top: r * TALL + "px" }, class: r >= order.length ? "line spare" : "line" }, h("span.nr", { "data-r": r, "data-c": "all" }, r < order.length || editing ? String(n + 1 - first()) : ""), Array.from({ length: c2 - c1 }, (_, j) => { const c = c1 + j; return h("span", { "data-r": r, "data-c": c, style: place(c), class: look(r, c), role: "gridcell" }, lit(cell(r, c).replace(/\r?\n/g, " ↵ "))); })); }));
    if (typing) Object.assign(input.style, { left: SIDE + left[typing.c] + "px", top: (typing.r + 1) * TALL + "px", minWidth: left[typing.c + 1] - left[typing.c] + "px" });
  }
  function show() {
    const f = range(), one = f.r1 === f.r2 && f.c1 === f.c2;
    where.textContent = one ? (at.r < 0 ? t("csv.title") : `${head ? rows[0]?.v[at.c] || letters(at.c) : letters(at.c)}, ${row(at.r) + 1 - first()}`) : t("csv.cells", { n: kit.num((f.r2 - f.r1 + 1) * (f.c2 - f.c1 + 1)) });
    long.readOnly = !editing;
    if (document.activeElement !== long) { long.value = cell(at.r, at.c); long.rows = 1; }
    if (!one) { let sum = 0, n = 0; for (let r = Math.max(0, f.r1); r <= Math.min(f.r2, order.length - 1); r++) for (let c = f.c1; c <= f.c2; c++) { const v = cell(r, c); if (numeric(v)) { sum += amount(v); n++; } } if (n > 1) return count.textContent = t("sheet.sum", { sum: kit.num(sum, 2), n: kit.num(n) }); }
    size();
  }
  function move(r, c, more) {
    r = clamp(r, low(), Math.max(0, order.length + spare() - 1)); c = clamp(c, 0, wide() - 1);
    to = { r, c }; if (!more) at = to;
    const x = left[c], w = hold.clientWidth - SIDE, y = Math.max(0, r) * TALL, tall = hold.clientHeight - TALL;
    if (x < hold.scrollLeft) hold.scrollLeft = x; else if (left[c + 1] > hold.scrollLeft + w) hold.scrollLeft = Math.min(x, left[c + 1] - w);
    if (r >= 0) { if (y < hold.scrollTop) hold.scrollTop = y; else if (y + TALL > hold.scrollTop + tall) hold.scrollTop = y + TALL - tall; }
    show(); paint();
  }

  // ---- changing. Every change puts some rows in the place of others, so taking it back is the same the other way round
  function swap(from, out, put, keep) {
    const next = rows.slice(0, from); for (const r of put) next.push(r); for (let n = from + out.length; n < rows.length; n++) next.push(rows[n]);
    // the line before a new one needs an end
    for (let n = Math.max(0, from - 1); n < Math.min(next.length - 1, from + put.length); n++) if (!next[n].end) next[n] = { ...next[n], end: line };
    const was = many, same = out.length === put.length && keep; rows = next;
    if (same && !rows.slice(from, from + put.length).some(r => r.v.length > was)) { size(); } else all();
    o.changed(); bar(); show(); paint();
  }
  function change(from, out, put, keep) { const before = rows; swap(from, out, put, keep); done.push([before, rows]); if (done.length > 200) done.shift(); undone.length = 0; bar(); }
  function back(a, b, n) { end(); const k = a.pop(); if (!k) return; b.push(k); rows = k[n]; o.changed(); all(); bar(); move(at.r, at.c); }
  function put(list) {
    if (!editing || !list.length) return;
    const by = new Map(), width = Math.max(many, ...list.map(x => x[1] + 1)); let a = Infinity, b = -1;
    for (const [r, c, v] of list) { const n = row(r); a = Math.min(a, n); b = Math.max(b, n); (by.get(n) ?? by.set(n, []).get(n)).push([c, v]); }
    a = Math.min(a, rows.length);
    const fresh = []; for (let n = a; n <= b; n++) { const old = rows[n], cells = by.get(n); if (old && !cells) { fresh.push(old); continue; } const v = old ? [...old.v] : Array(Math.min(width, many)).fill(""); for (const [c, x] of cells ?? []) { while (v.length <= c) v.push(""); v[c] = x; } fresh.push(old && v.length === old.v.length && v.every((x, k) => x === old.v[k]) ? old : { v, raw: null, end: old?.end ?? line }); }
    if (fresh.every((r, k) => r === rows[a + k])) return;
    // a new column needs a place in every row
    if (width > many) { const next = rows.slice(); fresh.forEach((r, k) => { next[a + k] = r; }); return change(0, rows, next.map(r => r.v.length < width ? { v: [...r.v, ...Array(width - r.v.length).fill("")], raw: null, end: r.end || line } : r)); }
    change(a, rows.slice(a, b + 1), fresh, !sorted && !find);
  }
  const addRow = below => { end(); const n = order.length ? row(clamp(at.r, 0, order.length - 1)) + below : rows.length; change(n, [], [{ v: Array(many).fill(""), raw: null, end: line }]); const r = order.indexOf(n); if (r >= 0) move(r, 0); hold.focus({ preventScroll: true }); };
  const addColumn = c => { end(); c = Math.min(c, many); widths.own = {}; change(0, rows, rows.map(r => { const v = [...r.v]; while (v.length < c) v.push(""); v.splice(c, 0, ""); return { v, raw: null, end: r.end }; })); move(low(), c); hold.focus({ preventScroll: true }); };
  const dropRows = () => { end(); const f = range(), out = new Set(); for (let r = Math.max(0, f.r1); r <= Math.min(f.r2, order.length - 1); r++) out.add(row(r)); if (out.size) { change(0, rows, rows.filter((_, n) => !out.has(n))); move(Math.max(0, f.r1), at.c); } };
  const dropColumns = () => { end(); const { c1, c2 } = range(); widths.own = {}; if (sorted) sorted = null; change(0, rows, rows.map(r => r.v.length <= c1 ? r : { v: r.v.filter((_, c) => c < c1 || c > c2), raw: null, end: r.end })); move(at.r, c1); };
  const sort = (c, down) => { end(); sorted = down == null ? null : { c, down }; arrange(); show(); paint(); };

  function type(text) { if (!editing) return; end(); typing = { ...at }; input.hidden = false; input.value = text ?? cell(at.r, at.c); inner.classList.toggle("top", at.r < 0); draw(); input.focus(); input.select(); if (text != null) input.setSelectionRange(text.length, text.length); grow(); }
  const grow = () => { input.style.width = "0"; input.style.height = "0"; input.style.width = Math.min(input.scrollWidth + 16, 480, hold.clientWidth - SIDE) + "px"; input.style.height = Math.min(220, Math.max(TALL, input.scrollHeight)) + "px"; };
  function end(keep = true) { if (!typing) return; const c = typing, v = input.value; typing = null; input.hidden = true; if (keep && v !== cell(c.r, c.c)) put([[c.r, c.c, v]]); else paint(); }
  input.oninput = () => { long.value = input.value; grow(); };
  input.onblur = () => end();
  input.onkeydown = e => {
    e.stopPropagation();
    if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); end(); o.save(); }
    else if (e.key === "Enter" && !e.altKey && !e.shiftKey) { e.preventDefault(); end(); hold.focus(); move(at.r + 1, at.c); }
    else if (e.key === "Enter" && e.altKey) { e.preventDefault(); input.setRangeText("\n", input.selectionStart, input.selectionEnd, "end"); grow(); }
    else if (e.key === "Tab") { e.preventDefault(); end(); hold.focus(); move(at.r, at.c + (e.shiftKey ? -1 : 1)); }
    else if (e.key === "Escape") { e.preventDefault(); end(false); hold.focus(); show(); }
  };
  long.onfocus = () => { long.rows = clamp(long.value.split("\n").length, 1, 8); };
  long.onblur = () => { long.rows = 1; if (editing && long.value !== cell(at.r, at.c)) put([[at.r, at.c, long.value]]); };
  long.onkeydown = e => { e.stopPropagation(); if (e.key === "Enter" && !e.altKey && !e.shiftKey) { e.preventDefault(); hold.focus(); move(at.r + 1, at.c); } else if (e.key === "Escape") { e.preventDefault(); long.value = cell(at.r, at.c); hold.focus(); } else if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); long.onblur(); if (editing) o.save(); } };
  hold.onkeydown = e => {
    if (e.target !== hold) return;
    const cmd = e.metaKey || e.ctrlKey, go = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key], base = e.shiftKey ? to : at, page = Math.max(1, Math.floor(hold.clientHeight / TALL) - 2);
    if (go) { e.preventDefault(); cmd ? move(go[0] ? (go[0] < 0 ? 0 : order.length - 1) : base.r, go[1] ? (go[1] < 0 ? 0 : many - 1) : base.c, e.shiftKey) : move(base.r + go[0], base.c + go[1], e.shiftKey); }
    else if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); move(base.r + (e.key === "PageDown" ? page : -page), base.c, e.shiftKey); }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); move(cmd ? (e.key === "Home" ? 0 : order.length - 1) : base.r, e.key === "Home" ? 0 : many - 1, e.shiftKey); }
    else if (e.key === "Tab") { e.preventDefault(); move(at.r, at.c + (e.shiftKey ? -1 : 1)); }
    else if (cmd && e.key === "a") { e.preventDefault(); at = { r: low(), c: 0 }; to = { r: order.length - 1, c: many - 1 }; show(); paint(); }
    else if (cmd && e.key === "f") { e.preventDefault(); seek.focus(); seek.select(); }
    else if (!editing) return;
    else if (cmd && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? back(undone, done, 1) : back(done, undone, 0); }
    else if (cmd && e.key === "y") { e.preventDefault(); back(undone, done, 1); }
    else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); type(); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); clear(); }
    else if (e.key.length === 1 && !cmd && !e.altKey) { e.preventDefault(); type(e.key); }
  };
  const clear = () => { const f = range(), list = []; for (let r = f.r1; r <= Math.min(f.r2, order.length - 1); r++) for (let c = f.c1; c <= Math.min(f.c2, many - 1); c++) if (cell(r, c) !== "") list.push([r, c, ""]); put(list); };
  seek.onkeydown = e => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); if (seek.value) { seek.value = ""; seek.oninput?.(); seek.dispatchEvent(new Event("input")); } hold.focus(); } else if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); hold.focus(); move(0, at.c); } };

  const spot = e => { const c = e.target.closest?.("[data-r]"); return c && { r: +c.dataset.r, c: c.dataset.c === "all" ? "all" : +c.dataset.c }; };
  let drag = null, pull = null;
  hold.onpointerdown = e => {
    if (e.button || e.target === input) return;
    if (e.target.dataset.pull) { const c = +e.target.dataset.pull; e.preventDefault(); e.stopPropagation(); pull = { c, x: e.clientX, w: left[c + 1] - left[c] }; hold.setPointerCapture(e.pointerId); return; }
    const s = spot(e); if (!s) return;
    if (e.pointerType === "touch") { drag = { ...s, touch: true, x: e.clientX, y: e.clientY }; return; }
    e.preventDefault(); end(); hold.focus({ preventScroll: true });
    if (s.c === "all") { at = { r: s.r, c: 0 }; to = { r: s.r, c: many - 1 }; if (e.shiftKey && drag?.r != null) at = { r: drag.r, c: 0 }; drag = { ...s }; show(); paint(); return; }
    drag = { ...s, x: e.clientX, y: e.clientY }; move(s.r, s.c, e.shiftKey);
  };
  hold.onpointermove = e => {
    if (pull) { (widths.own ??= {})[pull.c] = widths[pull.c] = clamp(pull.w + e.clientX - pull.x, 44, 900); size(); paint(); return; }
    if (!drag || drag.touch || !(e.buttons & 1)) return;
    const s = spot({ target: document.elementFromPoint(e.clientX, e.clientY) ?? hold }); if (!s || s.r < 0 && drag.r >= 0) return;
    const next = { r: s.r, c: drag.c === "all" || s.c === "all" ? many - 1 : s.c }; if (next.r !== to.r || next.c !== to.c) { to = next; drag.moved = true; show(); paint(); }
  };
  hold.onpointerup = e => {
    if (pull) { pull = null; return; }
    const d = drag; if (!d) return;
    if (d.touch) { drag = null; if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) return; const same = d.r === at.r && d.c === at.c; end(); if (d.c === "all") { at = { r: d.r, c: 0 }; to = { r: d.r, c: many - 1 }; show(); paint(); } else { move(d.r, d.c); if (same && editing) type(); else if (d.r < 0 && !editing) turnOrder(d.c); } return; }
    // a click on a name puts the rows in order. While editing, a name is a cell like the others
    if (d.r < 0 && !d.moved && !editing && d.c !== "all") turnOrder(d.c);
  };
  const turnOrder = c => sort(c, sorted?.c !== c ? false : sorted.down ? null : true);
  hold.ondblclick = e => { const s = spot(e); if (s && s.c !== "all" && !e.target.dataset.pull) { at = to = s; editing ? type() : 0; } };
  hold.onscroll = paint;
  hold.oncontextmenu = e => {
    if (e.target === input) return;
    e.preventDefault(); if (e.pointerType === "touch") return;
    const s = spot(e); if (!s) return;
    end(); const f = range(), c = s.c === "all" ? 0 : s.c; if (s.r < f.r1 || s.r > f.r2 || c < f.c1 || c > f.c2) { at = { r: s.r, c }; to = s.c === "all" ? { r: s.r, c: many - 1 } : at; show(); paint(); }
    const g = range(), more = g.r2 - g.r1 + 1, across = g.c2 - g.c1 + 1;
    menu([{ sign: "copy", label: t("csv.copy"), run: () => navigator.clipboard ? navigator.clipboard.writeText(said()) : (hold.focus(), document.execCommand("copy")) }, "-",
      { sign: "up", label: t("csv.up"), on: sorted?.c === c && !sorted.down, run: () => sort(c, false) }, { sign: "down", label: t("csv.down"), on: sorted?.c === c && sorted.down, run: () => sort(c, true) }, sorted && { label: t("csv.asFile"), run: () => sort(0, null) },
      ...(editing ? ["-", { sign: "plus", label: t("csv.above"), run: () => addRow(0) }, { sign: "plus", label: t("csv.below"), run: () => addRow(1) }, { sign: "plus", label: t("csv.before"), run: () => addColumn(g.c1) }, { sign: "plus", label: t("csv.after"), run: () => addColumn(g.c2 + 1) }, "-", g.r2 >= 0 && { sign: "trash", bad: true, label: t("csv.dropRows", { n: more }), run: dropRows }, many > across && { sign: "trash", bad: true, label: t("csv.dropColumns", { n: across }), run: dropColumns }] : [])], e);
  };
  const said = () => { const f = range(), out = []; for (let r = f.r1; r <= Math.min(f.r2, order.length - 1); r++) { const l = []; for (let c = f.c1; c <= f.c2; c++) { const v = cell(r, c); l.push(/[\t\n"]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v); } out.push(l.join("\t")); } return out.join("\n"); };
  hold.addEventListener("copy", e => { if (e.target === input) return; e.preventDefault(); e.clipboardData.setData("text/plain", said()); });
  hold.addEventListener("cut", e => { if (e.target === input || !editing) return; e.preventDefault(); e.clipboardData.setData("text/plain", said()); clear(); });
  hold.addEventListener("paste", e => {
    if (e.target === input || !editing) return;
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain"), block = read(text, "\t"), f = range();
    // one value goes into every chosen cell
    if (block.length === 1 && block[0].v.length === 1) { const list = []; for (let r = f.r1; r <= f.r2; r++) for (let c = f.c1; c <= f.c2; c++) list.push([r, c, block[0].v[0]]); return put(list); }
    put(block.flatMap((l, r) => l.v.map((v, c) => [f.r1 + r, f.c1 + c, v]))); at = { r: f.r1, c: f.c1 }; to = { r: f.r1 + block.length - 1, c: f.c1 + Math.max(...block.map(b => b.v.length)) - 1 }; show(); paint();
  });

  async function turn(on) { end(); editing = on; done.length = undone.length = 0; all(); bar(); move(Math.min(at.r, Math.max(0, order.length - 1)), Math.min(at.c, many - 1)); hold.focus({ preventScroll: true }); }
  async function cancel() { end(); if (o.dirty() && !await kit.sure(t("edit.lose"), t("edit.loseText"), t("edit.leave"), { sign: "warn" })) return; o.drop(); rows = kept; sorted = null; await turn(false); }
  let shown = null, before, after;
  function bar() {
    if (!o.change) return;
    if (shown === editing) { if (editing) { before.disabled = !done.length; after.disabled = !undone.length; } return; }
    shown = editing;
    if (!editing) return fill(o.tools, button(t("edit"), () => turn(true), { sign: "pen" }));
    const add = (label, run) => h("button.key.quiet.named", { type: "button", title: label, onclick: run }, icon("plus", 18), h("span", null, label));
    before = round("undo", t("undo"), () => back(done, undone, 0), { disabled: true }); after = round("redo", t("redo"), () => back(undone, done, 1), { disabled: true });
    fill(o.tools, before, after, add(t("csv.row"), () => addRow(1)), add(t("csv.column"), () => addColumn(range().c2 + 1)), round("x", t("cancel"), kit.tries(cancel)), button(t("save"), kit.tries(async () => { end(); if (!o.dirty() || await o.save()) await turn(false); }), { main: true }));
  }
  inner.append(names, body, input);
  fill(box, h("div.sheet-pane", null, h("div.formula-bar", null, where, long), hold, h("footer", null, h("label.seek", null, icon("search", 17), seek), heading, h("span.grow"), count)));
  const sizes = new ResizeObserver(paint); sizes.observe(hold);
  if (src.old && o.change) kit.tell(t("text.old"), { sign: "info" });
  // a new file is there to be filled
  if (o.change && !src.text.trim()) turn(true); else { all(); bar(); move(0, 0); hold.focus({ preventScroll: true }); }
  return {
    get keys() { return editing || typing || document.activeElement === hold && (at.r !== to.r || at.c !== to.c); },
    async finish() { end(); if (editing && o.dirty()) await o.save(); },
    async save() { end(); sent = rows; return new Blob([src.bom, lead, written(rows, by, quotes)], { type: "text/csv" }); },
    saved() { kept = sent; },
    close() { sizes.disconnect(); cancelAnimationFrame(asked); },
  };
}

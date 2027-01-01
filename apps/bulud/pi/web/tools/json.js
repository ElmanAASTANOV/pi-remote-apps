// JSON files as a tree, or as their text. A change touches only its own place in the text, so spaces, comments and long
// numbers of the rest stay as they are.
const TALL = 32, NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
class Wrong extends Error { constructor(at, word) { super(word); this.at = at; this.word = word; } }
/// Each node: kind, its place s to e in the text, and in an object its key with the place ks to ke. Some programs put JSON
/// into a text of another JSON. Such a node is a text with kids: `box` is what it holds, and their places are in `doc`.
export function read(text, host = null) {
  let i = 0, comments = false; const n = text.length, doc = { text, host };
  const skip = () => { for (;;) { const c = text.charCodeAt(i); if (c === 32 || c === 10 || c === 13 || c === 9) i++; else if (c === 47 && text[i + 1] === "/") { comments = true; while (i < n && text[i] !== "\n") i++; } else if (c === 47 && text[i + 1] === "*") { comments = true; const e = text.indexOf("*/", i + 2); if (e < 0) throw new Wrong(i, "end"); i = e + 2; } else return; } };
  const string = () => { const s = i++; for (; i < n; i++) { const c = text.charCodeAt(i); if (c === 34) { i++; try { return JSON.parse(text.slice(s, i)); } catch { throw new Wrong(s, "string"); } } if (c === 92) i++; else if (c < 32) throw new Wrong(i, "string"); } throw new Wrong(s, "string"); };
  const value = (up, deep) => {
    if (deep > 2000) throw new Wrong(i, "deep");
    const c = text[i], node = { kind: "", s: i, e: 0, up, doc };
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]"; node.kind = c === "{" ? "object" : "list"; node.kids = []; i++; skip();
      while (text[i] !== close) {
        let key, ks, ke;
        if (i >= n) throw new Wrong(node.s, "open");
        if (close === "}") { if (text[i] !== '"') throw new Wrong(i, "key"); ks = i; key = string(); ke = i; skip(); if (text[i] !== ":") throw new Wrong(i, "colon"); i++; skip(); }
        const kid = value(node, deep + 1); kid.n = node.kids.length; if (close === "}") { kid.key = key; kid.ks = ks; kid.ke = ke; }
        node.kids.push(kid); skip();
        if (text[i] === ",") { i++; skip(); } else if (text[i] !== close) throw new Wrong(i, i >= n ? "open" : "comma");
      }
      i++;
    } else if (c === '"') { node.kind = "text"; node.v = string(); if (deep < 2000 && /^\s*[{[][^]*[}\]]\s*$/.test(node.v)) try { const { root } = read(node.v, node); if (root.kids?.length) { node.box = root; node.kids = root.kids; for (const k of root.kids) k.up = node; } } catch (e) { if (!(e instanceof Wrong)) throw e; } }
    else {
      const m = /[^\s,\]}:/]*/y; m.lastIndex = i; const word = m.exec(text)[0];
      if (word === "true" || word === "false") node.kind = "bool"; else if (word === "null") node.kind = "none"; else if (NUMBER.test(word)) node.kind = "number"; else throw new Wrong(i, i >= n ? "end" : "value");
      i += word.length;
    }
    node.e = i; return node;
  };
  skip(); const root = value(null, 0); skip(); if (i < n) throw new Wrong(i, "more");
  return { root, comments };
}
export function tidy(text, n, step = "  ", deep = "") {
  if (!n.kids || n.box) return text.slice(n.s, n.e);
  const [a, b] = n.kind === "object" ? "{}" : "[]"; if (!n.kids.length) return a + b;
  return `${a}\n${n.kids.map(k => deep + step + (k.ks != null ? text.slice(k.ks, k.ke) + ": " : "") + tidy(text, k, step, deep + step)).join(",\n")}\n${deep}${b}`;
}

export async function open(kit, item, box, o) {
  const { h, t, fill, icon, button, round, clamp, menu } = kit;
  const src = kit.textOf(await o.bytes()), crlf = src.text.includes("\r\n") && !/[^\r]\n/.test(src.text), fresh = () => crlf ? src.text.replaceAll("\r\n", "\n") : src.text;
  let text = fresh(), kept = text, sent = text, root = null, comments = false, wrong = null, editing = false, tree = true, list = [], at = null, find = "", typing = null, before = null;
  const openOnes = new Set([""]), done = [], undone = [];
  const lines = h("div"), inner = h("div.inner", null, lines), hold = h("div.tree-hold", { tabindex: "0", role: "tree", "aria-label": item.name }, inner), area = h("textarea.text.raw", { spellcheck: "false", "aria-label": item.name, hidden: true });
  const where = h("span.one.path"), input = h("textarea.cell-input", { rows: 1, hidden: true, spellcheck: "false", "aria-label": t("json.value") }), count = h("small.dim.count", { "aria-live": "polite" }), tabs = h("div.sheet-tabs", { role: "tablist" });
  const seek = h("input", { type: "search", placeholder: t("json.find"), "aria-label": t("json.find"), oninput() { end(); find = seek.value.trim().toLowerCase(); hold.scrollTop = 0; layout(); } });
  const copier = round("copy", t("json.copyPath"), e => copy(pathOf(at), e));
  const copy = (s, e) => navigator.clipboard?.writeText(s).then(() => kit.tell(t("copied"), { sign: "copy" }), () => {});

  const raw = n => n.doc.text.slice(n.s, n.e), holds = n => n.box ?? n, is = n => holds(n).kind;
  /// "0/name": names may hold anything, so they go in as a browser writes an address.
  const idOf = n => n.up ? `${idOf(n.up)}/${n.key != null ? encodeURIComponent(n.key) : n.n}` : "";
  const pathOf = n => !n?.up ? "" : n.key == null ? `${pathOf(n.up)}[${n.n}]` : /^[A-Za-z_$][\w$]*$/.test(n.key) ? `${pathOf(n.up)}${n.up.up ? "." : ""}${n.key}` : `${pathOf(n.up)}[${JSON.stringify(n.key)}]`;
  const byId = id => { let n = root; for (const p of id.split("/").slice(1)) { n = n?.kids?.find(k => k.key != null ? encodeURIComponent(k.key) === p : String(k.n) === p); } return n ?? null; };
  function parse() { try { ({ root, comments } = read(text)); wrong = null; } catch (e) { if (!(e instanceof Wrong)) throw e; wrong = e; root = null; } return !wrong; }
  const lineOf = at => text.slice(0, at).split("\n").length;
  function layout() {
    list = [];
    if (root) {
      const hit = n => (n.key ?? "").toLowerCase().includes(find) || !n.kids && (n.kind === "text" ? n.v : raw(n)).toLowerCase().includes(find);
      let found = 0;
      const walk = (n, deep, id, all) => { for (const k of n.kids) { const kid = `${id}/${k.key != null ? encodeURIComponent(k.key) : k.n}`; if (find && !all) { const from = list.length, me = hit(k); if (me) found++; list.push({ n: k, deep, id: kid, open: !!k.kids?.length }); if (k.kids) walk(k, deep + 1, kid, false); if (!me && list.length === from + 1) list.length = from; } else { const on = !!k.kids?.length && openOnes.has(kid); list.push({ n: k, deep, id: kid, open: on }); if (on) walk(k, deep + 1, kid, all); } } };
      if (root.kids) walk(root, 0, "", false); else list.push({ n: root, deep: 0, id: "", open: false });
      count.textContent = find ? t("json.found", { n: kit.num(found) }) : root.kids ? t(root.kind === "list" ? "json.list" : "json.object", { n: kit.num(root.kids.length) }) : "";
    }
    inner.style.height = list.length * TALL + 8 + "px";
    paint();
  }
  /// At first it opens as much as fits on a screen or two.
  function unfold() { openOnes.clear(); openOnes.add(""); let level = root?.kids ? [root] : [], n = level[0]?.kids.length ?? 0; while (level.length) { const next = []; for (const x of level) for (const k of x.kids) if (k.kids?.length && n + k.kids.length < 70) { n += k.kids.length; openOnes.add(idOf(k)); next.push(k); } level = next; } }
  const everything = on => { openOnes.clear(); openOnes.add(""); if (on) { const walk = (n, id) => { for (const k of n.kids) if (k.kids?.length) { const kid = `${id}/${k.key != null ? encodeURIComponent(k.key) : k.n}`; openOnes.add(kid); walk(k, kid); } }; if (root?.kids) walk(root, ""); } layout(); };
  const lit = v => { const k = find ? v.toLowerCase().indexOf(find) : -1; return k < 0 ? v.slice(0, 500) : [v.slice(Math.max(0, k - 120), k), h("mark", null, v.slice(k, k + find.length)), v.slice(k + find.length, k + 400)]; };
  const brief = n => { const [a, b] = is(n) === "object" ? "{}" : "[]"; if (!n.kids.length) return a + b; let s = ""; for (const k of n.kids) { if (s.length > 90) { s += ", …"; break; } s += (s ? ", " : "") + (k.key != null ? k.key + ": " : "") + (k.kids ? (is(k) === "object" ? "{…}" : `[${k.kids.length}]`) : k.kind === "text" ? k.v.slice(0, 40) : raw(k)); } return `${a} ${s} ${b}`; };
  let asked; const paint = () => { cancelAnimationFrame(asked); asked = requestAnimationFrame(draw); };
  function draw() {
    const a = Math.max(0, Math.floor(hold.scrollTop / TALL) - 6), b = Math.min(list.length, Math.ceil((hold.scrollTop + hold.clientHeight) / TALL) + 6);
    fill(lines, list.slice(a, b).map((x, k) => { const { n } = x; return h("div", { role: "treeitem", "aria-expanded": n.kids?.length ? String(x.open) : null, "aria-selected": String(at === n), "aria-level": x.deep + 1, "data-k": a + k, class: at === n ? "node at" : "node", style: { top: (a + k) * TALL + 4 + "px", "--deep": x.deep } },
      h("span.fold-it", null, n.kids?.length > 0 && icon(x.open ? "down" : "right", 16, 2)), n.up && (n.key != null ? h("span.key-name", { "data-part": "key" }, lit(n.key === "" ? '""' : n.key)) : h("span.nr", null, String(n.n))),
      h(`span.one.is-${is(n)}`, { "data-part": "value" }, n.kids ? [h("small", null, t(is(n) === "list" ? "json.list" : "json.object", { n: kit.num(n.kids.length) }), n.box && `, ${t("json.inText")}`), !x.open && n.kids.length > 0 && h("span.brief", null, brief(n))] : n.kind === "text" ? (n.v === "" ? h("span.brief", null, t("json.empty")) : lit(n.v)) : lit(raw(n))),
      h("button.round.more", { type: "button", tabindex: "-1", "aria-label": t("more") }, icon("more", 18))); }));
    where.textContent = pathOf(at) || t("json.top"); copier.disabled = !at?.up;
  }
  const index = () => list.findIndex(x => x.n === at);
  function choose(k) { const x = list[clamp(k, 0, list.length - 1)]; if (!x) return; at = x.n; const y = list.indexOf(x) * TALL; if (y < hold.scrollTop) hold.scrollTop = y; else if (y + TALL + 8 > hold.scrollTop + hold.clientHeight) hold.scrollTop = y + TALL + 8 - hold.clientHeight; paint(); }
  const flip = (x, on = !openOnes.has(x.id)) => { if (!x?.n.kids?.length) return; if (find) return; on ? openOnes.add(x.id) : openOnes.delete(x.id); layout(); };

  // ---- changing
  /// A change inside a text that holds JSON is a change of that text.
  function splice({ text: whole, host }, s, e, put, id) { end(false); if (host) return splice(host.doc, host.s, host.e, JSON.stringify(whole.slice(0, s) + put + whole.slice(e)), id); const old = text.slice(s, e); if (old === put) return; done.push([s, old, put]); if (done.length > 500) done.shift(); undone.length = 0; apply(s, old.length, put, id); }
  function apply(s, many, put, id) { id ??= at ? idOf(at) : ""; text = text.slice(0, s) + put + text.slice(s + many); parse(); at = root ? byId(id) : null; o.changed(); bar(); layout(); }
  const undo = () => { const k = done.pop(); if (k) { undone.push(k); const [s, old, put] = k; apply(s, put.length, old); } }, redo = () => { const k = undone.pop(); if (k) { done.push(k); const [s, old, put] = k; apply(s, old.length, put); } };
  /// What somebody typed: in the place of a text it stays a text, in the place of a number it may become one.
  const literal = (v, was) => was !== "text" && (NUMBER.test(v.trim()) || ["true", "false", "null"].includes(v.trim())) ? v.trim() : JSON.stringify(v);
  /// The line break and the indent before the things in here, or null if they stand in one line.
  const gap = n => { const b = holds(n); if (!n.kids.length) return null; const s = b.doc.text.slice(b.s + 1, n.kids[0].ks ?? n.kids[0].s); return s.includes("\n") ? s.slice(s.lastIndexOf("\n")) : null; };
  function add(n, value = '""') {
    if (!n.kids) n = n.up ?? n; if (!n.kids) return;
    const b = holds(n), all = b.doc.text, one = raw(b);
    let key = null; if (b.kind === "object") { const base = t("json.newKey"); key = base; for (let k = 2; n.kids.some(x => x.key === key); k++) key = `${base} ${k}`; }
    const put = (key != null ? `${JSON.stringify(key)}:${/": /.test(all) || all.length < 5 ? " " : ""}` : "") + value, last = n.kids.at(-1), id = idOf(n), to = `${id}/${key != null ? encodeURIComponent(key) : n.kids.length}`;
    openOnes.add(id);
    if (last) splice(b.doc, last.e, last.e, `,${gap(n) ?? (/,\s/.test(one) ? " " : "")}${put}`, to);
    else { const line = all.slice(all.lastIndexOf("\n", b.s) + 1, b.s), deep = /^\s*/.exec(line)[0], step = /\n([ \t]+)/.exec(all)?.[1] ?? "  "; splice(b.doc, b.s, b.e, all.includes("\n") || all.length < 5 ? `${one[0]}\n${deep}${step}${put}\n${deep}${one.at(-1)}` : one[0] + put + one.at(-1), to); }
    choose(index()); draw(); type(key != null ? "key" : "value");
  }
  function drop(n) { if (!n?.up) return; const kids = n.up.kids, next = kids[n.n + 1], prev = kids[n.n - 1], b = holds(n.up), s = n.ks ?? n.s, k = index(); next ? splice(n.doc, s, next.ks ?? next.s, "", "") : prev ? splice(n.doc, prev.e, n.e, "", "") : splice(n.doc, b.s + 1, b.e - 1, "", ""); choose(Math.min(k, list.length - 1)); }
  function twice(n) { const from = n.doc.text; let put = from.slice(n.ks ?? n.s, n.e), id = idOf(n.up) + "/" + (n.n + 1); if (n.key != null) { let key = n.key; for (let k = 2; n.up.kids.some(x => x.key === key); k++) key = `${n.key} ${k}`; put = JSON.stringify(key) + from.slice(n.ke, n.e); id = idOf(n.up) + "/" + encodeURIComponent(key); } splice(n.doc, n.e, n.e, `,${gap(n.up) ?? ""}${put}`, id); choose(index()); }
  const become = (n, kind) => { const v = n.kind === "text" ? n.v : n.kids ? "" : raw(n); splice(n.doc, n.s, n.e, kind === n.box?.kind ? raw(n.box) : { text: JSON.stringify(n.kids && !n.box ? raw(n) : v), number: NUMBER.test(v.trim()) ? v.trim() : "0", bool: /^(true|1|yes)$/i.test(v) ? "true" : "false", none: "null", object: "{}", list: "[]" }[kind]); };
  function type(part, whole) {
    const n = at, k = index(); if (!editing || !n || k < 0 || part === "key" && n.key == null) return;
    if (part === "value" && n.kids && !whole) return flip(list[k]);
    if (part === "value" && n.kind === "bool") return splice(n.doc, n.s, n.e, raw(n) === "true" ? "false" : "true");
    draw(); const el = kit.$(`.node.at [data-part=${part}]`, inner); if (!el) return;
    typing = { n, part }; input.hidden = false; input.value = part === "key" ? n.key : n.kind === "text" ? n.v : raw(n);
    Object.assign(input.style, { left: el.offsetLeft - 6 + "px", top: k * TALL + 4 + "px" }); grow(); input.focus({ preventScroll: true }); input.select();
  }
  const grow = () => { input.style.width = input.style.height = "0"; input.style.width = clamp(input.scrollWidth + 18, 120, Math.max(160, hold.clientWidth - parseFloat(input.style.left) - 24)) + "px"; input.style.height = clamp(input.scrollHeight, TALL, 260) + "px"; };
  function end(keep = true) {
    if (!typing) return true;
    const { n, part } = typing, v = input.value; typing = null; input.hidden = true;
    if (!keep) return true;
    if (part === "value") { const now = n.kind === "text" ? n.v : raw(n); if (v !== now) splice(n.doc, n.s, n.e, literal(v, n.kind)); }
    else if (v !== n.key) { if (n.up.kids.some(k => k.key === v)) { kit.tell(t("json.twice", { name: v }), { bad: true }); return false; } const id = idOf(n); const to = idOf(n.up) + "/" + encodeURIComponent(v); for (const x of [...openOnes]) if (x === id || x.startsWith(id + "/")) { openOnes.delete(x); openOnes.add(to + x.slice(id.length)); } splice(n.doc, n.ks, n.ke, JSON.stringify(v), to); }
    return true;
  }
  input.oninput = grow;
  input.onblur = () => end();
  input.onkeydown = e => {
    e.stopPropagation(); const part = typing?.part;
    if (e.key === "Enter" && !e.altKey && !e.shiftKey || e.key === "Tab") { e.preventDefault(); const ok = end(); hold.focus({ preventScroll: true }); if (ok && part === "key" && at && !at.kids) type("value"); }
    else if (e.key === "Escape") { e.preventDefault(); end(false); hold.focus({ preventScroll: true }); paint(); }
    else if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); end(); o.save(); }
  };
  hold.onkeydown = e => {
    if (e.target === input) return;
    const cmd = e.metaKey || e.ctrlKey, k = index(), x = list[k], page = Math.floor(hold.clientHeight / TALL) - 2;
    const go = { ArrowDown: k + 1, ArrowUp: Math.max(0, k - 1), PageDown: k + page, PageUp: Math.max(0, k - page), Home: 0, End: list.length - 1 }[e.key];
    if (go != null) { e.preventDefault(); choose(go); }
    else if (e.key === "ArrowRight" && !cmd) { e.preventDefault(); if (x?.n.kids?.length) x.open ? choose(k + 1) : flip(x, true); }
    else if (e.key === "ArrowLeft" && !cmd) { e.preventDefault(); if (x?.open) flip(x, false); else if (x?.n.up?.up) choose(list.findIndex(y => y.n === x.n.up)); }
    else if (cmd && e.key === "f") { e.preventDefault(); seek.focus(); seek.select(); }
    else if (e.key === " " && x) { e.preventDefault(); flip(x); }
    else if (!editing) { if (e.key === "Enter") { e.preventDefault(); flip(x); } }
    else if (cmd && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (cmd && e.key === "y") { e.preventDefault(); redo(); }
    else if (e.key === "Enter") { e.preventDefault(); type("value"); }
    else if (e.key === "F2") { e.preventDefault(); type("key"); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); drop(at); }
  };
  seek.onkeydown = e => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); seek.value = ""; seek.dispatchEvent(new Event("input")); hold.focus(); } else if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); hold.focus(); choose(0); } };
  const rowOf = e => { const el = e.target.closest?.(".node"); return el && list[+el.dataset.k]; };
  hold.addEventListener("copy", e => { if (e.target === input || !at || String(getSelection())) return; e.preventDefault(); e.clipboardData.setData("text/plain", at.kind === "text" ? at.v : raw(at)); });
  hold.onclick = e => {
    if (e.target === input) return;
    const x = rowOf(e); if (!x) return;
    const was = at === x.n, part = e.target.closest("[data-part]")?.dataset.part; at = x.n;
    if (e.target.closest(".more")) { paint(); return choices(x, e.target.closest(".more")); }
    if (e.target.closest(".fold-it") || x.n.kids && (part !== "key" || !editing)) { flip(x); return paint(); }
    if (editing && part && was) return type(part);
    paint();
  };
  hold.ondblclick = e => { const part = e.target.closest?.("[data-part]")?.dataset.part; if (editing && !typing && part && rowOf(e) && !(part === "value" && (at?.kids || at?.kind === "bool"))) type(part); };
  hold.oncontextmenu = e => { if (e.target === input) return; e.preventDefault(); const x = rowOf(e); if (!x || e.pointerType === "touch") return; end(); at = x.n; paint(); choices(x, e); };
  hold.onscroll = paint;
  function choices(x, spot) {
    const n = x.n;
    menu([{ sign: "copy", label: t("json.copy"), run: () => copy(n.kind === "text" ? n.v : raw(n)) }, n.up && { sign: "link", label: t("json.copyPath"), run: () => copy(pathOf(n)) }, ...(editing ? ["-",
      (!n.kids || n.box) && n.kind !== "bool" && { sign: "pen", label: t(n.box ? "json.asText" : "json.change"), run: () => type("value", true) }, n.key != null && { sign: "type", label: t("json.rename"), run: () => type("key") }, { sign: "code", label: t("json.kind"), run: () => menu(["text", "number", "bool", "none", "object", "list"].map(k => ({ label: t("json.is." + k), on: n.kind === k, run: () => n.kind === k || become(n, k) })), spot) }, "-",
      n.kids && { sign: "plus", label: t("json.inside"), run: () => add(n) }, n.up && { sign: "copy", label: t("json.double"), run: () => twice(n) }, n.up && { sign: "trash", bad: true, label: t("json.drop"), run: () => drop(n) }] : [])], spot);
  }

  // ---- as text
  let soon;
  function look() { const bad = h("button.wrong.one", { type: "button", onclick() { area.focus(); area.setSelectionRange(wrong.at, Math.min(text.length, wrong.at + 1)); area.scrollTop = (lineOf(wrong.at) - 4) * parseFloat(getComputedStyle(area).lineHeight); } }); if (wrong) { bad.textContent = t("json.wrong", { line: kit.num(lineOf(wrong.at)), what: t("json.wrong." + wrong.word) }); } fill(top, wrong ? bad : tree ? [where, copier] : h("span.dim.one", null, t("json.fine")), h("span.grow"), tree && root?.kids ? [round("unfold", t("json.open"), () => everything(true)), round("foldup", t("json.close"), () => everything(false))] : !tree && editing && root && !comments && button(t("json.tidy"), () => { area.value = tidy(text, root); area.oninput(); }, { quiet: true })); fill(tabs, [["json.tree", true], ["json.text", false]].map(([name, on]) => h("button", { type: "button", role: "tab", "aria-selected": String(tree === on), disabled: on && !!wrong, onclick: () => view(on) }, t(name)))); seek.parentElement.hidden = !tree; count.hidden = !tree; }
  const top = h("div.formula-bar");
  function view(on) {
    end(); const id = at ? idOf(at) : "";
    if (!tree && before != null && before !== text) { let a = 0, b = 0; const most = Math.min(before.length, text.length); while (a < most && before[a] === text[a]) a++; while (b < most - a && before.at(-1 - b) === text.at(-1 - b)) b++; done.push([a, before.slice(a, before.length - b), text.slice(a, text.length - b)]); undone.length = 0; }
    tree = on && !wrong; hold.hidden = !tree; area.hidden = tree; before = tree ? null : text;
    if (tree) { at = byId(id); layout(); hold.focus({ preventScroll: true }); } else { area.value = text; area.readOnly = !editing; area.focus({ preventScroll: true }); area.setSelectionRange(0, 0); area.scrollTop = 0; }
    bar();
  }
  area.oninput = () => { text = area.value; o.changed(); clearTimeout(soon); soon = setTimeout(() => { parse(); look(); }, text.length > 300000 ? 700 : 150); };
  area.onkeydown = e => { if (e.key === "Tab" && !e.shiftKey && editing) { e.preventDefault(); document.execCommand("insertText", false, "  "); } };

  const settle = () => { clearTimeout(soon); parse(); look(); };
  async function may() { end(); settle(); return !wrong || await kit.sure(t("json.broken"), t("json.wrong", { line: kit.num(lineOf(wrong.at)), what: t("json.wrong." + wrong.word) }), t("json.anyway"), { sign: "warn" }); }
  function turn(on) { end(); editing = on; done.length = undone.length = 0; settle(); view(tree && !wrong); }
  async function cancel() { end(); if (o.dirty() && !await kit.sure(t("edit.lose"), t("edit.loseText"), t("edit.leave"), { sign: "warn" })) return; o.drop(); text = kept; before = null; parse(); turn(false); }
  let shown = null, back, forth, plus;
  function bar() {
    look();
    if (!o.change) return;
    const now = `${editing} ${tree}`;
    if (shown === now) { if (editing && tree) { back.disabled = !done.length; forth.disabled = !undone.length; plus.hidden = !root?.kids; } return; }
    shown = now;
    if (!editing) return fill(o.tools, button(t("edit"), () => turn(true), { sign: "pen" }));
    back = round("undo", t("undo"), undo, { disabled: !done.length }); forth = round("redo", t("redo"), redo, { disabled: !undone.length }); plus = h("button.key.quiet.named", { type: "button", title: t("json.add"), hidden: !root?.kids, onclick: () => add(at ?? root) }, icon("plus", 18), h("span", null, t("json.add")));
    fill(o.tools, tree && [back, forth, plus], round("x", t("cancel"), kit.tries(cancel)), button(t("save"), kit.tries(async () => { if (!await may()) return; if (!o.dirty() || await o.save()) turn(false); }), { main: true }));
  }
  fill(box, h("div.sheet-pane", null, top, hold, area, h("footer", null, tabs, h("label.seek", null, icon("search", 17), seek), h("span.grow"), count)));
  inner.append(input);
  const sizes = new ResizeObserver(paint); sizes.observe(hold);
  if (src.old && o.change) kit.tell(t("text.old"), { sign: "info" });
  // a new file is there to be filled
  if (!text.trim() && o.change) text = kept = "{}";
  parse(); unfold(); editing = o.change && /^\s*(\{\s*\}|\[\s*\])\s*$/.test(text); view(!wrong);
  return {
    get keys() { return editing || !tree; },
    async finish() { if (editing && o.dirty() && await may()) await o.save(); },
    async save() { end(); sent = text; return new Blob([src.bom, crlf ? text.replaceAll("\n", "\r\n") : text], { type: "application/json" }); },
    saved() { kept = sent; },
    close() { clearTimeout(soon); sizes.disconnect(); cancelAnimationFrame(asked); },
  };
}

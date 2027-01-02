// ---- lists of files: as cards or as lines, with everything one can do with them ----
const ORDERS = { name: (a, b) => byName(a.name, b.name), changed: (a, b) => b.changed - a.changed, size: (a, b) => b.size - a.size, kind: (a, b) => Object.keys(SIGN).indexOf(kindOf(a)) - Object.keys(SIGN).indexOf(kindOf(b)) };
let collator;
const byName = (a, b) => (collator ??= new Intl.Collator(lang, { numeric: true, sensitivity: "base" })).compare(a, b);
const arrange = items => { const by = ORDERS[memory.get("order", "name")] ?? ORDERS.name; return items.sort((a, b) => b.dir - a.dir || by(a, b) || byName(a.name, b.name)); };

/// What is chosen on this page right now.
const chosen = new Set();
const into = i => i.dir ? `/folder/${i.id}` : `/open/${i.id}`;

/// `o`: way, trash, change, own, parent, lines (always lines)
function collection(items, o = {}) {
  const lines = o.lines || o.trash || viewNow() === "lines", large = { large: " large", small: " small" }[viewNow()] ?? "";
  const at = h(lines ? "ul.lines" : "ul.cards", { class: `${lines ? "lines" : "cards" + large}${o.trash ? " old" : ""}` });
  let last = null;
  const ids = () => items.filter(i => chosen.has(i.id));
  const paint = () => { for (const li of at.children) { const on = chosen.has(+li.dataset.id); li.classList.toggle("on", on); $("input", li).checked = on; } at.classList.toggle("choosing", chosen.size > 0); bar(ids(), { ...o, all: () => { for (const i of items) chosen.add(i.id); paint(); }, none: () => { chosen.clear(); paint(); } }); };
  const choose = (i, e) => {
    if (e?.shiftKey && last != null) { const a = items.findIndex(x => x.id === last), b = items.indexOf(i); for (const x of items.slice(Math.min(a, b), Math.max(a, b) + 1)) chosen.add(x.id); }
    else chosen.has(i.id) ? chosen.delete(i.id) : chosen.add(i.id);
    last = i.id; paint();
  };
  const one = i => {
    const open = e => { if (e.metaKey || e.ctrlKey || e.shiftKey || chosen.size && narrow.matches) { e.preventDefault(); e.stopPropagation(); choose(i, e); } else if (o.trash) { e.preventDefault(); e.stopPropagation(); choose(i, e); } else if (!i.dir) { e.preventDefault(); e.stopPropagation(); openFile(i, items); } };
    const more = e => menu(choices(chosen.has(i.id) && chosen.size > 1 ? ids() : [i], o), e);
    const box = h("label.pick", null, h("input", { type: "checkbox", "aria-label": t("choose", { name: i.name }), onclick(e) { e.stopPropagation(); choose(i, e); } }));
    const signs = [i.star && h("span.star", { title: t("starred") }, icon("star", 14, 2.2)), i.shared & 1 ? h("span", { title: t("shared.yes") }, icon("people", 15)) : null, i.shared & 2 ? h("span", { title: t("link.yes") }, icon("link", 15)) : null];
    const second = o.way ? [i.owner && t("from", { name: fullName(i.owner) }), i.way || (!i.owner && t("files.top"))].filter(Boolean).join(", ") : i.dir ? t("things", { n: i.count ?? 0 }) : lines ? "" : `${bytes(i.size)}, ${when(i.changed)}`;
    const link = h("a.it", { href: into(i), draggable: "false", onclick: open }, thumb(i, lines && i.dir ? 0 : 400), h("span.grow", null, h("b.one", null, PAPER.has(kindOf(i)) && h(`i.kind.k-${kindOf(i)}`, null, icon(SIGN[kindOf(i)], 16, 2)), h("span.one", { title: !lines && large === " small" ? i.name : null }, i.name), signs), second && h("small.dim.one", null, second)));
    let press;
    return h("li", {
      "data-id": i.id, draggable: o.change && !o.trash ? "true" : null, class: i.dir ? "dir" : null,
      oncontextmenu(e) { e.preventDefault(); if (e.pointerType === "touch") return; more(e); },
      ontouchstart() { press = setTimeout(() => { navigator.vibrate?.(12); choose(i); press = "long"; }, 450); }, ontouchmove() { clearTimeout(press); }, ontouchend(e) { if (press === "long") e.preventDefault(); clearTimeout(press); },
      ondragstart(e) { if (!chosen.has(i.id)) { chosen.clear(); chosen.add(i.id); paint(); } e.dataTransfer.setData("application/x-bulud", JSON.stringify([...chosen])); e.dataTransfer.effectAllowed = "move"; },
      ...(i.dir && o.change && dropHere(() => i.id)),
    }, box, link, lines && [h("span.dim.when", null, o.trash ? t("trash.since", { when: day(i.gone) }) : when(i.changed)), h("span.dim.size", null, i.dir && !o.trash ? "" : bytes(i.size))], round("more", t("more.for", { name: i.name }), e => { e.stopPropagation(); more(e.currentTarget); }, { class: "round more" }));
  };
  at.append(...items.map(one));
  for (const id of chosen) if (!items.some(i => i.id === id)) chosen.delete(id);
  page.ids = ids; page.items = items; page.o = o;
  page.all = () => { for (const i of items) chosen.add(i.id); paint(); };
  queueMicrotask(paint);
  return at;
}
/// Things from this page, or files from the computer, may be dropped here.
function dropHere(id) {
  let over = 0;
  const ours = e => e.dataTransfer.types.includes("application/x-bulud"), files = e => e.dataTransfer.types.includes("Files");
  return {
    ondragenter(e) { if (ours(e) || files(e)) { over++; e.currentTarget.classList.add("over"); } },
    ondragleave(e) { if (ours(e) || files(e)) { if (--over <= 0) { over = 0; e.currentTarget.classList.remove("over"); } } },
    ondragover(e) { if (ours(e) || files(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = ours(e) ? "move" : "copy"; } },
    ondrop: tries(async e => {
      over = 0; e.currentTarget.classList.remove("over");
      const to = id();
      if (ours(e)) { e.preventDefault(); e.stopPropagation(); const ids = JSON.parse(e.dataTransfer.getData("application/x-bulud")).filter(n => n !== to); if (ids.length) await moveTo(ids, to); }
      else if (files(e)) { e.preventDefault(); e.stopPropagation(); await send(await dropped(e.dataTransfer), to); }
    }),
  };
}
async function moveTo(ids, to) {
  const all = page.items ?? [], items = all.filter(i => ids.includes(i.id)), where = to === 0 ? t("files") : all.find(i => i.id === to)?.name;
  ({ ids } = await act("move", { ids, to }));
  // back means: each to where it was
  const from = new Map();
  for (const i of items) if (ids.includes(i.id)) from.set(i.parent, [...from.get(i.parent) ?? [], i]);
  chosen.clear(); page.refresh?.();
  tell(where ? t("moved.to", { n: ids.length, where }) : t("moved", { n: ids.length }), { items, sign: "move", ...(from.size > 0 && items.every(i => !i.owner) && { label: t("undo"), run: tries(async () => { for (const [to, some] of from) await act("move", { ids: some.map(i => i.id), to }); page.refresh?.(); }) }) });
}

/// What one can do with these, for the menu and for the bar.
function choices(items, o) {
  const [one] = items, single = items.length === 1, ids = items.map(i => i.id), own = o.own !== false && !one.owner;
  if (o.trash) return [{ sign: "restore", label: t("restore"), run: tries(async () => { await act("restore", { ids }); chosen.clear(); page.refresh(); tell(t("restored", { n: ids.length }), { items }); }) }, { sign: "trash", label: t("delete"), bad: true, run: tries(async () => { if (await sure(t("delete.title", { n: ids.length, name: one.name }), t("delete.text"), t("delete"), { items })) { await act("delete", { ids }); chosen.clear(); page.refresh(); refreshMe(); } }) }];
  const change = o.change !== false;
  return [
    single && !one.dir && { sign: "eye", label: t("open"), run: () => openFile(one, o.items ?? [one]) },
    { sign: "download", label: t("download"), run: () => downloadAll(items) },
    own && single && { sign: "share", label: t("share"), run: () => shareDialog(one) },
    "-",
    change && single && { sign: "pen", label: t("rename"), run: () => rename(one) },
    change && own && { sign: "move", label: t("move"), run: tries(async () => { const to = await chooseFolder(t("move.title", { n: ids.length, name: one.name }), t("move.here"), { not: ids }); if (to != null) await moveTo(ids, to); }) },
    { sign: "copy", label: t("copy"), run: tries(async () => { const to = await chooseFolder(t("copy.title", { n: ids.length, name: one.name }), t("copy.here"), {}); if (to != null) { await act("copy", { ids, to }); chosen.clear(); page.refresh?.(); refreshMe(); tell(t("copied.things", { n: ids.length }), { items }); } }) },
    own && { sign: "star", label: t(items.every(i => i.star) ? "unstar" : "star"), run: tries(async () => { await act("star", { ids, on: !items.every(i => i.star) }); page.refresh?.(); }) },
    single && !one.dir && { sign: "versions", label: t("versions"), run: () => versionsDialog(one, change) },
    change && "-",
    change && { sign: "trash", label: t("trash.put"), bad: true, run: () => toTrash(items) },
  ];
}
const downloadAll = items => { if (APP) return APP.download(JSON.stringify(items.map(({ id, name, dir, size, changed }) => ({ id, name: name ?? "Bulud", dir: !!dir, size: size ?? 0, changed: changed ?? 0 })))); const a = h("a", { href: items.length === 1 && !items[0].dir ? content(items[0], true) : zipOf(items.map(i => i.id)), download: "" }); document.body.append(a); a.click(); a.remove(); };
const toTrash = tries(async items => {
  const { ids } = await act("trash", { ids: items.map(i => i.id) });
  chosen.clear(); page.refresh?.();
  tell(t("trashed", { n: ids.length, name: items[0].name }), { items, label: t("undo"), run: tries(async () => { await act("restore", { ids }); page.refresh?.(); }) });
});
const rename = tries(async i => {
  const end = i.dir ? -1 : i.name.lastIndexOf(".");
  const name = await askText(t("rename"), t("name"), i.name, t("save"), { select: end > 0 ? end : undefined });
  if (name && name !== i.name) { await act("rename", { id: i.id, name }); page.refresh?.(); }
});

/// What comes up while something is chosen: the things themselves, how many and how large, and what one can do with them.
function bar(items, o) {
  let el = $("#chosen");
  if (!items.length) return el?.remove();
  el ??= document.body.appendChild(h("div", { id: "chosen", role: "toolbar" }, h("span.fan", { "aria-hidden": "true" }), h("span.sum"), h("span.tiles"), h("span.end")));
  el.setAttribute("aria-label", t("chosen", { n: items.length }));
  const [fan, sum, tiles, last] = el.children, size = items.reduce((n, i) => n + (i.size || 0), 0);
  // only a new one flies in, and the others make room
  const top = items.slice(-3), old = new Map([...fan.children].map(c => [c.dataset.id, c]));
  fan.replaceChildren(...top.map((i, n) => { const c = old.get(String(i.id)) ?? h("span.leaf", { "data-id": i.id }, thumb(i)); c.style.setProperty("--n", n - (top.length - 1) / 2); return c; }));
  fan.style.setProperty("--more", top.length - 1);
  fill(sum, h("b", null, num(items.length)), h("span", null, h("span", null, t("chosen.only")), size > 0 && h("small", null, bytes(size))));
  const all = choices(items, o).filter(c => c && c !== "-"), few = all.filter(c => o.trash || ["download", "share", "move", "star", "trash"].includes(c.sign));
  const tile = (sign, label, run, bad) => h(`button.tile${bad ? ".bad" : ""}`, { type: "button", onclick: run }, icon(sign, 21), h("span", null, label));
  const short = { download: "chosen.get", move: "chosen.move", star: items.every(i => i.star) ? "unstar" : "chosen.star", trash: o.trash ? null : "trash" };
  fill(tiles, few.filter(c => !c.bad).map(c => tile(c.sign, short[c.sign] ? t(short[c.sign]) : c.label, c.run)), all.length > few.length && tile("more", t("more"), e => menu([{ sign: "check", label: t("choose.all"), run: o.all }, "-", ...all.filter(c => !few.includes(c))], e.currentTarget)), few.filter(c => c.bad).map(c => tile(c.sign, short[c.sign] ? t(short[c.sign]) : c.label, c.run, true)));
  fill(last, round("x", t("chosen.none"), o.none));
}

/// Click the way to a folder, or make a new one. Gives its id, or null.
function chooseFolder(title, yes, { not = [] } = {}) {
  return dialog(title, close => {
    let here = 0;
    const way = h("nav.way"), list = h("ul.folders"), ok = button(yes, () => close(here), { main: true });
    const go = tries(async id => {
      const f = await api(`folder/${id}`);
      here = id; ok.disabled = !f.change;
      fill(way, [{ id: 0, name: t("files") }, ...f.path].map((p, n) => [n > 0 && icon("right", 15), h("button", { type: "button", onclick: () => go(p.id) }, p.name)]));
      const inside = f.items.filter(i => i.dir && !not.includes(i.id)).sort(ORDERS.name);
      fill(list, inside.length ? inside.map(i => h("li", null, h("button", { type: "button", onclick: () => go(i.id) }, icon("folder"), h("span.grow.one", null, i.name), icon("right", 16)))) : h("li.dim.none", null, t("folder.noFolders")));
      list.scrollTop = 0;
    });
    go(0);
    return [way, list, answers(button(t("folder.new"), tries(async () => { const name = await askText(t("folder.new"), t("name"), t("folder.newName"), t("make")); if (name) go((await post("folder", { parent: here, name })).id); }), { sign: "newfolder", quiet: true }), h("span.grow"), button(t("cancel"), () => close(null), { quiet: true }), ok)];
  }, { wide: true });
}
addEventListener("keydown", e => {
  if (e.defaultPrevented || $("dialog[open], #menu, .viewer") || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== "checkbox" || !page.items) return;
  const items = page.ids?.() ?? [], all = (e.metaKey || e.ctrlKey);
  if (e.key === "Escape" && items.length) { chosen.clear(); page.refresh?.(); }
  else if (all && e.key === "a") { e.preventDefault(); page.all(); }
  else if ((e.key === "Delete" || e.key === "Backspace" && e.metaKey) && items.length && !page.o.trash && page.o.change !== false) { e.preventDefault(); toTrash(items); }
  else if (e.key === "F2" && items.length === 1 && page.o.change !== false) rename(items[0]);
  else if (e.key === "/" ) { e.preventDefault(); $("#find input")?.focus(); }
});

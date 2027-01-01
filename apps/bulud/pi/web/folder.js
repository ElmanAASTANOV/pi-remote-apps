// ---- a folder, and the other pages that are lists ----
const title = (text, ...more) => h("header.title", null, h("h1.grow.one", null, text), more);
const viewButtons = () => h("span.views", null, round("sort", t("order"), e => menu(Object.keys(ORDERS).map(o => ({ label: t("order." + o), on: memory.get("order", "name") === o, run() { memory.set("order", o); page.refresh(); } })), e.currentTarget)),
  round(memory.get("view", "cards") === "cards" ? "list" : "grid", t(memory.get("view", "cards") === "cards" ? "view.lines" : "view.cards"), () => { memory.set("view", memory.get("view", "cards") === "cards" ? "lines" : "cards"); page.refresh(); }));
async function folderPage(at, id) {
  const f = await api(`folder/${id}`);
  arrange(f.items);
  page.folder = id; page.mine = !f.owner; page.change = f.change;
  const here = f.path.at(-1), top = f.owner ? { href: "/shared", name: t("shared") } : { href: "/folder/0", name: t("files") };
  document.title = `${here?.name ?? t("files")} – Bulud`;
  fill(at,
    here && h("nav.way", { "aria-label": t("way") }, h("a", { href: top.href, ...(!f.owner && dropHere(() => 0)) }, top.name), f.path.slice(0, -1).map(p => [icon("right", 15), h("a", { href: `/folder/${p.id}`, ...dropHere(() => p.id) }, p.name)])),
    title(here?.name ?? t("files"), f.owner && h("span.owner", null, face(f.owner, 30), h("small.dim", null, t("from", { name: fullName(f.owner) }))), viewButtons(), here && f.own && round("share", t("share"), () => shareDialog({ id, name: here.name, dir: true })), f.change && addButtons(id)),
    f.items.length ? collection(f.items, { change: f.change, own: f.own, items: f.items }) : empty("folder", t("folder.empty"), f.change ? t("folder.emptyText") : null));
}
const addButtons = id => h("span.adds", null, button(t("new"), e => newMenu(id, e.currentTarget), { sign: "plus" }), button(t("upload"), e => menu([{ sign: "file", label: t("upload.files"), run: () => pick(id) }, !narrow.matches && { sign: "folder", label: t("upload.folder"), run: () => pick(id, true) }], e.currentTarget), { sign: "upload", main: true }));
/// Where new things go from this page: the folder that shows, or the top one. Null if this person may not add anything there.
const place = () => page.folder == null ? 0 : page.change ? page.folder : null;
const makeFolder = tries(async id => {
  const name = await askText(t("folder.new"), t("name"), t("folder.newName"), t("make"));
  if (!name) return;
  const made = await post("folder", { parent: id, name });
  page.folder != null || location.pathname === "/" ? page.refresh?.() : go(`/folder/${made.id}`);
});
/// What one can add to this folder. A right click shows `all` of it, and the button leaves out the uploads, which have one of their own.
function newThings(id, all) {
  const file = (ask, name, bytesFor) => tries(async () => {
    const end = name.slice(name.lastIndexOf(".")), n = await askText(ask, t("name"), name, t("make"), { select: name.lastIndexOf(".") });
    if (!n) return;
    const i = await api(`new?parent=${id}&name=${encodeURIComponent(n.toLowerCase().endsWith(end) ? n : n + end)}`, { method: "PUT", body: await bytesFor() });
    page.refresh?.(); openFile(i, [i]);
  });
  const key = k => all && (/Mac/.test(navigator.userAgent) ? `⇧ ${k}` : `Shift + ${k}`);
  return [
    { sign: "newfolder", label: t("folder.new"), hint: key("N"), run: () => makeFolder(id) }, "-",
    ...(all ? [{ sign: "fileup", label: t("menu.files"), hint: key("U"), run: () => pick(id) }, !narrow.matches && { sign: "folderup", label: t("menu.folder"), hint: key("I"), run: () => pick(id, true) }, "-"] : []),
    { sign: "text", kind: "word", label: t("new.word"), run: file(t("new.word"), t("new.wordName") + ".docx", async () => (await load("word")).blank(KIT)) },
    { sign: "sheet", kind: "sheet", label: t("new.sheet"), run: file(t("new.sheet"), t("new.sheetName") + ".xlsx", async () => (await load("sheet")).blank(KIT)) },
    { sign: "code", label: t("new.text"), run: file(t("new.text"), t("new.textName") + ".txt", async () => "") },
    { sign: "sheet", kind: "csv", label: t("new.csv"), run: file(t("new.csv"), t("new.sheetName") + ".csv", async () => "") },
    { sign: "braces", label: t("new.json"), run: file(t("new.json"), t("new.jsonName") + ".json", async () => "{}\n") },
  ];
}
const newMenu = (id, at) => menu(newThings(id), at);
// A right click on free space. Things in a list have a menu of their own, and where somebody types the browser's one helps more.
document.addEventListener("contextmenu", e => {
  if (e.defaultPrevented || !S.me || !$("#frame") || e.target.closest("input, textarea, [contenteditable], dialog, .viewer") || e.pointerType === "touch") return;
  e.preventDefault();
  const id = place();
  if (location.pathname === "/trash") { if (page.items?.length) menu([{ sign: "trash", label: t("trash.empty.do"), bad: true, run: emptyTrash }], e); }
  else menu(id == null ? [{ sign: "download", label: t("download"), run: () => downloadAll([{ id: page.folder, dir: true }]) }] : newThings(id, true), e);
});
addEventListener("keydown", e => {
  const run = e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && { N: makeFolder, U: pick, I: id => pick(id, true) }[e.key.toUpperCase()];
  if (!run || e.defaultPrevented || !S.me || !$("#frame") || $("dialog[open], #menu, .viewer") || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== "checkbox" || location.pathname === "/trash") return;
  const id = place();
  if (id != null) { e.preventDefault(); run(id); }
});
const emptyTrash = tries(async () => { if (await sure(t("trash.empty.title"), t("delete.text"), t("trash.empty.do"))) { await act("empty"); chosen.clear(); page.refresh(); refreshMe(); } });
const listPage = (path, name, sign, o) => async at => {
  const items = await api(path);
  fill(at, title(t(name), o?.buttons?.(items)), o?.note && items.length > 0 && h("p.dim.lead", null, t(o.note)), items.length ? collection(items, { way: true, lines: true, change: true, items, ...o }) : empty(sign, t(name + ".empty"), t(name + ".emptyText")));
};
const starredPage = listPage("starred", "starred", "star");
const trashPage = listPage("trash", "trash", "trash", { trash: true, way: false, note: "trash.note", buttons: items => items.length > 0 && button(t("trash.empty.do"), emptyTrash, { sign: "trash", bad: true }) });
async function sharedPage(at) {
  const items = await api("shared");
  const what = (i, at) => menu([{ sign: "download", label: t("download"), run: () => downloadAll([i]) }, { sign: "x", label: t("shared.leave"), run: tries(async () => { await api(`shared/${i.id}`, { method: "DELETE" }); page.refresh(); }) }], at);
  fill(at, title(t("shared")), items.length ? h("ul.lines.given", null, items.map(i => h("li", { oncontextmenu(e) { e.preventDefault(); what(i, e); } }, h("a.it", { href: into(i), onclick(e) { if (!i.dir) { e.preventDefault(); e.stopPropagation(); openFile(i, items); } } }, thumb(i), h("span.grow", null, h("b.one", null, i.name), h("small.dim.one", null, t("from", { name: fullName(i.owner) })))), face(i.owner, 34), h("span.dim.when", null, when(i.changed)),
    round("more", t("more.for", { name: i.name }), e => what(i, e.currentTarget), { class: "round more" })))) : empty("people", t("shared.empty"), t("shared.emptyText")));
}
async function searchPage(at) {
  const q = new URLSearchParams(location.search).get("q") ?? "";
  const items = q.trim() ? await api(`search?q=${encodeURIComponent(q)}`) : [];
  fill(at, title(t("search.title", { q })), items.length ? collection(items, { way: true, lines: true, change: true, items }) : empty("search", t("search.none"), t("search.noneText")));
}

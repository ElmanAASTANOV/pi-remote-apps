// ---- the frame around every page, and which page to show ----
let page = {}, view = null;
const LANGUAGES = { en: "English", de: "Deutsch", az: "Azərbaycanca" };
const MENU = [["home", "/", "home"], ["folder", "/folder/0", "files"], ["photos", "/photos", "photos"], ["people", "/shared", "shared"], ["bell", "/activity", "activity"], ["star", "/starred", "starred"], ["device", "/devices", "devices"], ["trash", "/trash", "trash"]];
const PAGES = { "": homePage, photos: photosPage, shared: sharedPage, activity: activityPage, starred: starredPage, trash: trashPage, devices: devicesPage, space: spacePage, profile: profilePage, search: searchPage };

function shell() {
  const at = $("#main") ?? h("main", { id: "main", tabindex: "-1" }), me = S.me;
  let typing;
  const search = h("label", { id: "find", role: "search" }, icon("search", 19), h("input", { type: "search", "aria-label": t("search"), placeholder: t("search.hint"), value: location.pathname === "/search" ? new URLSearchParams(location.search).get("q") ?? "" : "", autocapitalize: "off", spellcheck: "false", oninput(e) { clearTimeout(typing); const q = e.target.value; typing = setTimeout(() => { if (q.trim()) go(`/search?q=${encodeURIComponent(q)}`, location.pathname === "/search"); else if (location.pathname === "/search") goBack("/"); }, 260); } }));
  const links = MENU.map(([sign, href, name]) => h("a", { href, "data-page": href }, icon(sign, 20), h("span.grow", null, t(name)), name === "shared" && me.shared > 0 && h("small", null, num(me.shared)), name === "activity" && me.news > 0 && h("small.new", null, num(me.news))));
  fill(document.body, h("div", { id: "frame" }, h("nav", { id: "side", "aria-label": t("menu") }, h("a.brand", { href: "/" }, mark(36), "Bulud"), links, h("span.grow"), h("a.space", { href: "/space", "data-page": "/space" })),
    h("div", { id: "body" }, h("header", { id: "top" }, h("a.brand", { href: "/", "aria-label": "Bulud" }, mark(34)), search, h("span.grow"), h("a.me", { href: "/profile", "aria-label": t("profile") }, face(me, 42))), at),
    h("nav", { id: "tabs", "aria-label": t("menu") }, MENU.slice(0, 4).map(([sign, href, name]) => h("a", { href, "data-page": href }, icon(sign, 22), h("span", null, t(name + ".tab")))), h("button", { type: "button", onclick: e => menu([...MENU.slice(4).map(([sign, href, name]) => ({ sign, label: t(name), run: () => go(href) })), { sign: "gauge", label: t("space"), run: () => go("/space") }], e.currentTarget) }, icon("more", 22), h("span", null, t("more"))))),
    $("#sending"), $("#tell"), $(".viewer"));
  // what is moved on the page comes off its top layer
  const said = $("#tell"); if (said?.showPopover && !said.matches(":popover-open")) said.showPopover();
  paintMe(); markMenu();
}
function paintMe() { const at = $("#side .space"), me = S.me; if (!at || !me) return; const free = Math.max(0, Math.min(me.most - me.used, me.disk ?? Infinity)); fill(at, h("b", null, t("free", { size: bytes(free) })), meter(me.used / me.most, t("space.used", { used: bytes(me.used), most: bytes(me.most) })), h("small.dim", null, t("space.used", { used: bytes(me.used), most: bytes(me.most) }))); }
async function refreshMe() { try { S.me = await api("me"); paintMe(); } catch {} }
const markMenu = () => { const p = location.pathname, own = p.startsWith("/folder") ? (page.mine === false ? "/shared" : "/folder/0") : p; for (const a of $$("[data-page]")) a.dataset.page === own ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); };

let turn = 0;
async function render() {
  const [first = "", second] = location.pathname.split("/").filter(Boolean);
  $("#menu")?.remove();
  if (first === "s") { document.title = "Bulud"; page = {}; return fill(document.body, linkPage(second)); }
  if (first === "app" && !APP) { page = {}; document.title = `${t("app.title")} – Bulud`; return fill(document.body, appPage()); }
  if (!S.me && APP) return APP.signedOut();
  if (!S.me) { page = {}; view?.close(); view = null; $("#chosen")?.remove(); document.title = "Bulud"; return fill(document.body, first === "start" ? startPage(second) : signIn()); }
  if (S.me.must) return fill(document.body, mustPage());
  if (!$("#frame")) shell();
  // a file lies over the page it was opened from
  if (first === "open") {
    const id = +second;
    if (view && viewing?.item.id === id) return;
    view?.close(); view = null;
    try { if (!viewing?.ready || viewing.item.id !== id) { const i = await api(`items/${id}`); viewing = { item: i, items: [i], change: i.change }; } }
    catch (e) { tell(e.message, { bad: true }); return go("/", true); }
    document.title = `${viewing.item.name} – Bulud`;
    viewing.ready = false;
    view = viewer(viewing.item, { items: viewing.items, change: viewing.change ?? page.change !== false });
    return;
  }
  if (view) {
    if (view.dirty && !await view.may()) return history.forward();
    view.close(); view = null; viewing = null;
    // nothing changed below, so it can stay as it is, scrolled to where it was
    if (page.path === location.pathname + location.search && !page.stale) { document.title = page.title; page.refresh?.(); return; }
  }
  await paint();
}
async function paint() {
  const mine = ++turn, [first = "", second] = location.pathname.split("/").filter(Boolean), at = $("#main"), path = location.pathname + location.search;
  const same = page.path === path;
  page.leave?.();
  if (!same) chosen.clear();
  page = { path };
  $("#chosen")?.remove();
  const fresh = h("div");
  const names = { "": "home", search: "search" };
  document.title = first === "folder" ? "Bulud" : `${t(names[first] ?? first)} – Bulud`;
  // while a file lies over this page, it only notes that it has to paint again
  page.refresh = tries(() => { if (view) page.stale = true; else return paint(); });
  markMenu();
  const slow = setTimeout(() => { if (turn === mine && !same) fill(at, h("div.center", null, spinner())); }, 250);
  try {
    if (first === "folder") await folderPage(fresh, +second || 0);
    else if (PAGES[first]) await PAGES[first](fresh);
    else return go("/", true);
  } catch (e) { if (turn === mine && S.me) { console.error(e); fill(fresh, fail(e, () => paint())); } } finally { clearTimeout(slow); }
  if (turn !== mine || !S.me) return;
  page.title = document.title;
  const top = scrollY;
  at.replaceChildren(...fresh.childNodes);
  at.className = first || "home";
  const d = first === "folder" && page.change ? dropHere(() => page.folder) : first === "" || first === "photos" ? dropHere(() => 0) : {};
  for (const k of ["ondragenter", "ondragleave", "ondragover", "ondrop"]) at[k] = d[k] ?? null;
  scrollTo(0, same ? top : 0);
  markMenu();
}
async function begin() {
  try { S.me = await api("me"); speak(S.me.language); } catch (e) { S.me = null; if (e.word === "new") return fill(document.body, gate(head("Bulud", t("new.device")))); if (e.status !== 401 && e.word !== "out") return fill(document.body, h("main.public", null, fail(e, begin))); }
  document.body.replaceChildren();
  await render();
}
narrow.addEventListener("change", () => { if (S.me && $("#frame")) { shell(); paint(); } });
// whoever comes back to the page sees what changed meanwhile
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.me && !view && !sending.running && !$("dialog[open]") && Date.now() - (page.seen ?? 0) > 30_000) { refreshMe(); page.refresh?.(); } if (document.hidden) page.seen = Date.now(); });
// the button "Back" of an Android phone, which the app passes on
if (APP) window.buludBack = () => { const d = $$("dialog[open]").at(-1); if (d) d.close(); else if ($("#menu")) $("#menu").remove(); else if (view) $(".viewer > header > button").click(); else goBack("/"); };
speak("");
if (location.pathname.startsWith("/s/") || location.pathname.startsWith("/start/")) render(); else begin();

// ---- how large the things in a list are, and which of them show ----
const VIEWS = { large: "grid", cards: "gridmid", small: "gridsmall", lines: "list" };
const viewNow = () => { const v = memory.get("view", "cards"); return VIEWS[v] ? v : "cards"; };
const viewButtons = () => h("span.views", null,
  round("sort", t("order"), e => menu(Object.keys(ORDERS).map(o => ({ label: t("order." + o), on: memory.get("order", "name") === o, run() { memory.set("order", o); page.refresh(); } })), e.currentTarget)),
  round(VIEWS[viewNow()], t("view"), e => menu(Object.entries(VIEWS).map(([v, sign]) => ({ sign, label: t("view." + v), on: viewNow() === v, run() { memory.set("view", v); page.refresh(); } })), e.currentTarget)),
  filterButton());
const filterOn = () => memory.get("filter", "") === "on";
const filterButton = () => h("button.round.sifts", { type: "button", "aria-label": t("filter"), title: t("filter"), "aria-pressed": String(filterOn()), onclick(e) {
  const on = !filterOn();
  memory.set("filter", on ? "on" : ""); e.currentTarget.setAttribute("aria-pressed", String(on));
  page.sift?.(true);
} }, icon("filter"));

/// The kinds as somebody looks for them, each with its sign.
const TYPES = { folder: ["folder"], image: ["image"], video: ["video"], audio: ["audio"], pdf: ["pdf"], word: ["word", "oldword"], sheet: ["sheet", "csv", "oldsheet"], slides: ["slides"], text: ["text", "json"], zip: ["zip"], file: ["file"] };
const typeOf = i => { const k = kindOf(i); return Object.keys(TYPES).find(n => TYPES[n].includes(k)); };
const midnight = () => dayOf(Date.now());
const TIMES = { today: midnight, week: () => midnight() - 6 * 864e5, month: () => midnight() - 29 * 864e5, year: () => new Date(new Date().getFullYear(), 0, 1).getTime() };
const SIZES = [1e6, 1e7, 1e8, 1e9];
/// What is asked for on the page `path`. Another page begins without any.
let sieve = { path: null };
const noSieve = () => (sieve = { path: page.path, types: new Set(), time: null, size: null, star: false, shared: false });
const sieves = () => sieve.types.size > 0 || sieve.time || sieve.size || sieve.star || sieve.shared;
const fits = i => (!sieve.time || i.changed >= TIMES[sieve.time]()) && (!sieve.size || !i.dir && i.size >= sieve.size) && (!sieve.star || i.star) && (!sieve.shared || (i.shared & 3) > 0);

/// What lies inside of the folders here, however deep, each with the way to it.
const hasInside = items => items.some(i => i.dir && i.count);
async function under(id, items) {
  const all = await api(`folder/${id}/under`), dirs = new Map([...items, ...all].filter(i => i.dir).map(i => [i.id, i]));
  const way = id => { const f = dirs.get(id); return !f ? "" : f.inside ??= [way(f.parent), f.name].filter(Boolean).join(" / "); };
  for (const i of all) { i.way = way(i.parent); if (i.dir) i.count ??= 0; const f = dirs.get(i.parent); if (f && !items.includes(f)) f.count = (f.count ?? 0) + 1; }
  return all;
}
const MANY = 400;
/// A list with the filter above it. The device gets the names once, and then does everything itself.
/// `o.folder`: looks into the folders of this one too. `o.deep`: what is in them, if it is here already.
function filtered(items, o = {}) {
  const at = h("div.sifted"), { folder, here, none, ...rest } = o;
  let deep = o.deep, asked = !!deep, most = MANY;
  if (sieve.path !== page.path) noSieve();
  const list = (some, more) => some.length ? collection(some, { ...rest, ...more, items: some }) : null;
  const paint = opens => {
    if (!filterOn()) { noSieve(); fill(at, list(items) ?? none?.()); return; }
    if (!asked && sieves() && folder != null && hasInside(items)) { asked = true; under(folder, items).then(all => { deep = all; paint(); }, e => tell(e.message, { bad: true })); }
    const old = $(".sift", at), left = old?.scrollLeft ?? 0, was = old?.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    const all = deep?.length ? arrange([...items, ...deep]) : items, some = all.filter(fits);
    const shown = !sieves() ? items : sieve.types.size ? some.filter(i => sieve.types.has(typeOf(i))) : some;
    const set = more => { Object.assign(sieve, more); most = MANY; paint(); };
    const chip = (k, on, onclick, ...inside) => h("button.chip", { type: "button", "data-k": k, "aria-pressed": String(!!on), onclick }, inside);
    const ask = (k, now, all) => chip(k, now, e => menu(all, e.currentTarget), h("span", null, all.find(a => a.on).label), icon("down", 15, 2));
    const kinds = n => { const types = new Set(sieve.types); types.has(n) ? types.delete(n) : types.add(n); set({ types }); };
    // always the same ones, so each keeps its place in every folder
    const row = h(`div.sift${opens === true ? ".new" : ""}`, { role: "toolbar", "aria-label": t("filter") },
      chip("all", !sieves(), () => { noSieve(); most = MANY; paint(); }, t("filter.all")),
      Object.keys(TYPES).map(n => chip(n, sieve.types.has(n), () => kinds(n), h(`i.k-${n}`, null, icon(SIGN[n], 17, 1.9)), h("span", null, t("type." + n)))), h("hr"),
      ask("time", sieve.time, [null, ...Object.keys(TIMES)].map(k => ({ label: t(k ? "time." + k : "time.any"), on: sieve.time === k, run: () => set({ time: k }) }))),
      ask("size", sieve.size, [null, ...SIZES].map(n => ({ label: n ? t("size.over", { size: bytes(n) }) : t("size.any"), on: sieve.size === n, run: () => set({ size: n }) }))),
      chip("star", sieve.star, () => set({ star: !sieve.star }), icon("star", 16, 2), h("span", null, t("starred"))),
      chip("shared", sieve.shared, () => set({ shared: !sieve.shared }), icon("people", 16, 2), h("span", null, t("filter.shared"))));
    if (sieves() && deep?.length) for (const i of items) i.way = here ?? "";
    fill(at, row, list(shown.slice(0, most), sieves() && deep?.length ? { way: true } : null) ?? (all.length ? empty("filter", t("filter.none"), t("filter.noneText", { n: all.length })) : none?.()),
      shown.length > most && h("div.more-things", null, button(t("filter.more", { n: shown.length - most }), () => { most += MANY * 2; paint(); })));
    if (!shown.length) { chosen.clear(); page.ids = page.items = null; $("#chosen")?.remove(); }
    row.scrollLeft = left;
    if (was) ($(`[data-k="${was}"]`, row) ?? $("button", row)).focus({ preventScroll: true });
  };
  page.sift = paint;
  paint();
  return at;
}

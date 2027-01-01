// ---- how large the things in a list are, and which of them show ----
const VIEWS = { large: "grid", cards: "gridmid", small: "gridsmall", lines: "list" };
const viewNow = () => { const v = memory.get("view", "cards"); return VIEWS[v] ? v : "cards"; };
const viewButtons = () => h("span.views", null,
  round("sort", t("order"), e => menu(Object.keys(ORDERS).map(o => ({ label: t("order." + o), on: memory.get("order", "name") === o, run() { memory.set("order", o); page.refresh(); } })), e.currentTarget)),
  round(VIEWS[viewNow()], t("view"), e => menu(Object.entries(VIEWS).map(([v, sign]) => ({ sign, label: t("view." + v), on: viewNow() === v, run() { memory.set("view", v); page.refresh(); } })), e.currentTarget)),
  filterButton());
const filterButton = () => h("button.round.sifts", { type: "button", "aria-label": t("filter"), title: t("filter"), "aria-pressed": String(memory.get("filter", "") === "on"), onclick(e) {
  const on = memory.get("filter", "") !== "on";
  memory.set("filter", on ? "on" : ""); e.currentTarget.setAttribute("aria-pressed", String(on));
  page.sift?.();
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

/// A list with the filter above it. Everything is here already, so the device does it without asking the Pi.
function filtered(items, o = {}) {
  const at = h("div.sifted");
  if (sieve.path !== page.path) noSieve();
  const paint = () => {
    if (memory.get("filter", "") !== "on") { noSieve(); return fill(at, collection(items, { ...o, items })); }
    const old = $(".sift", at), left = old?.scrollLeft ?? 0, was = old?.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    const rest = items.filter(fits), count = {};
    for (const i of rest) { const n = typeOf(i); count[n] = (count[n] ?? 0) + 1; }
    const shown = sieve.types.size ? rest.filter(i => sieve.types.has(typeOf(i))) : rest;
    const set = more => { Object.assign(sieve, more); paint(); };
    const chip = (k, on, onclick, ...inside) => h("button.chip", { type: "button", disabled: !on && k in TYPES && !count[k], "data-k": k, "aria-pressed": String(!!on), onclick }, inside);
    const ask = (k, now, all) => chip(k, now, e => menu(all, e.currentTarget), h("span", null, all.find(a => a.on).label), icon("down", 15, 2));
    const types = Object.keys(TYPES).filter(n => items.some(i => typeOf(i) === n));
    const row = h(`div.sift${old ? "" : ".new"}`, { role: "toolbar", "aria-label": t("filter") },
      types.length > 1 && [chip("all", !sieve.types.size, () => { sieve.types.clear(); paint(); }, t("filter.all")), types.map(n => chip(n, sieve.types.has(n), () => { sieve.types.has(n) ? sieve.types.delete(n) : sieve.types.add(n); paint(); }, h(`i.k-${n}`, null, icon(SIGN[n], 17, 1.9)), h("span", null, t("type." + n)), h("small", null, num(count[n] ?? 0)))), h("hr")],
      ask("time", sieve.time, [null, ...Object.keys(TIMES)].map(k => ({ label: t(k ? "time." + k : "time.any"), on: sieve.time === k, run: () => set({ time: k }) }))),
      ask("size", sieve.size, [null, ...SIZES].map(n => ({ label: n ? t("size.over", { size: bytes(n) }) : t("size.any"), on: sieve.size === n, run: () => set({ size: n }) }))),
      (sieve.star || items.some(i => i.star) && items.some(i => !i.star)) && chip("star", sieve.star, () => set({ star: !sieve.star }), icon("star", 16, 2), h("span", null, t("starred"))),
      (sieve.shared || items.some(i => i.shared & 3)) && chip("shared", sieve.shared, () => set({ shared: !sieve.shared }), icon("people", 16, 2), h("span", null, t("filter.shared"))),
      sieves() && h("button.chip.clear", { type: "button", "data-k": "clear", onclick() { noSieve(); paint(); } }, icon("x", 16, 2), h("span", null, t("filter.clear"))));
    fill(at, row, shown.length ? collection(shown, { ...o, items: shown }) : empty("filter", t("filter.none"), t("filter.noneText", { n: items.length })));
    if (!shown.length) { chosen.clear(); page.ids = page.items = null; $("#chosen")?.remove(); }
    row.scrollLeft = left;
    if (was) ($(`[data-k="${was}"]`, row) ?? $("button", row)).focus({ preventScroll: true });
  };
  page.sift = paint;
  paint();
  return at;
}

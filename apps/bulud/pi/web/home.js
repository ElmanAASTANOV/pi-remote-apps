// ---- the first page ----
async function homePage(at) {
  const d = await api("home");
  const hour = new Date().getHours(), hello = hour < 5 || hour >= 18 ? "evening" : hour < 12 ? "morning" : "day";
  const fresh = d.recent.filter(i => daysAgo(i.changed) === 0).length;
  fill(at,
    h("section.hero", null, h("picture", null, h("source", { media: nightly(), srcset: FILES["sky-night"] }), h("img", { src: FILES["sky-day"], alt: "" })), h("div", null, h("h1", null, t(`hello.${hello}`, { name: S.me.name || S.me.username })), h("p", null, fresh ? t("home.fresh", { n: fresh }) : t("home.safe")))),
    d.folders.length > 0 && h("section", null, h("header.row", null, h("h2.grow", null, t("folders")), h("a.more-link", { href: "/folder/0" }, t("show.all"))), h("div.covers", null, d.folders.map(f => h("a", { href: into(f), oncontextmenu(e) { e.preventDefault(); menu(choices([f], { change: true }), e); }, ...dropHere(() => f.id) }, cover(f), h("span.row", null, h("b.grow.one", null, f.name), h("small.dim", null, num(f.count))))))),
    d.recent.length > 0 ? h("section", null, h("h2", null, t("home.recent")), collection(d.recent, { lines: true, change: true })) : h("section", null, empty("upload", t("home.empty"), t("home.emptyText"), button(t("upload"), () => pick(0), { sign: "upload", main: true }))));
}
function cover(f) {
  const sign = () => fill(el, icon("folder", 30, 1.4));
  const el = h("span.cover", null);
  if (f.cover) { const [id, changed] = f.cover.split("-"); el.append(h("img", { src: small({ id, changed: +changed }), alt: "", loading: "lazy", onerror: sign })); } else sign();
  return el;
}

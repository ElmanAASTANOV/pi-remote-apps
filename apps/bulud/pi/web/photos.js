// ---- photos and films by day, the newest first ----
async function photosPage(at) {
  const box = h("div.days"), end = h("div.more-photos", null, spinner());
  let all = [], before = null, done = false, loads = false;
  const more = async () => {
    if (loads || done) return;
    loads = true;
    const some = await api(`photos${before ? `?before=${before}` : ""}`);
    done = some.length < 200;
    before = some.at(-1)?.changed;
    all = all.concat(some);
    for (const i of some) {
      const key = dayOf(i.changed);
      let d = box.lastChild;
      if (d?.dataset.day !== String(key)) { d = h("section", { "data-day": key }, h("h2", null, day(i.changed)), h("div.wall")); box.append(d); }
      d.lastChild.append(h("button", { type: "button", "aria-label": i.name, onclick: () => openFile(i, all), oncontextmenu(e) { e.preventDefault(); if (e.pointerType !== "touch") menu(choices([i], { change: true, items: all }), e); } }, thumb(i), kindOf(i) === "video" && h("span.film", null, icon("play", 16, 2))));
    }
    loads = false;
    if (done) end.remove();
  };
  await more();
  page.items = null;
  fill(at, title(t("photos"), button(t("upload"), () => pick(0), { sign: "upload", main: true })), all.length ? [box, !done && end] : empty("photos", t("photos.empty"), t("photos.emptyText")));
  const seen = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) tries(more)(); }, { rootMargin: "1200px" });
  seen.observe(end);
  page.leave = () => seen.disconnect();
}

// ---- who did what, the newest first ----
const ACTS = { add: "upload", folder: "newfolder", change: "pen", rename: "type", move: "move", copy: "copy", trash: "trash", restore: "restore", delete: "trash", back: "versions", share: "people", unshare: "people", link: "link", unlink: "link" };
/// One sentence. In square brackets stands the word for oneself and the one for others.
function sentence(a) {
  const mine = a.who?.id === S.me.id, me = a.whom?.id === S.me.id, many = a.many > 1;
  const key = a.what === "share" && me ? "act.shareMe" : a.what === "move" && a.more == null ? "act.moveAway" : a.what === "folder" && many ? "act.folders" : `act.${a.what}`;
  const parts = { who: mine ? t("act.you") : a.who ? fullName(a.who) : t("act.somebody"), name: many ? t(a.what === "folder" ? "act.manyFolders" : "act.files", { n: a.many }) : a.name, more: a.whom ? fullName(a.whom) : a.what === "move" ? a.more || t("files") : a.more };
  return t(key, { who: "{who}", name: "{name}", more: "{more}" }).replace(/\[(.*?)\|(.*?)\]/g, mine ? "$1" : "$2").split(/(\{\w+\})/).filter(Boolean).map(s => /^\{\w+\}$/.test(s) ? h("b", null, parts[s.slice(1, -1)] ?? "") : s);
}
async function activityPage(at) {
  const box = h("div.days"), end = h("div.more-photos", null, spinner()), others = memory.get("others", false);
  let before = null, done = false, loads = false, all = [];
  const more = async () => {
    if (loads || done) return;
    loads = true;
    const some = await api(`activity?others=${others ? 1 : 0}${before ? `&before=${before}` : ""}`);
    done = !some.more; before = some.acts.at(-1)?.made; all = all.concat(some.acts);
    for (const a of some.acts) {
      const key = dayOf(a.made), i = a.item, open = i && (() => i.dir ? go(into(i)) : openFile(i, [i]));
      let d = box.lastChild;
      if (d?.dataset.day !== String(key)) { d = h("section", { "data-day": key }, h("h2", null, day(a.made)), h("ul.story")); box.append(d); }
      d.lastChild.append(h("li", i && { oncontextmenu(e) { e.preventDefault(); if (e.pointerType !== "touch") menu(choices([i], { change: i.change }), e); } },
        h(open ? "button.act" : "div.act", open ? { type: "button", onclick: open } : null, h("span.by", null, a.who ? face(a.who, 40) : h("span.face.none"), h("span.did", null, icon(ACTS[a.what] ?? "info", 13, 2.2))), h("span.grow", null, h("span.said", null, sentence(a)), h("small.dim", null, [clock(a.made), a.owner && a.what !== "share" && t("act.of", { name: fullName(a.owner) })].filter(Boolean).join(", "))), i && a.what !== "delete" && thumb(i))));
    }
    loads = false;
    if (done) end.remove();
  };
  await more();
  page.items = null;
  const choose = on => h("button.chip", { type: "button", "aria-pressed": String(others === on), onclick() { memory.set("others", on); page.refresh(); } }, t(on ? "act.others" : "act.all"));
  fill(at, title(t("activity"), h("div.chips", null, choose(false), choose(true))), all.length ? [box, !done && end] : empty("bell", t("act.none"), t("act.noneText")));
  const seen = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) tries(more)(); }, { rootMargin: "800px" });
  seen.observe(end);
  page.leave = () => seen.disconnect();
  if (S.me.news) { S.me.news = 0; post("me/looked").catch(() => {}); for (const s of $$("#side [data-page='/activity'] small")) s.remove(); }
}
